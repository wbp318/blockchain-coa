// The anchor worker (spec 9.3): turns the outbox (chain_ops) into registry transactions. It is the
// only component that uses the signing key. Each tick, per organization:
//   1. confirm: settle the transaction in flight (receipt, rebroadcast, resend at a higher fee);
//   2. watch confirmed blocks: re-queue on a changed block hash, finalize once final;
//   3. send: the next batch, after a pre-check, a simulation that isolates any failing operation,
//      the fee cap, and a balance check, with one transaction in flight per signer;
//   4. watch the gas balance; 5. alert on registry events the service did not send.
// An organization that seals (spec 8.5) then gets its seal made, once a period, from its records
// chain's finalized logs, and the same five steps run for it as its own sealer on the seal chain,
// whose operations are its seals.
// Every tick writes each new alert once to the structured log, where the deployment's alert rules
// pick it up and notify the operator; once a minute it measures and logs each organization's
// queue, latency, failures, balance, and seal lag, compares each chain's witness endpoints with
// its primary, and raises alerts from what it finds (monitor.ts; plan P8.7).
// A failure in one organization is logged and never stops the others.
import { coaRegistryAbi, type Signer } from "@vcoa/chain";
import {
  recordHash as canonicalHash,
  type Log,
  type SealDocument,
  SealDocumentSchema,
  sealRoot,
  validateDocument,
  ZERO_HASH,
} from "@vcoa/core";
import {
  alerts,
  appendAudit,
  applyPublishedKeyStatuses,
  chainCursors,
  chainOps,
  chainRecords,
  chainTxs,
  coas,
  type Database,
  enqueueChainOp,
  errorMessage,
  intakes,
  organizations,
  pastRecordsOf,
  type RecordPayload,
  type RevokePayload,
  sealLeaves,
  seals,
  signerBalances,
  type Tx,
} from "@vcoa/db";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { encodeFunctionData, type Hex, keccak256, parseTransaction } from "viem";
import { type AlertInput, raiseAlert } from "./alerts.ts";
import { CallReverted, type ChainPort, type Receipt, type RegistryEvent } from "./chain.ts";
import { checkpointAuditLog } from "./checkpoint.ts";
import { closeEvidenceBatch, KIND_EVIDENCE_ROOT, markEvidenceBatches } from "./evidence.ts";
import {
  chainMetrics,
  checkEndpoint,
  DEFAULT_MONITOR_CONFIG,
  type EndpointCheck,
  type MonitorConfig,
  recordingVolume,
  sealLag,
  unusualVolume,
} from "./monitor.ts";
import type { SignerFor, WorkerOrg } from "./signers.ts";

export interface WorkerConfig extends MonitorConfig {
  /** Most operations in one recordBatch (spec 9.3: 50). */
  maxBatch: number;
  /** Send a smaller batch once its oldest operation has waited this long (spec 9.3: 5 s). */
  batchWaitSeconds: number;
  /** Resend at a higher fee, same nonce, when not mined in this long. */
  resendAfterSeconds: number;
  /** Fee increase for a resend; nodes need at least 10% to replace a transaction. */
  feeBumpPercent: number;
  gasHeadroomPercent: number;
  /** Fee cap per chain, wei per gas; above it, operations wait (spec 8.6). */
  maxFeePerGas: Record<number, bigint>;
  /** Alert when the balance covers fewer days than this at the trailing 7-day spend. */
  balanceDays: number;
  /** Where to start reading registry events, per chain: the registry's deployment block. */
  eventsFromBlock: Record<number, bigint>;
  eventsMaxRange: bigint;
  /** One seal per this many seconds, aligned to 00:00 UTC (spec 8.5): daily, down to hourly. */
  sealIntervalSeconds: number;
  /** Close an evidence batch once per this many seconds when leaves wait (spec 6.4: 10 minutes). */
  evidenceIntervalSeconds: number;
  /** Checkpoint the audit log once per this many seconds when it has grown (spec 9.3: hourly). */
  auditCheckpointIntervalSeconds: number;
}

export const DEFAULT_WORKER_CONFIG: WorkerConfig = {
  maxBatch: 50,
  batchWaitSeconds: 5,
  resendAfterSeconds: 60,
  feeBumpPercent: 25,
  gasHeadroomPercent: 20,
  maxFeePerGas: {},
  balanceDays: 14,
  eventsFromBlock: {},
  eventsMaxRange: 5000n,
  sealIntervalSeconds: 86_400,
  evidenceIntervalSeconds: 600,
  auditCheckpointIntervalSeconds: 3600,
  ...DEFAULT_MONITOR_CONFIG,
};

export interface WorkerDeps {
  db: Database;
  chains: ReadonlyMap<number, ChainPort>;
  /** Further endpoints per chain, run by other providers, compared with the primary (R2). */
  witnesses?: ReadonlyMap<number, readonly ChainPort[]>;
  signerFor: SignerFor;
  config?: Partial<WorkerConfig>;
  now?: () => Date;
  log?: (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;
}

type Op = typeof chainOps.$inferSelect;
type TxRow = typeof chainTxs.$inferSelect;

const ACTOR = "worker";
/** Errors that mean the signer or issuer is not set up, not that an operation is bad. */
const SETUP_ERRORS = new Set(["NotAuthorizedSigner", "UnknownIssuer", "SignerIsInvalidated"]);
const h32 = (h: string) => `0x${h}` as Hex;
const day = (d: Date) => d.toISOString().slice(0, 10);
const minBig = (a: bigint, b: bigint) => (a < b ? a : b);
const maxBig = (a: bigint, b: bigint) => (a > b ? a : b);
// Redacted: an RPC client's error names the endpoint's URL, key and all (@vcoa/db redact.ts).
const message = errorMessage;

/** The registry call the worker sends for these operations: one recordBatch, or one revoke. */
export function callData(ops: Op[], issuerId: number): Hex {
  const first = ops[0] as Op;
  if (first.op === "revoke") {
    const p = first.payload as RevokePayload;
    return encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "revoke",
      args: [BigInt(issuerId), h32(first.recordHash), p.reasonCode, h32(p.reasonHash)],
    });
  }
  return encodeFunctionData({
    abi: coaRegistryAbi,
    functionName: "recordBatch",
    args: [
      BigInt(issuerId),
      ops.map((o) => {
        const p = o.payload as RecordPayload;
        return {
          kind: p.kind,
          purpose: p.purpose,
          recordHash: h32(o.recordHash),
          batchRef: h32(p.batchRef),
          fileHash: h32(p.fileHash),
          supersedes: h32(p.supersedes),
        };
      }),
    ],
  });
}

/** How many of `batch` can go in one transaction without a COA joining its own intake. */
export async function intakeCut(tx: Tx, batch: Op[]): Promise<number> {
  const coaHashes = batch
    .filter((o) => o.op === "record" && (o.payload as RecordPayload).kind === 2)
    .map((o) => o.recordHash);
  if (coaHashes.length === 0) return batch.length;
  const rows = await tx
    .select({ coa: coas.recordHash, intake: intakes.recordHash })
    .from(coas)
    .innerJoin(intakes, and(eq(intakes.orgId, coas.orgId), eq(intakes.intakeId, coas.intakeId)))
    .where(inArray(coas.recordHash, coaHashes));
  const intakeOf = new Map(rows.map((r) => [r.coa, r.intake]));
  const before = new Set<string>();
  for (const [i, op] of batch.entries()) {
    const intake = intakeOf.get(op.recordHash);
    if (intake !== undefined && before.has(intake)) return i;
    before.add(op.recordHash);
  }
  return batch.length;
}

function endpointData(r: EndpointCheck): Record<string, unknown> {
  switch (r.state) {
    case "ok":
      return { state: r.state, block: Number(r.block) };
    case "disagree":
      return { state: r.state, block: Number(r.block), primary: r.primary, witness: r.witness };
    case "lag":
      return { state: r.state, block: Number(r.block), behind: Number(r.behind) };
    case "unreachable":
      return { state: r.state, error: r.error };
  }
}

/** The alert a witness endpoint's result calls for, if any (spec 8.4, R2). */
function endpointAlert(chainId: number, witness: number, r: EndpointCheck, now: Date) {
  const data = { chainId, witness, ...endpointData(r) };
  const key = `endpoint-${r.state}:${chainId}:${witness}:${day(now)}`;
  switch (r.state) {
    case "ok":
      return undefined;
    case "disagree":
      return {
        kind: "rpc-disagreement",
        severity: "critical" as const,
        message: `Two RPC endpoints for chain ${chainId} give different hashes for block ${r.block}. One of them is wrong: check both before trusting either.`,
        data,
        dedupeKey: key,
      };
    case "lag":
      return {
        kind: "rpc-lag",
        severity: "warning" as const,
        message: `Witness RPC endpoint ${witness} for chain ${chainId} is ${r.behind} blocks behind the primary.`,
        data,
        dedupeKey: key,
      };
    case "unreachable":
      return {
        kind: "rpc-unreachable",
        severity: "warning" as const,
        message: `An RPC endpoint for chain ${chainId} did not answer: ${r.error}`,
        data,
        dedupeKey: key,
      };
  }
}

/** The organization as its own sealer: its issuer on the seal chain, whose records are seals. */
function sealerOf(org: WorkerOrg): WorkerOrg {
  const s = org.seal as NonNullable<WorkerOrg["seal"]>;
  const { seal: _s, ...rest } = org;
  return { ...rest, chainId: s.chainId, registry: s.registry, issuerId: s.issuerId, role: "seal" };
}

export class AnchorWorker {
  readonly #db: Database;
  readonly #chains: ReadonlyMap<number, ChainPort>;
  readonly #witnesses: ReadonlyMap<number, readonly ChainPort[]>;
  readonly #signerFor: SignerFor;
  /** When the last monitoring pass ran, in ms. */
  #monitoredAt = Number.NEGATIVE_INFINITY;
  readonly #cfg: WorkerConfig;
  readonly #now: () => Date;
  readonly #log: NonNullable<WorkerDeps["log"]>;

  constructor(deps: WorkerDeps) {
    this.#db = deps.db;
    this.#chains = deps.chains;
    this.#witnesses = deps.witnesses ?? new Map();
    this.#signerFor = deps.signerFor;
    this.#cfg = { ...DEFAULT_WORKER_CONFIG, ...deps.config };
    this.#now = deps.now ?? (() => new Date());
    this.#log =
      deps.log ?? ((level, msg, data) => console[level](JSON.stringify({ level, msg, ...data })));
  }

  /** One pass over every organization whose chain this worker serves. */
  async tick(): Promise<void> {
    const orgs = await this.#db.asSystem((tx) => tx.select().from(organizations));
    for (const o of orgs) {
      const port = this.#chains.get(o.chainId);
      if (port === undefined) continue;
      const org: WorkerOrg = {
        id: o.id,
        slug: o.slug,
        chainId: o.chainId,
        registry: o.registry as Hex,
        issuerId: o.issuerId,
        settings: o.settings,
        role: "records",
        ...(o.sealChainId === null
          ? {}
          : {
              seal: {
                chainId: o.sealChainId,
                registry: o.sealRegistry as Hex,
                issuerId: o.sealIssuerId as number,
                fromBlock: o.sealFromBlock as number,
              },
            }),
      };
      try {
        // The checkpoint first, so its leaf goes into the batch closed in the same tick.
        const checkpoint = await checkpointAuditLog(
          this.#db,
          { id: org.id, chainId: org.chainId, registry: org.registry, issuerId: org.issuerId },
          this.#now(),
          this.#cfg.auditCheckpointIntervalSeconds,
        );
        if (checkpoint) {
          this.#log("info", "audit log checkpointed", { org: org.slug, ...checkpoint });
        }
        const batch = await closeEvidenceBatch(
          this.#db,
          org,
          this.#now(),
          this.#cfg.evidenceIntervalSeconds,
        );
        if (batch) this.#log("info", "evidence batch closed", { org: org.slug, ...batch });
        await this.runOrg(org, port);
        const sealPort = org.seal ? this.#chains.get(org.seal.chainId) : undefined;
        if (org.seal && sealPort) {
          await this.seal(org, port);
          await this.runOrg(sealerOf(org), sealPort);
        }
        // Registries it recorded on before it moved to another chain (spec 8.7): the registry
        // links, and changes to the records on them, are sent there.
        for (const past of pastRecordsOf(o.settings)) {
          const pastPort = this.#chains.get(past.chainId);
          if (pastPort === undefined) continue;
          const { seal: _seal, ...rest } = org;
          const pastOrg: WorkerOrg = {
            ...rest,
            chainId: past.chainId,
            registry: past.registry as Hex,
            issuerId: past.issuerId,
            role: "past",
          };
          await this.runOrg(pastOrg, pastPort);
          // Its own chain of seals goes on, so what was recorded there after the last seal, and
          // any later change to its records, is sealed too (8.5).
          if (org.seal && sealPort) {
            await this.seal(
              {
                ...pastOrg,
                seal: { ...org.seal, fromBlock: past.fromBlock ?? org.seal.fromBlock },
              },
              pastPort,
              true,
            );
          }
        }
      } catch (e) {
        this.#log("error", "organization failed this tick", { org: o.slug, error: message(e) });
      }
    }
    try {
      await this.#monitor(orgs);
    } catch (e) {
      this.#log("error", "monitoring failed this tick", { error: message(e) });
    }
    await this.#reportAlerts(orgs);
  }

  // ---------------------------------------------------------------- monitoring (monitor.ts)

  /** Each alert not yet reported, once, to the structured log the operator's alert rules read. */
  async #reportAlerts(orgs: { id: string; slug: string }[]) {
    const now = this.#now();
    const slugs = new Map(orgs.map((o) => [o.id, o.slug]));
    const rows = await this.#db.asSystem((tx) =>
      tx.update(alerts).set({ reportedAt: now }).where(isNull(alerts.reportedAt)).returning(),
    );
    for (const a of rows.sort((x, y) => x.id - y.id)) {
      const level =
        a.severity === "critical" ? "error" : a.severity === "warning" ? "warn" : "info";
      this.#log(level, "alert", {
        org: slugs.get(a.orgId) ?? a.orgId,
        alertId: a.id,
        kind: a.kind,
        severity: a.severity,
        message: a.message,
        data: a.data,
      });
    }
  }

  async #monitor(orgs: (typeof organizations.$inferSelect)[]) {
    const now = this.#now();
    const cfg = this.#cfg;
    if (now.getTime() - this.#monitoredAt < cfg.monitorIntervalSeconds * 1000) return;
    this.#monitoredAt = now.getTime();

    // Each chain's witnesses against its primary, once for every organization on it.
    const endpointAlerts = new Map<number, AlertInput[]>();
    for (const [chainId, witnesses] of this.#witnesses) {
      const primary = this.#chains.get(chainId);
      if (primary === undefined) continue;
      for (const [i, w] of witnesses.entries()) {
        const r = await checkEndpoint(primary, w, cfg.endpointLagBlocks);
        this.#log(r.state === "ok" ? "info" : "warn", "endpoints", {
          chainId,
          witness: i + 1,
          ...endpointData(r),
        });
        const alert = endpointAlert(chainId, i + 1, r, now);
        if (alert) endpointAlerts.set(chainId, [...(endpointAlerts.get(chainId) ?? []), alert]);
      }
    }

    for (const o of orgs) {
      const chainsOf = [o.chainId, ...(o.sealChainId === null ? [] : [o.sealChainId])];
      await this.#db.withOrg(o.id, async (tx) => {
        const raise = (a: AlertInput) => raiseAlert(tx, o.id, a, now);
        for (const chainId of chainsOf) {
          const m = await chainMetrics(tx, chainId, now, cfg, chainId === o.chainId);
          this.#log("info", "metrics", { org: o.slug, ...m });
          if (m.oldestQueuedSeconds !== null && m.oldestQueuedSeconds > cfg.queueStalledSeconds) {
            await raise({
              kind: "queue-stalled",
              severity: "warning",
              message: `${m.queued} ${m.queued === 1 ? "operation has" : "operations have"} waited over ${Math.floor(m.oldestQueuedSeconds / 60)} minutes to be sent on chain ${chainId}. Check the fee cap, the signer's authorization, and its balance.`,
              data: { chainId, queued: m.queued, oldestQueuedSeconds: m.oldestQueuedSeconds },
              dedupeKey: `queue-stalled:${chainId}:${day(now)}`,
            });
          }
          if (
            m.recorded1h >= 5 &&
            m.withinTargetShare !== null &&
            m.withinTargetShare < cfg.confirmTargetShare
          ) {
            await raise({
              kind: "slow-confirmation",
              severity: "warning",
              message: `In the last hour ${Math.round(m.withinTargetShare * 100)}% of ${m.recorded1h} records reached the chain within ${cfg.confirmTargetSeconds} seconds of approval (target ${Math.round(cfg.confirmTargetShare * 100)}%).`,
              data: {
                chainId,
                recorded1h: m.recorded1h,
                withinTargetShare: m.withinTargetShare,
                p95ConfirmSeconds: m.p95ConfirmSeconds,
              },
              dedupeKey: `slow-confirmation:${chainId}:${day(now)}`,
            });
          }
          for (const a of endpointAlerts.get(chainId) ?? []) await raise(a);
        }
        // T9: a surge of records the lab may not have made.
        const volume = await recordingVolume(tx, now);
        this.#log("info", "volume", { org: o.slug, ...volume });
        if (unusualVolume(volume, cfg)) {
          await raise({
            kind: "unusual-volume",
            severity: "warning",
            message: `${volume.lastHour} intakes and COAs were recorded in the last hour, against ${volume.baselinePerHour.toFixed(1)} an hour over the past week. If the lab did not make them, the signing key may be misused: check the audit log and the records, and if so, have the issuer's admin invalidate the signer.`,
            data: { ...volume },
            dedupeKey: `unusual-volume:${day(now)}`,
          });
        }
        if (o.sealChainId !== null) {
          const lag = await sealLag(tx, o.sealChainId, now);
          this.#log("info", "seal-lag", {
            org: o.slug,
            lastSealAt: lag.lastSealAt?.toISOString() ?? null,
            unsealedOldestSeconds: lag.unsealedOldestSeconds,
          });
          if (
            lag.unsealedOldestSeconds !== null &&
            lag.unsealedOldestSeconds > cfg.sealOverdueSeconds
          ) {
            await raise({
              kind: "seal-overdue",
              severity: "critical",
              message: `Records made ${Math.floor(lag.unsealedOldestSeconds / 3600)} hours ago are not yet in a recorded seal (rule R3: 48 hours). Check the seal chain's signer, its balance, and the fee cap.`,
              data: {
                unsealedOldestSeconds: lag.unsealedOldestSeconds,
                lastSealAt: lag.lastSealAt?.toISOString() ?? null,
              },
              dedupeKey: `seal-overdue:${day(now)}`,
            });
          }
        }
      });
    }
  }

  async runOrg(org: WorkerOrg, port: ChainPort): Promise<void> {
    const signer = await this.#signerFor(org);
    await this.#confirm(org, port, signer);
    await this.#watchConfirmed(org, port);
    if (signer) {
      await this.#send(org, port, signer);
      await this.#watchBalance(org, port, signer);
    }
    await this.#watchEvents(org, port, signer?.address);
  }

  // ---------------------------------------------------------------- 1. confirm

  async #confirm(org: WorkerOrg, port: ChainPort, signer: Signer | undefined) {
    const open = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(chainTxs)
        .where(and(eq(chainTxs.chainId, port.chainId), eq(chainTxs.state, "sent"))),
    );
    for (const sent of open) await this.#settleNonce(org, port, sent, signer);
  }

  /** Every transaction at this nonce: the newest is "sent", any earlier ones "replaced". */
  async #settleNonce(org: WorkerOrg, port: ChainPort, sent: TxRow, signer: Signer | undefined) {
    const now = this.#now();
    const siblings = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(chainTxs)
        .where(
          and(
            eq(chainTxs.chainId, port.chainId),
            eq(chainTxs.signer, sent.signer),
            eq(chainTxs.nonce, sent.nonce),
            inArray(chainTxs.state, ["sent", "replaced"]),
          ),
        ),
    );
    const settleIfMined = async () => {
      for (const s of siblings) {
        const r = await port.receipt(s.txHash as Hex);
        if (r) {
          const ts = (await port.block(r.blockNumber))?.timestamp;
          await this.#db.withOrg(org.id, (tx) =>
            this.#settle(tx, org, s, siblings, r, ts ?? Math.floor(now.getTime() / 1000), now),
          );
          return true;
        }
      }
      return false;
    };
    if (await settleIfMined()) return;
    // Nothing at this nonce is mined.
    if ((await port.nonce(sent.signer as Hex, "latest")) > sent.nonce) {
      // Another worker may have broadcast it just after the first look: look once more.
      if (await settleIfMined()) return;
      // Something else used the signer's nonce: the batch was never recorded.
      await this.#db.withOrg(org.id, async (tx) => {
        const ids = siblings.map((s) => s.id);
        const dropped = await tx
          .update(chainTxs)
          .set({ state: "dropped", updatedAt: now })
          .where(and(inArray(chainTxs.id, ids), inArray(chainTxs.state, ["sent", "replaced"])))
          .returning({ id: chainTxs.id });
        if (dropped.length === 0) return; // another worker settled it meanwhile
        const ops = await tx.select().from(chainOps).where(inArray(chainOps.txId, ids));
        await this.#requeue(
          tx,
          org,
          ops,
          "the signer's nonce was used by another transaction",
          now,
        );
        await raiseAlert(
          tx,
          org.id,
          {
            kind: "nonce-used-elsewhere",
            severity: "critical",
            message: `Signer ${sent.signer} used nonce ${sent.nonce} in a transaction the service did not send.`,
            data: { signer: sent.signer, nonce: sent.nonce },
            dedupeKey: `nonce-used-elsewhere:${sent.signer}:${sent.nonce}`,
          },
          now,
        );
      });
      return;
    }
    if (!(await port.knows(sent.txHash as Hex))) {
      // Signed and stored but never reached the node, or dropped from its pool: send it again.
      await this.#broadcast(port, sent.raw as Hex);
      return;
    }
    if (now.getTime() - sent.sentAt.getTime() >= this.#cfg.resendAfterSeconds * 1000) {
      await this.#resend(org, port, sent, signer, now);
    }
  }

  async #settle(
    tx: Tx,
    org: WorkerOrg,
    mined: TxRow,
    siblings: TxRow[],
    r: Receipt,
    blockTimestamp: number,
    now: Date,
  ) {
    const others = siblings.filter((s) => s.id !== mined.id).map((s) => s.id);
    if (others.length > 0) {
      await tx
        .update(chainTxs)
        .set({ state: "replaced", updatedAt: now })
        .where(inArray(chainTxs.id, others));
    }
    await tx
      .update(chainTxs)
      .set({
        state: r.status === "success" ? "mined" : "reverted",
        blockNumber: Number(r.blockNumber),
        blockHash: r.blockHash,
        gasUsed: r.gasUsed.toString(),
        effectiveGasPrice: r.effectiveGasPrice.toString(),
        updatedAt: now,
      })
      .where(eq(chainTxs.id, mined.id));
    const ops = await tx
      .select()
      .from(chainOps)
      .where(
        inArray(
          chainOps.txId,
          siblings.map((s) => s.id),
        ),
      );
    if (r.status === "success") {
      await this.#confirmOps(
        tx,
        org,
        ops,
        mined.txHash,
        r.blockNumber,
        r.blockHash,
        blockTimestamp,
        now,
      );
    } else {
      // Simulated first, so a revert means the chain changed in between; isolate next time.
      await this.#requeue(tx, org, ops, "the transaction reverted", now);
    }
  }

  async #resend(
    org: WorkerOrg,
    port: ChainPort,
    sent: TxRow,
    signer: Signer | undefined,
    now: Date,
  ) {
    if (signer === undefined || signer.address !== sent.signer) return; // the signer changed; wait
    const raw = await this.#db.withOrg(org.id, async (tx): Promise<Hex | undefined> => {
      // Under the send lock, and only while it is still the one in flight, so two workers never
      // both replace it.
      await this.#lock(tx, org, port);
      const [current] = await tx
        .select({ state: chainTxs.state })
        .from(chainTxs)
        .where(eq(chainTxs.id, sent.id));
      if (current?.state !== "sent") return undefined;
      const t = parseTransaction(sent.raw as Hex);
      const { baseFee, priorityFee } = await port.fees();
      const bump = (x: bigint) => (x * BigInt(100 + this.#cfg.feeBumpPercent)) / 100n;
      const oldFee = BigInt(sent.maxFeePerGas);
      let prio = maxBig(bump(BigInt(sent.maxPriorityFeePerGas)), priorityFee);
      let fee = maxBig(bump(oldFee), 2n * baseFee + prio);
      const cap = this.#cfg.maxFeePerGas[port.chainId];
      if (cap !== undefined && fee > cap) {
        fee = cap;
        if (fee < bump(oldFee)) return undefined; // cannot outbid it within the cap; wait
      }
      prio = minBig(prio, fee);
      const signed = await signer.signTransaction({
        type: "eip1559",
        chainId: port.chainId,
        nonce: sent.nonce,
        to: t.to as Hex,
        data: t.data as Hex,
        gas: t.gas as bigint,
        maxFeePerGas: fee,
        maxPriorityFeePerGas: prio,
        value: 0n,
      });
      const hash = keccak256(signed);
      const [row] = await tx
        .insert(chainTxs)
        .values({
          orgId: org.id,
          chainId: port.chainId,
          signer: signer.address,
          nonce: sent.nonce,
          txHash: hash,
          raw: signed,
          maxFeePerGas: fee.toString(),
          maxPriorityFeePerGas: prio.toString(),
          state: "sent",
          sentAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: chainTxs.id });
      await tx
        .update(chainTxs)
        .set({ state: "replaced", updatedAt: now })
        .where(eq(chainTxs.id, sent.id));
      await tx
        .update(chainOps)
        .set({ txId: row?.id, txHash: hash, updatedAt: now })
        .where(eq(chainOps.txId, sent.id));
      await appendAudit(
        tx,
        org.id,
        {
          actor: ACTOR,
          action: "chain.send",
          subject: `tx:${hash}`,
          data: {
            nonce: sent.nonce,
            signer: signer.address,
            replaces: sent.txHash,
            maxFeePerGas: fee.toString(),
          },
        },
        now,
      );
      return signed;
    });
    if (raw) await this.#broadcast(port, raw);
  }

  /** One sender per organization and chain at a time, across every worker process (9.3). */
  async #lock(tx: Tx, org: WorkerOrg, port: ChainPort) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`worker:${org.id}:${port.chainId}`}, 0))`,
    );
  }

  // ---------------------------------------------------------------- 2. confirmed blocks

  async #watchConfirmed(org: WorkerOrg, port: ChainPort) {
    const confirmed = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(chainOps)
        .where(and(eq(chainOps.chainId, port.chainId), eq(chainOps.state, "confirmed"))),
    );
    if (confirmed.length === 0) return;
    const finalized = await port.finalizedBlock();
    const byBlock = new Map<number, Op[]>();
    for (const op of confirmed) {
      const n = op.blockNumber as number;
      byBlock.set(n, [...(byBlock.get(n) ?? []), op]);
    }
    const now = this.#now();
    for (const [n, ops] of byBlock) {
      const b = await port.block(BigInt(n));
      await this.#db.withOrg(org.id, async (tx) => {
        if (b === undefined || b.hash !== ops[0]?.blockHash) {
          await tx
            .update(chainTxs)
            .set({ state: "reorged", updatedAt: now })
            .where(and(eq(chainTxs.blockNumber, n), eq(chainTxs.state, "mined")));
          await this.#requeue(tx, org, ops, `block ${n} changed (reorganization)`, now);
          await raiseAlert(
            tx,
            org.id,
            {
              kind: "reorg",
              severity: "warning",
              message: `Block ${n} was replaced; ${ops.length} operations were re-queued and will be sent again.`,
              data: { block: n, operations: ops.length },
              dedupeKey: `reorg:${port.chainId}:${n}:${ops[0]?.blockHash}`,
            },
            now,
          );
        } else if (BigInt(n) <= finalized) {
          await this.#finalize(tx, org, ops, now);
        }
      });
    }
  }

  async #finalize(tx: Tx, org: WorkerOrg, ops: Op[], now: Date) {
    await tx
      .update(chainOps)
      .set({ state: "finalized", updatedAt: now })
      .where(
        inArray(
          chainOps.id,
          ops.map((o) => o.id),
        ),
      );
    const records = ops.filter((o) => o.op === "record").map((o) => o.recordHash);
    if (records.length === 0) return;
    await tx
      .update(seals)
      .set({ state: "finalized" })
      .where(and(inArray(seals.sealHash, records), eq(seals.state, "recorded")));
    await tx
      .update(chainRecords)
      .set({ finalizedAt: now, updatedAt: now })
      .where(inArray(chainRecords.recordHash, records));
    await tx
      .update(intakes)
      .set({ state: "finalized" })
      .where(and(inArray(intakes.recordHash, records), eq(intakes.state, "recorded")));
    await markEvidenceBatches(tx, org.id, records, "recorded", "finalized");
  }

  // ---------------------------------------------------------------- 3. send

  async #send(org: WorkerOrg, port: ChainPort, signer: Signer) {
    const now = this.#now();
    const cfg = this.#cfg;
    const raw = await this.#db.withOrg(org.id, async (tx): Promise<Hex | undefined> => {
      // One transaction in flight per signer, even with several workers (spec 9.3).
      await this.#lock(tx, org, port);
      const [inFlight] = await tx
        .select({ id: chainTxs.id })
        .from(chainTxs)
        .where(and(eq(chainTxs.chainId, port.chainId), eq(chainTxs.state, "sent")))
        .limit(1);
      if (inFlight) return undefined;
      const queued = await tx
        .select()
        .from(chainOps)
        .where(
          and(
            eq(chainOps.chainId, port.chainId),
            eq(chainOps.state, "queued"),
            lte(chainOps.nextAttemptAt, now),
          ),
        )
        .orderBy(asc(chainOps.id))
        .limit(cfg.maxBatch);
      const first = queued[0];
      if (first === undefined) return undefined;
      // A revocation goes alone; record operations go together, up to the first revocation, so
      // nothing is revoked before it is recorded.
      const stop = queued.findIndex((o) => o.op !== "record");
      const taken =
        first.op === "revoke" ? [first] : queued.slice(0, stop === -1 ? undefined : stop);
      const waited = now.getTime() - first.createdAt.getTime();
      if (taken.length < cfg.maxBatch && waited < cfg.batchWaitSeconds * 1000) return undefined;
      // A COA never goes in the same transaction as its own intake: one block would give both the
      // same recordedAt, and the verifier would warn that the intake was not recorded first
      // (intake.timing). The batch ends before such a COA; it goes in the next transaction.
      const batch = taken.slice(0, await intakeCut(tx, taken));

      // Pre-check: drop what the chain already has identically (spec 9.3).
      const pending: Op[] = [];
      for (const op of batch) if (!(await this.#precheck(tx, org, port, op, now))) pending.push(op);
      if (pending.length === 0) return undefined;

      // Fees and the cap: above it, everything waits (spec 8.6).
      const { baseFee, priorityFee } = await port.fees();
      const cap = cfg.maxFeePerGas[port.chainId];
      if (cap !== undefined && baseFee + priorityFee > cap) {
        await raiseAlert(
          tx,
          org.id,
          {
            kind: "fee-cap",
            severity: "warning",
            message: `Gas fees (${baseFee + priorityFee} wei per gas) are above the cap of ${cap}; ${pending.length} operations are waiting.`,
            data: {
              baseFee: baseFee.toString(),
              priorityFee: priorityFee.toString(),
              cap: cap.toString(),
            },
            dedupeKey: `fee-cap:${port.chainId}:${day(now)}`,
          },
          now,
        );
        return undefined;
      }
      const maxFee =
        cap === undefined ? 2n * baseFee + priorityFee : minBig(2n * baseFee + priorityFee, cap);
      const maxPrio = minBig(priorityFee, maxFee);

      // Simulate; on a revert, find the operations that cause it, one at a time, in order.
      let survivors = pending;
      let gas: bigint;
      try {
        gas = await port.estimate(signer.address, org.registry, callData(survivors, org.issuerId));
      } catch (e) {
        if (!(e instanceof CallReverted)) throw e;
        if (e.errorName && SETUP_ERRORS.has(e.errorName)) {
          await this.#setupAlert(tx, org, signer, e.errorName, now);
          return undefined;
        }
        survivors = [];
        for (const op of pending) {
          try {
            await port.estimate(
              signer.address,
              org.registry,
              callData([...survivors, op], org.issuerId),
            );
            survivors.push(op);
          } catch (e2) {
            if (!(e2 instanceof CallReverted)) throw e2;
            await this.#fail(tx, org, op, e2.errorName ?? "reverted", now);
          }
        }
        if (survivors.length === 0) return undefined;
        gas = await port.estimate(signer.address, org.registry, callData(survivors, org.issuerId));
      }
      const gasLimit = (gas * BigInt(100 + cfg.gasHeadroomPercent)) / 100n;

      const balance = await port.balance(signer.address);
      if (balance < gasLimit * maxFee) {
        await raiseAlert(
          tx,
          org.id,
          {
            kind: "out-of-gas",
            severity: "critical",
            message: `Signer ${signer.address} cannot pay for the next transaction; ${survivors.length} operations are waiting. Top up its balance.`,
            data: { balance: balance.toString(), needed: (gasLimit * maxFee).toString() },
            dedupeKey: `out-of-gas:${port.chainId}:${day(now)}`,
          },
          now,
        );
        return undefined;
      }

      const data = callData(survivors, org.issuerId);
      const nonce = await port.nonce(signer.address, "pending");
      const signed = await signer.signTransaction({
        type: "eip1559",
        chainId: port.chainId,
        nonce,
        to: org.registry,
        data,
        gas: gasLimit,
        maxFeePerGas: maxFee,
        maxPriorityFeePerGas: maxPrio,
        value: 0n,
      });
      const hash = keccak256(signed);
      const [row] = await tx
        .insert(chainTxs)
        .values({
          orgId: org.id,
          chainId: port.chainId,
          signer: signer.address,
          nonce,
          txHash: hash,
          raw: signed,
          maxFeePerGas: maxFee.toString(),
          maxPriorityFeePerGas: maxPrio.toString(),
          state: "sent",
          sentAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: chainTxs.id });
      await tx
        .update(chainOps)
        .set({
          state: "submitted",
          txId: row?.id,
          txHash: hash,
          nonce,
          attempts: sql`${chainOps.attempts} + 1`,
          updatedAt: now,
        })
        .where(
          inArray(
            chainOps.id,
            survivors.map((o) => o.id),
          ),
        );
      // Every use of the signing key is in the audit log (spec 9.7).
      await appendAudit(
        tx,
        org.id,
        {
          actor: ACTOR,
          action: "chain.send",
          subject: `tx:${hash}`,
          data: {
            nonce,
            signer: signer.address,
            call: first.op === "revoke" ? "revoke" : "recordBatch",
            operations: survivors.length,
          },
        },
        now,
      );
      return signed;
    });
    // After the commit: if this fails or the process dies here, the next tick sends it again.
    if (raw) await this.#broadcast(port, raw);
  }

  /** True when the operation needs no transaction: done already, or failed. */
  async #precheck(tx: Tx, org: WorkerOrg, port: ChainPort, op: Op, now: Date): Promise<boolean> {
    const on = await port.record(org.registry, org.issuerId, op.recordHash);
    if (op.op === "record") {
      if (on === undefined || on.effective === 4) return false; // absent, or void: send (re-attests)
      const p = op.payload as RecordPayload;
      const same =
        on.kind === p.kind &&
        on.purpose === p.purpose &&
        on.batchRef === p.batchRef &&
        on.fileHash === p.fileHash &&
        on.supersedes === p.supersedes;
      if (!same) {
        await this.#fail(tx, org, op, "AlreadyRecorded", now);
        return true;
      }
      return this.#confirmFromLog(tx, org, port, op, "Recorded", now);
    }
    const p = op.payload as RevokePayload;
    if (on?.effective === 3 && on.reasonCode === p.reasonCode && on.reasonHash === p.reasonHash) {
      return this.#confirmFromLog(tx, org, port, op, "Revoked", now);
    }
    return false;
  }

  async #confirmFromLog(tx: Tx, org: WorkerOrg, port: ChainPort, op: Op, event: string, now: Date) {
    const from = this.#cfg.eventsFromBlock[port.chainId] ?? 0n;
    const latest = await port.latestBlock();
    const ev = (
      await port.events(org.registry, org.issuerId, from, latest, op.recordHash)
    ).findLast((e) => e.name === event);
    if (ev === undefined) return false; // cannot place it; sending again is harmless (7.4)
    const ts = (await port.block(ev.blockNumber))?.timestamp ?? Math.floor(now.getTime() / 1000);
    await this.#confirmOps(tx, org, [op], ev.txHash, ev.blockNumber, ev.blockHash, ts, now);
    return true;
  }

  async #confirmOps(
    tx: Tx,
    org: WorkerOrg,
    ops: Op[],
    txHash: string,
    blockNumber: bigint,
    blockHash: string,
    blockTimestamp: number,
    now: Date,
  ) {
    const recordedAt = new Date(blockTimestamp * 1000);
    for (const op of ops) {
      await tx
        .update(chainOps)
        .set({
          state: "confirmed",
          txHash,
          blockNumber: Number(blockNumber),
          blockHash,
          error: null,
          updatedAt: now,
        })
        .where(eq(chainOps.id, op.id));
      if (org.role === "seal") {
        await tx
          .update(seals)
          .set({ state: "recorded", txHash, blockNumber: Number(blockNumber), recordedAt })
          .where(and(eq(seals.sealHash, op.recordHash), eq(seals.state, "queued")));
      } else if (op.op === "record") {
        const p = op.payload as RecordPayload;
        const values = {
          kind: p.kind,
          txHash,
          blockNumber: Number(blockNumber),
          blockHash,
          recordedAt,
          finalizedAt: null,
          effective: 1,
          updatedAt: now,
        };
        await tx
          .insert(chainRecords)
          .values({ orgId: org.id, recordHash: op.recordHash, ...values })
          // A row already there means a re-attestation (7.3): the record keeps its original
          // anchor and time; only its status changes.
          .onConflictDoUpdate({
            target: [chainRecords.orgId, chainRecords.recordHash],
            set: { effective: 1, updatedAt: now },
          });
        // A successor supersedes the record it replaces (7.2), as the registry now says.
        if (p.supersedes !== ZERO_HASH) {
          await tx
            .update(chainRecords)
            .set({ effective: 2, updatedAt: now })
            .where(and(eq(chainRecords.recordHash, p.supersedes), eq(chainRecords.effective, 1)));
        }
        await tx
          .update(intakes)
          .set({ state: "recorded" })
          .where(and(eq(intakes.recordHash, op.recordHash), eq(intakes.state, "queued")));
        await tx
          .update(coas)
          .set({ state: "recorded", updatedAt: now })
          .where(and(eq(coas.recordHash, op.recordHash), eq(coas.state, "approved")));
        if (p.kind === KIND_EVIDENCE_ROOT) {
          await markEvidenceBatches(tx, org.id, [op.recordHash], "closed", "recorded");
        }
      } else {
        await tx
          .update(chainRecords)
          .set({ effective: 3, updatedAt: now })
          .where(eq(chainRecords.recordHash, op.recordHash));
      }
    }
  }

  /** Back to the queue: after a reorganization, a revert, or a dropped nonce. */
  async #requeue(tx: Tx, org: WorkerOrg, candidates: Op[], reason: string, now: Date) {
    if (candidates.length === 0) return;
    // Only rows still submitted or confirmed: another worker may have re-queued them already.
    const changed = await tx
      .update(chainOps)
      .set({
        state: "queued",
        txId: null,
        txHash: null,
        nonce: null,
        blockNumber: null,
        blockHash: null,
        nextAttemptAt: now,
        error: reason,
        updatedAt: now,
      })
      .where(
        and(
          inArray(
            chainOps.id,
            candidates.map((o) => o.id),
          ),
          inArray(chainOps.state, ["submitted", "confirmed"]),
        ),
      )
      .returning({ id: chainOps.id });
    const ids = new Set(changed.map((r) => r.id));
    const ops = candidates.filter((o) => ids.has(o.id));
    if (ops.length === 0) return;
    const records = ops.filter((o) => o.op === "record").map((o) => o.recordHash);
    if (records.length > 0) {
      await tx
        .update(seals)
        .set({ state: "queued", txHash: null, blockNumber: null, recordedAt: null })
        .where(and(inArray(seals.sealHash, records), ne(seals.state, "failed")));
      await tx.delete(chainRecords).where(inArray(chainRecords.recordHash, records));
      await markEvidenceBatches(tx, org.id, records, "recorded", "closed");
      await tx
        .update(intakes)
        .set({ state: "queued" })
        .where(
          and(
            inArray(intakes.recordHash, records),
            inArray(intakes.state, ["recorded", "finalized"]),
          ),
        );
      await tx
        .update(coas)
        .set({ state: "approved", updatedAt: now })
        .where(and(inArray(coas.recordHash, records), eq(coas.state, "recorded")));
    }
    const revokes = ops.filter((o) => o.op === "revoke").map((o) => o.recordHash);
    if (revokes.length > 0) {
      await tx
        .update(chainRecords)
        .set({ effective: 1, updatedAt: now })
        .where(and(inArray(chainRecords.recordHash, revokes), eq(chainRecords.effective, 3)));
    }
    // A successor no longer on the chain no longer supersedes what it replaced.
    const replaced = ops
      .filter((o) => o.op === "record")
      .map((o) => (o.payload as RecordPayload).supersedes)
      .filter((h) => h !== ZERO_HASH);
    if (replaced.length > 0) {
      await tx
        .update(chainRecords)
        .set({ effective: 1, updatedAt: now })
        .where(and(inArray(chainRecords.recordHash, replaced), eq(chainRecords.effective, 2)));
    }
    await appendAudit(
      tx,
      org.id,
      {
        actor: ACTOR,
        action: "chain.op.requeue",
        subject: `org:${org.id}`,
        data: { reason, operations: ops.map((o) => o.id) },
      },
      now,
    );
  }

  /** An operation the registry will never accept. It never blocks the others (spec 9.3). */
  async #fail(tx: Tx, org: WorkerOrg, op: Op, error: string, now: Date) {
    await tx
      .update(chainOps)
      .set({ state: "failed", error, updatedAt: now })
      .where(eq(chainOps.id, op.id));
    await tx
      .update(seals)
      .set({ state: "failed" })
      .where(and(eq(seals.sealHash, op.recordHash), eq(seals.state, "queued")));
    if (op.op === "record") {
      await tx
        .update(intakes)
        .set({ state: "failed" })
        .where(and(eq(intakes.recordHash, op.recordHash), eq(intakes.state, "queued")));
      await tx
        .update(coas)
        .set({ state: "failed", updatedAt: now })
        .where(and(eq(coas.recordHash, op.recordHash), eq(coas.state, "approved")));
      // A failed successor does not supersede: its predecessor stands (6.2.4).
      const p = op.payload as RecordPayload;
      if (p.supersedes !== ZERO_HASH) {
        const [onChain] = await tx
          .select({ h: chainRecords.recordHash })
          .from(chainRecords)
          .where(eq(chainRecords.recordHash, p.supersedes));
        await tx
          .update(coas)
          .set({ state: onChain ? "recorded" : "approved", updatedAt: now })
          .where(and(eq(coas.recordHash, p.supersedes), eq(coas.state, "superseded")));
      }
    }
    await raiseAlert(
      tx,
      org.id,
      {
        kind: "operation-failed",
        severity: "critical",
        message: `The registry refused to ${op.op} ${op.recordHash} (${error}). Nothing else was held up.`,
        data: { operation: op.id, op: op.op, recordHash: op.recordHash, error },
        dedupeKey: `operation-failed:${op.id}`,
      },
      now,
    );
    await appendAudit(
      tx,
      org.id,
      {
        actor: ACTOR,
        action: "chain.op.fail",
        subject: `record:${op.recordHash}`,
        data: { operation: op.id, op: op.op, error },
      },
      now,
    );
    this.#log("warn", "operation failed", { org: org.slug, operation: op.id, error });
  }

  async #setupAlert(tx: Tx, org: WorkerOrg, signer: Signer, error: string, now: Date) {
    await raiseAlert(
      tx,
      org.id,
      {
        kind: "signer-not-authorized",
        severity: "critical",
        message: `The registry refuses signer ${signer.address} for issuer ${org.issuerId} (${error}). The issuer admin must authorize it; operations are waiting, none has failed.`,
        data: { signer: signer.address, issuerId: org.issuerId, error },
        dedupeKey: `signer-not-authorized:${signer.address}:${day(now)}`,
      },
      now,
    );
  }

  async #broadcast(port: ChainPort, raw: Hex) {
    try {
      await port.sendRaw(raw);
    } catch (e) {
      // Already known, or the node is unreachable: the next tick looks again.
      this.#log("warn", "broadcast failed; will retry", { error: message(e) });
    }
  }

  // ---------------------------------------------------------------- 4. balance

  async #watchBalance(org: WorkerOrg, port: ChainPort, signer: Signer) {
    const now = this.#now();
    const since = new Date(now.getTime() - 7 * 86_400_000);
    const [spent] = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select({
          wei: sql<string>`coalesce(sum(${chainTxs.gasUsed} * ${chainTxs.effectiveGasPrice}), 0)::text`,
        })
        .from(chainTxs)
        .where(
          and(
            eq(chainTxs.chainId, port.chainId),
            inArray(chainTxs.state, ["mined", "reverted"]),
            gte(chainTxs.sentAt, since),
          ),
        ),
    );
    const week = BigInt((spent?.wei ?? "0").split(".")[0] as string);
    const balance = await port.balance(signer.address);
    // Kept for the console's dashboard (spec 9.1), which has no chain access of its own.
    const seen = {
      address: signer.address,
      balanceWei: balance.toString(),
      weekSpendWei: week.toString(),
      checkedAt: now,
    };
    await this.#db.withOrg(org.id, (tx) =>
      tx
        .insert(signerBalances)
        .values({ orgId: org.id, chainId: port.chainId, ...seen })
        .onConflictDoUpdate({ target: [signerBalances.orgId, signerBalances.chainId], set: seen }),
    );
    if (week === 0n) return;
    const days = Number((balance * 7n * 100n) / week) / 100;
    if (days >= this.#cfg.balanceDays) return;
    await this.#db.withOrg(org.id, (tx) =>
      raiseAlert(
        tx,
        org.id,
        {
          kind: "low-balance",
          severity: days < 3 ? "critical" : "warning",
          message: `Signer ${signer.address} has gas for about ${days.toFixed(1)} days at last week's spend. Top it up.`,
          data: { balance: balance.toString(), weekSpend: week.toString(), days },
          dedupeKey: `low-balance:${port.chainId}:${day(now)}`,
        },
        now,
      ),
    );
  }

  // ---------------------------------------------------------------- 6. the seal

  /**
   * Make this period's seal (spec 8.5, 9.3): every log the registry emitted for the issuer on its
   * records chain in finalized blocks since the last seal, as a seal document chained to the one
   * before, stored with its leaf list and queued for the seal chain. A range with no events makes
   * no seal and is absorbed into the next. A seal waiting to be recorded holds back the next, so
   * the chain of seals is recorded in order.
   */
  async seal(org: WorkerOrg, port: ChainPort, past = false): Promise<void> {
    const s = org.seal;
    if (s === undefined) return;
    const now = this.#now();
    const period = Math.floor(now.getTime() / 1000 / this.#cfg.sealIntervalSeconds);
    // Each records registry has its own chain of seals (8.5): after a move to another chain
    // (8.7), the new registry's from its registration, the old one's carrying on from its own.
    const sealed = { chainId: org.chainId, registry: org.registry, issuerId: org.issuerId };
    const ofThisRegistry = sql`${seals.document} -> 'issuer' = ${JSON.stringify(sealed)}::jsonb`;
    const name = past ? `seal-period:${org.chainId}` : "seal-period";
    const [cursor] = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(chainCursors)
        .where(and(eq(chainCursors.chainId, s.chainId), eq(chainCursors.name, name))),
    );
    if (cursor && cursor.blockNumber >= period) return;
    const done = (tx: Tx) =>
      tx
        .insert(chainCursors)
        .values({ orgId: org.id, chainId: s.chainId, name, blockNumber: period })
        .onConflictDoUpdate({
          target: [chainCursors.orgId, chainCursors.chainId, chainCursors.name],
          set: { blockNumber: period },
        });
    const [waiting] = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select({ h: seals.sealHash })
        .from(seals)
        .where(and(eq(seals.chainId, s.chainId), eq(seals.state, "queued"), ofThisRegistry))
        .limit(1),
    );
    if (waiting) return;
    const [last] = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(seals)
        .where(and(eq(seals.chainId, s.chainId), ne(seals.state, "failed"), ofThisRegistry))
        .orderBy(desc(seals.toBlock))
        .limit(1),
    );
    const from = last ? last.toBlock + 1 : s.fromBlock;
    const to = Number(await port.finalizedBlock());
    if (from > to) {
      await this.#db.withOrg(org.id, done);
      return;
    }
    const logs: Log[] = [];
    for (let a = BigInt(from); a <= BigInt(to); a += this.#cfg.eventsMaxRange) {
      const b = minBig(BigInt(to), a + this.#cfg.eventsMaxRange - 1n);
      logs.push(...(await port.logs(org.registry, org.issuerId, a, b)));
    }
    if (logs.length === 0) {
      await this.#db.withOrg(org.id, done);
      return;
    }
    const doc = {
      type: "seal",
      v: 1,
      issuer: sealed,
      fromBlock: from,
      toBlock: to,
      count: logs.length,
      root: sealRoot(logs),
      ...(last ? { prev: last.sealHash } : {}),
    };
    const checked = validateDocument(SealDocumentSchema, doc);
    if (!checked.ok) throw new Error(`built an invalid seal: ${checked.issues.join("; ")}`);
    const sealHash = canonicalHash(doc);
    await this.#db.withOrg(org.id, async (tx) => {
      await tx.insert(seals).values({
        orgId: org.id,
        sealHash,
        document: checked.value as SealDocument,
        fromBlock: from,
        toBlock: to,
        chainId: s.chainId,
        state: "queued",
        createdAt: now,
      });
      await tx
        .insert(sealLeaves)
        .values(logs.map((log, leafIndex) => ({ orgId: org.id, sealHash, leafIndex, log })));
      await enqueueChainOp(
        tx,
        org.id,
        {
          op: "record",
          recordHash: sealHash,
          payload: {
            kind: 5,
            purpose: 0,
            batchRef: ZERO_HASH,
            fileHash: ZERO_HASH,
            supersedes: ZERO_HASH,
          },
        },
        now,
        s.chainId,
      );
      await appendAudit(
        tx,
        org.id,
        {
          actor: ACTOR,
          action: "seal.create",
          subject: `seal:${sealHash}`,
          data: { fromBlock: from, toBlock: to, count: logs.length, chainId: s.chainId },
        },
        now,
      );
      await done(tx);
    });
    this.#log("info", "sealed", {
      org: org.slug,
      fromBlock: from,
      toBlock: to,
      count: logs.length,
    });
  }

  // ---------------------------------------------------------------- 5. registry events

  async #watchEvents(org: WorkerOrg, port: ChainPort, ownSigner: string | undefined) {
    const name = "registry-events";
    const [cursor] = await this.#db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(chainCursors)
        .where(and(eq(chainCursors.chainId, port.chainId), eq(chainCursors.name, name))),
    );
    const from = cursor
      ? BigInt(cursor.blockNumber) + 1n
      : (this.#cfg.eventsFromBlock[port.chainId] ?? 0n);
    const latest = await port.latestBlock();
    if (from > latest) return;
    const to = minBig(latest, from + this.#cfg.eventsMaxRange - 1n);
    const events = await port.events(org.registry, org.issuerId, from, to);
    const now = this.#now();
    await this.#db.withOrg(org.id, async (tx) => {
      const hashes = [...new Set(events.map((e) => e.txHash.toLowerCase()))];
      const ours = new Set(
        hashes.length === 0
          ? []
          : (
              await tx
                .select({ h: chainTxs.txHash })
                .from(chainTxs)
                .where(inArray(chainTxs.txHash, hashes))
            ).map((r) => r.h),
      );
      for (const ev of events) {
        if (ours.has(ev.txHash.toLowerCase())) continue;
        await this.#observe(tx, org, ev, ownSigner, now);
        const alert = this.#eventAlert(org, ev, ownSigner);
        if (alert) {
          await raiseAlert(
            tx,
            org.id,
            { ...alert, dedupeKey: `event:${ev.txHash}:${ev.logIndex}` },
            now,
          );
        }
      }
      await tx
        .insert(chainCursors)
        .values({ orgId: org.id, chainId: port.chainId, name, blockNumber: Number(to) })
        .onConflictDoUpdate({
          target: [chainCursors.orgId, chainCursors.chainId, chainCursors.name],
          set: { blockNumber: Number(to) },
        });
    });
  }

  /**
   * What the chain now says about this issuer, kept for the console, which has no chain access
   * (spec 9.1; plan P6.7): the issuer metadata hash, and this service's own signer. When the
   * admin has set the hash of the document prepared in the console, that document becomes the
   * active one, and its VRF key statuses take effect (spec 10.2): the chain is the confirmation, so
   * nobody has to activate it by hand, and readers never see a document that disagrees with it.
   */
  async #observe(
    tx: Tx,
    org: WorkerOrg,
    ev: RegistryEvent,
    ownSigner: string | undefined,
    now: Date,
  ) {
    // The console shows the records chain; the sealer's own registry entry is not its business,
    // nor, after a move to another chain (8.7), the registry the lab left.
    if (org.role === "seal" || org.role === "past") return;
    const a = ev.args;
    const lower = (v: unknown) => String(v).toLowerCase();
    const at = { blockNumber: Number(ev.blockNumber), txHash: lower(ev.txHash) };
    const set: Record<string, unknown> = {};
    let activated = false;
    if (ev.name === "IssuerMetadataUpdated") {
      const metadataHash = lower(a["metadataHash"]).replace(/^0x/, "");
      set["issuerMetadataOnChain"] = {
        metadataHash,
        metadataURI: String(a["metadataURI"] ?? ""),
        ...at,
      };
      const prepared = org.settings["issuerMetadataPrepared"];
      if (prepared !== undefined && canonicalHash(prepared) === metadataHash) {
        set["issuerMetadata"] = prepared;
        activated = true;
        // A new VRF key it lists starts making references now, and the one it replaces retires.
        await applyPublishedKeyStatuses(tx, org.id, prepared);
        await appendAudit(
          tx,
          org.id,
          {
            actor: ACTOR,
            action: "settings.issuer-metadata.activate",
            subject: `org:${org.id}`,
            data: { metadataHash, txHash: at.txHash },
          },
          now,
        );
      }
    } else if (
      (ev.name === "SignerSet" || ev.name === "SignerInvalidated") &&
      ownSigner !== undefined &&
      lower(a["signer"]) === ownSigner.toLowerCase()
    ) {
      const before = (org.settings["signerOnChain"] ?? {}) as Record<string, unknown>;
      set["signerOnChain"] =
        ev.name === "SignerSet"
          ? {
              address: lower(a["signer"]),
              validFrom: Number(a["validFrom"]),
              validUntil: Number(a["validUntil"]),
              ...at,
            }
          : {
              ...before,
              address: lower(a["signer"]),
              invalidFrom: Number(a["invalidFrom"]),
              ...at,
            };
    }
    if (Object.keys(set).length === 0) return;
    const merged = sql`${organizations.settings} || ${JSON.stringify(set)}::jsonb`;
    await tx
      .update(organizations)
      .set({
        settings: activated ? sql`(${merged}) - 'issuerMetadataPrepared'` : merged,
      })
      .where(eq(organizations.id, org.id));
    // Later events and alerts in this pass see the change.
    org.settings = { ...org.settings, ...set };
    if (activated) delete org.settings["issuerMetadataPrepared"];
  }

  /** Registry changes the service did not make (spec 9.3). */
  #eventAlert(org: WorkerOrg, ev: RegistryEvent, ownSigner: string | undefined) {
    const a = ev.args;
    const where = { txHash: ev.txHash, block: Number(ev.blockNumber) };
    const lower = (v: unknown) => String(v).toLowerCase();
    switch (ev.name) {
      case "Recorded":
        return {
          kind: "foreign-record",
          severity: "critical" as const,
          message: `A record (${lower(a["recordHash"])}) was added for this issuer by ${lower(a["signer"])}, not by the service.`,
          data: { ...where, recordHash: lower(a["recordHash"]), signer: lower(a["signer"]) },
        };
      case "Revoked":
        return {
          kind: "foreign-revocation",
          severity: "critical" as const,
          message: `Record ${lower(a["recordHash"])} was revoked by ${lower(a["by"])}, not by the service.`,
          data: { ...where, recordHash: lower(a["recordHash"]), by: lower(a["by"]) },
        };
      case "Reattested":
        return {
          kind: "foreign-reattestation",
          severity: "warning" as const,
          message: `Record ${lower(a["recordHash"])} was re-attested by ${lower(a["signer"])}, not by the service.`,
          data: { ...where, recordHash: lower(a["recordHash"]) },
        };
      case "SignerSet": {
        // Authorizing this service's own signer is expected setup: recorded, not a warning.
        const own = ownSigner !== undefined && lower(a["signer"]) === ownSigner.toLowerCase();
        return {
          kind: "signer-changed",
          severity: own ? ("info" as const) : ("warning" as const),
          message: `The issuer admin set ${own ? "this service's signer" : "signer"} ${lower(a["signer"])} (valid from ${a["validFrom"]}, until ${a["validUntil"] || "no end"}).`,
          data: { ...where, signer: lower(a["signer"]), own },
        };
      }
      case "SignerInvalidated":
        return {
          kind: "signer-invalidated",
          severity: "critical" as const,
          message: `Signer ${lower(a["signer"])} was invalidated from ${a["invalidFrom"]}: its records from then are void.`,
          data: { ...where, signer: lower(a["signer"]) },
        };
      case "IssuerAdminTransferStarted":
      case "IssuerAdminTransferred":
        return {
          kind: "admin-changed",
          severity: "critical" as const,
          message: `The issuer's admin is changing (${ev.name}) to ${lower(a["newAdmin"])}.`,
          data: { ...where, newAdmin: lower(a["newAdmin"]) },
        };
      case "IssuerMetadataUpdated": {
        const onChain = lower(a["metadataHash"]).replace(/^0x/, "");
        const active = org.settings["issuerMetadata"];
        const matches = active !== undefined && canonicalHash(active) === onChain;
        return {
          kind: "metadata-changed",
          severity: matches ? ("info" as const) : ("critical" as const),
          message: matches
            ? "The issuer metadata hash on-chain was updated and matches the active document."
            : "The issuer metadata hash on-chain does not match the active document: verifiers will fail the issuer binding until the right document is active.",
          data: { ...where, metadataHash: onChain },
        };
      }
      default:
        return undefined;
    }
  }
}
