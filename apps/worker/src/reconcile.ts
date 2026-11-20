// Rebuilding chain state into the database (spec 9.8; plan P8.8). After a restore from a backup,
// the database knows only what had happened by the backup's time; the registry knows everything.
// This reads every Recorded event of the organization's issuer (and its seals on the seal chain),
// compares them with chain_records, the outbox, and the seals table, and reports each difference:
//
//   not-in-database     on-chain and in the outbox, but no chain_records row: it landed after the
//                       backup. Fixed: the row is rebuilt from the chain, the operation confirmed,
//                       the intake or COA marked recorded.
//   unknown-to-service  on-chain, but the outbox never had it: made after the backup (its data is
//                       lost from the database; recover it from storage or the lab), or by someone
//                       else (the worker alerts on those). Reported only.
//   not-on-chain        the database says recorded; the chain does not have it. Fixed: re-queued,
//                       as after a reorganization, so the worker sends it again.
//   anchor-differs      the block or transaction differs. Fixed: the chain's is kept.
//   status-differs      the effective status differs, e.g. withdrawn after the backup. Fixed for
//                       chain_records; the business record (a revocation notice) is reported.
//   seal-not-on-chain   a recorded seal the seal chain does not have. Fixed: re-queued.
//   seal-unknown-to-service
//                       a seal of the organization's on the seal chain that the database does not
//                       have: made after the backup. Left so, the worker would seal the same blocks
//                       again, a second seal after the same one (8.5). Fixed: its document is
//                       rebuilt from the records chain, found by its hash, and stored as recorded.
//
// A lab that moved to another chain (8.7) has records on each registry it used; each is read from
// its own chain, and a record is repaired only on the chain where it was sent.
//
// The registry is the cross-check: nothing is ever taken from the database that the chain denies.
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
  appendAudit,
  chainOps,
  chainRecords,
  coas,
  type Database,
  enqueueChainOp,
  intakes,
  pastRecordsOf,
  sealLeaves,
  seals,
  type Tx,
} from "@vcoa/db";
import { and, eq, inArray } from "drizzle-orm";
import type { Hex } from "viem";
import type { ChainPort, RegistryEvent } from "./chain.ts";
import type { WorkerOrg } from "./signers.ts";

export type DifferenceKind =
  | "not-in-database"
  | "unknown-to-service"
  | "not-on-chain"
  | "anchor-differs"
  | "status-differs"
  | "seal-not-on-chain"
  | "seal-unknown-to-service";

export interface Difference {
  kind: DifferenceKind;
  recordHash: string;
  detail: string;
  /** True when --fix repaired it. */
  fixed: boolean;
}

export interface ReconcileReport {
  /** Records the registries hold for the issuer, on every records chain checked. */
  onChain: number;
  /** The records chains read: the current one, then each the lab moved from. */
  chains: number[];
  /** Rows chain_records holds. */
  inDatabase: number;
  differences: Difference[];
}

export interface ReconcileOptions {
  /** The registry's deployment block, or the issuer's registration block. */
  fromBlock: bigint;
  /** Repair what can be repaired; otherwise only report. */
  fix: boolean;
  now: Date;
  /** Blocks per log query. */
  maxRange?: bigint;
  /** The seal chain, to check the organization's seals there. */
  sealPort?: ChainPort;
  /** Where to start reading the seal chain: its registry's deployment block. Default 0. */
  sealFromBlock?: bigint;
  /**
   * Each chain the lab moved from (its settings' `pastRecords`): an endpoint, and where to start
   * reading. Required for every one, since a record there would otherwise look lost.
   */
  past?: ReadonlyMap<number, { port: ChainPort; fromBlock: bigint }>;
  /** The most candidate seal documents tried for one lost seal before giving up. */
  maxSealCandidates?: number;
}

/** One records registry of the organization, with the chain it is read from. */
interface Registry {
  chainId: number;
  registry: Hex;
  issuerId: number;
  port: ChainPort;
  fromBlock: bigint;
  /** Where its chain of seals starts on its chain (8.5). */
  sealStart: number | undefined;
}

const strip = (v: unknown) => String(v).toLowerCase().replace(/^0x/, "");

interface Landed {
  recordHash: string;
  kind: number;
  txHash: string;
  blockNumber: number;
  blockHash: string;
}

type Found = Landed & { at: Registry; final: boolean };

/** Every Recorded event of the issuer, oldest first. */
async function recordedOnChain(
  port: ChainPort,
  registry: Hex,
  issuerId: number,
  from: bigint,
  to: bigint,
  maxRange: bigint,
): Promise<Landed[]> {
  const out: Landed[] = [];
  for (let a = from; a <= to; a += maxRange) {
    const b = a + maxRange - 1n < to ? a + maxRange - 1n : to;
    const events: RegistryEvent[] = await port.events(registry, issuerId, a, b);
    for (const e of events) {
      if (e.name !== "Recorded") continue;
      out.push({
        recordHash: strip(e.args["recordHash"]),
        kind: Number(e.args["kind"]),
        txHash: e.txHash.toLowerCase(),
        blockNumber: Number(e.blockNumber),
        blockHash: e.blockHash.toLowerCase(),
      });
    }
  }
  return out;
}

export async function reconcile(
  db: Database,
  org: WorkerOrg,
  port: ChainPort,
  opts: ReconcileOptions,
): Promise<ReconcileReport> {
  const maxRange = opts.maxRange ?? 5000n;
  const registries: Registry[] = [
    {
      chainId: org.chainId,
      registry: org.registry,
      issuerId: org.issuerId,
      port,
      fromBlock: opts.fromBlock,
      sealStart: org.seal?.fromBlock,
    },
    ...pastRecordsOf(org.settings).map((p) => {
      const at = opts.past?.get(p.chainId);
      if (at === undefined)
        throw new Error(
          `no endpoint for chain ${p.chainId}, where ${org.slug} has records from before it moved: every records chain must be checked`,
        );
      return {
        chainId: p.chainId,
        registry: p.registry as Hex,
        issuerId: p.issuerId,
        port: at.port,
        fromBlock: at.fromBlock,
        sealStart: p.fromBlock ?? org.seal?.fromBlock,
      };
    }),
  ];

  // Every record on every records registry, with the registry it is on.
  const landed: Found[] = [];
  for (const r of registries) {
    const latest = await r.port.latestBlock();
    const finalized = await r.port.finalizedBlock();
    const found = await recordedOnChain(
      r.port,
      r.registry,
      r.issuerId,
      r.fromBlock,
      latest,
      maxRange,
    );
    for (const l of found) landed.push({ ...l, at: r, final: BigInt(l.blockNumber) <= finalized });
  }
  const times = new Map<string, number>();
  const timeOf = async (r: Registry, n: number) => {
    const key = `${r.chainId}:${n}`;
    if (!times.has(key)) times.set(key, (await r.port.block(BigInt(n)))?.timestamp ?? 0);
    return times.get(key) as number;
  };
  const status = new Map<string, number>();
  for (const l of landed) {
    status.set(
      l.recordHash,
      (await l.at.port.record(l.at.registry, l.at.issuerId, l.recordHash))?.effective ?? 0,
    );
  }
  const onChain = new Map(landed.map((l) => [l.recordHash, l]));

  const differences: Difference[] = [];
  const { now, fix } = opts;
  const chains = registries.map((r) => r.chainId);
  const rows = await db.withOrg(org.id, async (tx) => {
    const records = await tx.select().from(chainRecords);
    const ops = await tx
      .select()
      .from(chainOps)
      .where(and(inArray(chainOps.chainId, chains), eq(chainOps.op, "record")));
    return { records, ops };
  });
  const known = new Set(rows.ops.map((o) => o.recordHash));
  // Which chain each record was sent to: where it goes back in the queue if no registry has it.
  const sentTo = new Map(rows.ops.map((o) => [o.recordHash, o.chainId]));
  const inDb = new Map(rows.records.map((r) => [r.recordHash, r]));

  await db.withOrg(org.id, async (tx) => {
    // The chain's records against the database's.
    for (const l of landed) {
      const row = inDb.get(l.recordHash);
      const effective = status.get(l.recordHash) as number;
      const where = l.at.chainId === org.chainId ? "" : ` on chain ${l.at.chainId}`;
      if (row === undefined) {
        if (!known.has(l.recordHash)) {
          differences.push({
            kind: "unknown-to-service",
            recordHash: l.recordHash,
            detail: `recorded${where} in block ${l.blockNumber} (tx ${l.txHash}), but the outbox never had it: made after the backup, or by someone else`,
            fixed: false,
          });
          continue;
        }
        if (fix)
          await restoreRecord(
            tx,
            org,
            l,
            effective,
            l.final,
            await timeOf(l.at, l.blockNumber),
            now,
          );
        differences.push({
          kind: "not-in-database",
          recordHash: l.recordHash,
          detail: `recorded${where} in block ${l.blockNumber}; the database did not know it had landed`,
          fixed: fix,
        });
        continue;
      }
      if (
        row.blockNumber !== l.blockNumber ||
        row.blockHash !== l.blockHash ||
        row.txHash !== l.txHash
      ) {
        if (fix) {
          await tx
            .update(chainRecords)
            .set({
              txHash: l.txHash,
              blockNumber: l.blockNumber,
              blockHash: l.blockHash,
              recordedAt: new Date((await timeOf(l.at, l.blockNumber)) * 1000),
              updatedAt: now,
            })
            .where(eq(chainRecords.recordHash, l.recordHash));
        }
        differences.push({
          kind: "anchor-differs",
          recordHash: l.recordHash,
          detail: `the database has block ${row.blockNumber} (tx ${row.txHash}); the chain${where} has block ${l.blockNumber} (tx ${l.txHash})`,
          fixed: fix,
        });
      }
      if (row.effective !== effective) {
        if (fix) {
          await tx
            .update(chainRecords)
            .set({ effective, updatedAt: now })
            .where(eq(chainRecords.recordHash, l.recordHash));
        }
        differences.push({
          kind: "status-differs",
          recordHash: l.recordHash,
          detail: `effective status ${row.effective} in the database, ${effective} on the chain${where}${effective === 3 ? ": withdrawn after the backup, so its notice may be lost" : ""}`,
          fixed: fix,
        });
      }
    }
    // The database's records that no registry has.
    for (const row of rows.records) {
      if (onChain.has(row.recordHash)) continue;
      const chainId = sentTo.get(row.recordHash) ?? org.chainId;
      if (fix) await requeue(tx, row.recordHash, chainId, now);
      differences.push({
        kind: "not-on-chain",
        recordHash: row.recordHash,
        detail: `the database has it in block ${row.blockNumber} of chain ${chainId}; the registry there does not have it`,
        fixed: fix,
      });
    }
    // The organization's seals, on the seal chain.
    if (org.seal && opts.sealPort) {
      const recorded = await tx
        .select()
        .from(seals)
        .where(
          and(eq(seals.chainId, org.seal.chainId), inArray(seals.state, ["recorded", "finalized"])),
        );
      for (const s of recorded) {
        const r = await opts.sealPort.record(org.seal.registry, org.seal.issuerId, s.sealHash);
        if (r?.kind === 5) continue;
        if (fix) {
          await tx
            .update(seals)
            .set({ state: "queued", txHash: null, blockNumber: null, recordedAt: null })
            .where(eq(seals.sealHash, s.sealHash));
          await requeue(tx, s.sealHash, org.seal.chainId, now);
        }
        differences.push({
          kind: "seal-not-on-chain",
          recordHash: s.sealHash,
          detail: `the database has the seal of blocks ${s.fromBlock} to ${s.toBlock} recorded; the seal chain does not`,
          fixed: fix,
        });
      }
      differences.push(
        ...(await lostSeals(tx, org, org.seal, opts.sealPort, registries, opts, maxRange)),
      );
    }
    await appendAudit(
      tx,
      org.id,
      {
        actor: "operator",
        action: fix ? "chain.reconcile.fix" : "chain.reconcile.check",
        subject: `org:${org.id}`,
        data: {
          onChain: landed.length,
          inDatabase: rows.records.length,
          differences: differences.length,
          fixed: differences.filter((d) => d.fixed).length,
        },
      },
      now,
    );
  });
  return { onChain: landed.length, chains, inDatabase: rows.records.length, differences };
}

/**
 * Seals on the seal chain that the database does not have (8.5): made after the backup. With
 * --fix each is rebuilt from the records chain. It follows the newest seal the database has of
 * one of the organization's registries, so its document is that registry's logs from the block
 * after that seal up to a block the search finds, chained to it. The seal's hash on the chain
 * decides: nothing is stored that does not hash to it.
 */
async function lostSeals(
  tx: Tx,
  org: WorkerOrg,
  seal: NonNullable<WorkerOrg["seal"]>,
  sealPort: ChainPort,
  registries: Registry[],
  opts: ReconcileOptions,
  maxRange: bigint,
): Promise<Difference[]> {
  const onSealChain = (
    await recordedOnChain(
      sealPort,
      seal.registry,
      seal.issuerId,
      opts.sealFromBlock ?? 0n,
      await sealPort.latestBlock(),
      maxRange,
    )
  ).filter((l) => l.kind === 5);
  const stored = await tx.select().from(seals).where(eq(seals.chainId, seal.chainId));
  const have = new Set(stored.map((s) => s.sealHash));
  const lost = onSealChain.filter((l) => !have.has(l.recordHash));
  if (lost.length === 0) return [];
  if (!opts.fix)
    return lost.map((l) => ({
      kind: "seal-unknown-to-service" as const,
      recordHash: l.recordHash,
      detail: `recorded on the seal chain in block ${l.blockNumber}, but the database has no such seal: made after the backup. Do not start the worker until it is rebuilt (--fix)`,
      fixed: false,
    }));

  // The newest seal the database has of each registry, which a lost one follows.
  const key = (i: { chainId: number; registry: string; issuerId: number }) =>
    `${i.chainId}:${i.registry.toLowerCase()}:${i.issuerId}`;
  const last = new Map<string, { sealHash: string; toBlock: number }>();
  for (const s of stored) {
    if (s.state === "failed") continue;
    const k = key((s.document as SealDocument).issuer);
    const before = last.get(k);
    if (before === undefined || s.toBlock > before.toBlock)
      last.set(k, { sealHash: s.sealHash, toBlock: s.toBlock });
  }
  const sealFinalized = await sealPort.finalizedBlock();
  const out: Difference[] = [];
  for (const l of lost) {
    let rebuilt: { doc: SealDocument; leaves: Log[]; at: Registry } | undefined;
    for (const at of registries) {
      if (at.sealStart === undefined) continue;
      const found = await findSeal(at, last.get(key(at)), l.recordHash, opts, maxRange);
      if (found !== undefined) {
        rebuilt = { ...found, at };
        break;
      }
    }
    if (rebuilt === undefined) {
      out.push({
        kind: "seal-unknown-to-service",
        recordHash: l.recordHash,
        detail: `recorded on the seal chain in block ${l.blockNumber}, and no registry's logs after the newest seal the database has rebuild it: not this service's seal, or one after another lost one. Do not start the worker`,
        fixed: false,
      });
      continue;
    }
    const { doc, leaves, at } = rebuilt;
    const final = BigInt(l.blockNumber) <= sealFinalized;
    const sealedAt = (await sealPort.block(BigInt(l.blockNumber)))?.timestamp ?? 0;
    await tx.insert(seals).values({
      orgId: org.id,
      sealHash: l.recordHash,
      document: doc,
      fromBlock: doc.fromBlock,
      toBlock: doc.toBlock,
      chainId: seal.chainId,
      txHash: l.txHash,
      blockNumber: l.blockNumber,
      recordedAt: new Date(sealedAt * 1000),
      state: final ? "finalized" : "recorded",
      createdAt: opts.now,
    });
    await tx
      .insert(sealLeaves)
      .values(
        leaves.map((log, leafIndex) => ({ orgId: org.id, sealHash: l.recordHash, leafIndex, log })),
      );
    // Its operation, as the worker would have left it, so the worker finalizes it as usual.
    const id = await enqueueChainOp(
      tx,
      org.id,
      {
        op: "record",
        recordHash: l.recordHash,
        payload: {
          kind: 5,
          purpose: 0,
          batchRef: ZERO_HASH,
          fileHash: ZERO_HASH,
          supersedes: ZERO_HASH,
        },
      },
      opts.now,
      seal.chainId,
    );
    await tx
      .update(chainOps)
      .set({
        state: final ? "finalized" : "confirmed",
        txHash: l.txHash,
        blockNumber: l.blockNumber,
        blockHash: l.blockHash,
        updatedAt: opts.now,
      })
      .where(eq(chainOps.id, id));
    last.set(key(at), { sealHash: l.recordHash, toBlock: doc.toBlock });
    out.push({
      kind: "seal-unknown-to-service",
      recordHash: l.recordHash,
      detail: `rebuilt: the seal of blocks ${doc.fromBlock} to ${doc.toBlock} of chain ${at.chainId}, ${doc.count} logs, recorded on the seal chain in block ${l.blockNumber}`,
      fixed: true,
    });
  }
  return out;
}

/**
 * The seal of `at` that follows `after` and hashes to `sealHash`, if there is one. The worker made
 * it from every log after `after` up to the records chain's finalized block at the time, so every
 * block from the first log on is a candidate for its end; the logs up to each give its count and
 * root.
 */
async function findSeal(
  at: Registry,
  after: { sealHash: string; toBlock: number } | undefined,
  sealHash: string,
  opts: ReconcileOptions,
  maxRange: bigint,
): Promise<{ doc: SealDocument; leaves: Log[] } | undefined> {
  const from = after ? after.toBlock + 1 : (at.sealStart as number);
  const upper = Number(await at.port.latestBlock());
  if (from > upper) return undefined;
  const logs: Log[] = [];
  for (let a = BigInt(from); a <= BigInt(upper); a += maxRange) {
    const b = a + maxRange - 1n < BigInt(upper) ? a + maxRange - 1n : BigInt(upper);
    logs.push(...(await at.port.logs(at.registry, at.issuerId, a, b)));
  }
  const issuer = { chainId: at.chainId, registry: at.registry, issuerId: at.issuerId };
  let budget = opts.maxSealCandidates ?? 5_000_000;
  for (let k = 1; k <= logs.length; k++) {
    const first = (logs[k - 1] as Log).blockNumber;
    const end = k < logs.length ? (logs[k] as Log).blockNumber - 1 : upper;
    if (end < first) continue; // the next log is in the same block
    const leaves = logs.slice(0, k);
    const root = sealRoot(leaves);
    for (let toBlock = first; toBlock <= end; toBlock++) {
      if (--budget < 0) return undefined;
      const doc = {
        type: "seal",
        v: 1,
        issuer,
        fromBlock: from,
        toBlock,
        count: k,
        root,
        ...(after ? { prev: after.sealHash } : {}),
      };
      if (canonicalHash(doc) !== sealHash) continue;
      const checked = validateDocument(SealDocumentSchema, doc);
      return checked.ok ? { doc: checked.value as SealDocument, leaves } : undefined;
    }
  }
  return undefined;
}

/** A record the chain has and the outbox sent, rebuilt from the chain. */
async function restoreRecord(
  tx: Tx,
  org: WorkerOrg,
  l: Landed,
  effective: number,
  final: boolean,
  blockTimestamp: number,
  now: Date,
) {
  const recordedAt = new Date(blockTimestamp * 1000);
  await tx.insert(chainRecords).values({
    orgId: org.id,
    recordHash: l.recordHash,
    kind: l.kind,
    txHash: l.txHash,
    blockNumber: l.blockNumber,
    blockHash: l.blockHash,
    recordedAt,
    finalizedAt: final ? now : null,
    effective,
    updatedAt: now,
  });
  await tx
    .update(chainOps)
    .set({
      state: final ? "finalized" : "confirmed",
      txHash: l.txHash,
      blockNumber: l.blockNumber,
      blockHash: l.blockHash,
      error: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(chainOps.recordHash, l.recordHash),
        eq(chainOps.op, "record"),
        inArray(chainOps.state, ["queued", "submitted", "failed"]),
      ),
    );
  await tx
    .update(intakes)
    .set({ state: final ? "finalized" : "recorded" })
    .where(and(eq(intakes.recordHash, l.recordHash), inArray(intakes.state, ["queued", "failed"])));
  await tx
    .update(coas)
    .set({ state: "recorded", updatedAt: now })
    .where(and(eq(coas.recordHash, l.recordHash), inArray(coas.state, ["approved", "failed"])));
}

/** Back to the queue, so the worker sends it again (as after a reorganization). */
async function requeue(tx: Tx, recordHash: string, chainId: number, now: Date) {
  await tx.delete(chainRecords).where(eq(chainRecords.recordHash, recordHash));
  await tx
    .update(chainOps)
    .set({
      state: "queued",
      txId: null,
      txHash: null,
      nonce: null,
      blockNumber: null,
      blockHash: null,
      nextAttemptAt: now,
      error: "re-queued by reconciliation: not on the chain",
      updatedAt: now,
    })
    .where(and(eq(chainOps.recordHash, recordHash), eq(chainOps.chainId, chainId)));
  await tx
    .update(intakes)
    .set({ state: "queued" })
    .where(
      and(eq(intakes.recordHash, recordHash), inArray(intakes.state, ["recorded", "finalized"])),
    );
  await tx
    .update(coas)
    .set({ state: "approved", updatedAt: now })
    .where(and(eq(coas.recordHash, recordHash), eq(coas.state, "recorded")));
}
