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
//
// The registry is the cross-check: nothing is ever taken from the database that the chain denies.
import {
  appendAudit,
  chainOps,
  chainRecords,
  coas,
  type Database,
  intakes,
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
  | "seal-not-on-chain";

export interface Difference {
  kind: DifferenceKind;
  recordHash: string;
  detail: string;
  /** True when --fix repaired it. */
  fixed: boolean;
}

export interface ReconcileReport {
  /** Records the registry holds for the issuer. */
  onChain: number;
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
}

const strip = (v: unknown) => String(v).toLowerCase().replace(/^0x/, "");

interface Landed {
  recordHash: string;
  kind: number;
  txHash: string;
  blockNumber: number;
  blockHash: string;
}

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
  const latest = await port.latestBlock();
  const finalized = await port.finalizedBlock();
  const landed = await recordedOnChain(
    port,
    org.registry,
    org.issuerId,
    opts.fromBlock,
    latest,
    opts.maxRange ?? 5000n,
  );
  const times = new Map<number, number>();
  const timeOf = async (n: number) => {
    if (!times.has(n)) times.set(n, (await port.block(BigInt(n)))?.timestamp ?? 0);
    return times.get(n) as number;
  };
  const status = new Map<string, number>();
  for (const l of landed) {
    status.set(
      l.recordHash,
      (await port.record(org.registry, org.issuerId, l.recordHash))?.effective ?? 0,
    );
  }
  const onChain = new Map(landed.map((l) => [l.recordHash, l]));

  const differences: Difference[] = [];
  const { now, fix } = opts;
  const rows = await db.withOrg(org.id, async (tx) => {
    const records = await tx.select().from(chainRecords);
    const ops = await tx
      .select()
      .from(chainOps)
      .where(and(eq(chainOps.chainId, org.chainId), eq(chainOps.op, "record")));
    return { records, ops };
  });
  const known = new Set(rows.ops.map((o) => o.recordHash));
  const inDb = new Map(rows.records.map((r) => [r.recordHash, r]));

  await db.withOrg(org.id, async (tx) => {
    // The chain's records against the database's.
    for (const l of landed) {
      const row = inDb.get(l.recordHash);
      const effective = status.get(l.recordHash) as number;
      if (row === undefined) {
        if (!known.has(l.recordHash)) {
          differences.push({
            kind: "unknown-to-service",
            recordHash: l.recordHash,
            detail: `recorded in block ${l.blockNumber} (tx ${l.txHash}), but the outbox never had it: made after the backup, or by someone else`,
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
            BigInt(l.blockNumber) <= finalized,
            await timeOf(l.blockNumber),
            now,
          );
        differences.push({
          kind: "not-in-database",
          recordHash: l.recordHash,
          detail: `recorded in block ${l.blockNumber}; the database did not know it had landed`,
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
              recordedAt: new Date((await timeOf(l.blockNumber)) * 1000),
              updatedAt: now,
            })
            .where(eq(chainRecords.recordHash, l.recordHash));
        }
        differences.push({
          kind: "anchor-differs",
          recordHash: l.recordHash,
          detail: `the database has block ${row.blockNumber} (tx ${row.txHash}); the chain has block ${l.blockNumber} (tx ${l.txHash})`,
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
          detail: `effective status ${row.effective} in the database, ${effective} on the chain${effective === 3 ? ": withdrawn after the backup, so its notice may be lost" : ""}`,
          fixed: fix,
        });
      }
    }
    // The database's records the chain does not have.
    for (const row of rows.records) {
      if (onChain.has(row.recordHash)) continue;
      if (fix) await requeue(tx, row.recordHash, org.chainId, now);
      differences.push({
        kind: "not-on-chain",
        recordHash: row.recordHash,
        detail: `the database has it in block ${row.blockNumber}; the registry does not have it`,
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
  return { onChain: landed.length, inDatabase: rows.records.length, differences };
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
