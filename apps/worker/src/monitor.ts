// Monitoring (spec 9.3, 11; plan P8.7): what the operator watches, per organization and chain.
//   Queue depth: operations waiting, the oldest one's age, and those in flight.
//   Confirmation latency: from approval (the operation queued) to the block's time, over the last
//     hour, against the target of 95% within 60 seconds (9.3).
//   Failures in the last day; the signer's balance and the days it lasts (8.6).
//   The seal (R3): how long the oldest record not yet in a recorded seal has waited.
//   Endpoint agreement: a second RPC endpoint must give the same finalized block (8.4, R2).
// The worker logs these as a structured "metrics" line each pass and raises alerts from them.
import { chainOps, chainRecords, errorMessage, seals, signerBalances, type Tx } from "@vcoa/db";
import { and, asc, desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import type { ChainPort } from "./chain.ts";

export interface MonitorConfig {
  /** How often the worker measures, in seconds. */
  monitorIntervalSeconds: number;
  /** A record not in a recorded seal after this long is an alert (R3: 48 hours). */
  sealOverdueSeconds: number;
  /** An operation queued this long is an alert: something is holding the queue. */
  queueStalledSeconds: number;
  /** The confirmation target (9.3): this share of records on-chain within this many seconds. */
  confirmTargetSeconds: number;
  confirmTargetShare: number;
  /** A witness endpoint this many blocks behind the primary is an alert. */
  endpointLagBlocks: number;
  /**
   * Unusual signing volume (spec 10.1, T9): an hour with at least `volumeFloorPerHour` intakes
   * and COAs, and more than `volumeFactor` times the past week's hourly average, is an alert.
   */
  volumeFactor: number;
  volumeFloorPerHour: number;
}

export const DEFAULT_MONITOR_CONFIG: MonitorConfig = {
  monitorIntervalSeconds: 60,
  sealOverdueSeconds: 48 * 3600,
  queueStalledSeconds: 15 * 60,
  confirmTargetSeconds: 60,
  confirmTargetShare: 0.95,
  endpointLagBlocks: 50,
  volumeFactor: 5,
  volumeFloorPerHour: 50,
};

export interface ChainMetrics {
  chainId: number;
  queued: number;
  oldestQueuedSeconds: number | null;
  inFlight: number;
  failed24h: number;
  /** Records that reached the chain in the last hour, and how fast. */
  recorded1h: number;
  p95ConfirmSeconds: number | null;
  withinTargetShare: number | null;
  balanceWei: string | null;
  daysLeft: number | null;
}

const seconds = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / 1000);

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number;
}

/** One organization's metrics on one chain. Run inside its withOrg transaction. */
export async function chainMetrics(
  tx: Tx,
  chainId: number,
  now: Date,
  cfg: MonitorConfig,
  /** True for the organization's records chain, whose records have a confirmation latency. */
  records: boolean,
): Promise<ChainMetrics> {
  const ops = await tx
    .select({ state: chainOps.state, createdAt: chainOps.createdAt, updatedAt: chainOps.updatedAt })
    .from(chainOps)
    .where(
      and(
        eq(chainOps.chainId, chainId),
        inArray(chainOps.state, ["queued", "submitted", "failed"]),
      ),
    );
  const queued = ops.filter((o) => o.state === "queued");
  const oldest = queued.reduce<Date | null>(
    (m, o) => (m === null || o.createdAt < m ? o.createdAt : m),
    null,
  );
  const dayAgo = new Date(now.getTime() - 86_400_000);

  let latencies: number[] = [];
  if (records) {
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const rows = await tx
      .select({
        recordedAt: chainRecords.recordedAt,
        queuedAt: sql<Date>`min(${chainOps.createdAt})`.mapWith((v) => new Date(v as string)),
      })
      .from(chainRecords)
      .innerJoin(
        chainOps,
        and(eq(chainOps.recordHash, chainRecords.recordHash), eq(chainOps.op, "record")),
      )
      .where(gte(chainRecords.recordedAt, hourAgo))
      .groupBy(chainRecords.recordHash, chainRecords.recordedAt);
    latencies = rows.map((r) => seconds(r.queuedAt, r.recordedAt));
  }

  const [balance] = await tx
    .select()
    .from(signerBalances)
    .where(eq(signerBalances.chainId, chainId));
  // numeric columns may come back with a fractional part; wei are whole.
  const wei = (v: string) => BigInt(v.split(".")[0] as string);
  const week = balance ? wei(balance.weekSpendWei) : 0n;
  const daysLeft =
    balance && week > 0n ? Number((wei(balance.balanceWei) * 7n * 100n) / week) / 100 : null;

  return {
    chainId,
    queued: queued.length,
    oldestQueuedSeconds: oldest === null ? null : seconds(oldest, now),
    inFlight: ops.filter((o) => o.state === "submitted").length,
    failed24h: ops.filter((o) => o.state === "failed" && o.updatedAt >= dayAgo).length,
    recorded1h: latencies.length,
    p95ConfirmSeconds: percentile(latencies, 0.95),
    withinTargetShare:
      latencies.length === 0
        ? null
        : latencies.filter((s) => s <= cfg.confirmTargetSeconds).length / latencies.length,
    balanceWei: balance?.balanceWei ?? null,
    daysLeft,
  };
}

export interface Volume {
  /** Intakes and COAs recorded under the issuer in the last hour. */
  lastHour: number;
  /** Their average an hour over the week before it. */
  baselinePerHour: number;
}

/**
 * How many records the issuer made in the last hour, against its usual rate (spec 10.1, T9). A
 * key misused through the service itself makes records the foreign-record alert cannot see; a
 * sudden surge is the sign. Evidence roots and seals are the service's own schedule, so only
 * intakes and COAs count. Run inside the organization's withOrg transaction.
 */
export async function recordingVolume(tx: Tx, now: Date): Promise<Volume> {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const weekBefore = new Date(hourAgo.getTime() - 7 * 86_400_000);
  const [row] = await tx
    .select({
      lastHour: sql<number>`count(*) filter (where ${chainRecords.recordedAt} >= ${hourAgo})`,
      week: sql<number>`count(*) filter (where ${chainRecords.recordedAt} < ${hourAgo})`,
    })
    .from(chainRecords)
    .where(and(gte(chainRecords.recordedAt, weekBefore), inArray(chainRecords.kind, [1, 2])));
  return {
    lastHour: Number(row?.lastHour ?? 0),
    baselinePerHour: Number(row?.week ?? 0) / (7 * 24),
  };
}

/** Whether a volume is unusual by the configured rule. */
export function unusualVolume(v: Volume, cfg: MonitorConfig): boolean {
  return v.lastHour >= cfg.volumeFloorPerHour && v.lastHour > cfg.volumeFactor * v.baselinePerHour;
}

export interface SealLag {
  /** When the newest recorded seal was recorded on the seal chain. */
  lastSealAt: Date | null;
  /** How long the oldest record not yet in a recorded seal has waited; null if none waits. */
  unsealedOldestSeconds: number | null;
}

/** How far the organization's seals trail its records (R3). Run inside its withOrg transaction. */
export async function sealLag(tx: Tx, sealChainId: number, now: Date): Promise<SealLag> {
  const [last] = await tx
    .select({ toBlock: seals.toBlock, recordedAt: seals.recordedAt })
    .from(seals)
    .where(and(eq(seals.chainId, sealChainId), inArray(seals.state, ["recorded", "finalized"])))
    .orderBy(desc(seals.toBlock))
    .limit(1);
  const [oldest] = await tx
    .select({ recordedAt: chainRecords.recordedAt })
    .from(chainRecords)
    .where(last ? gt(chainRecords.blockNumber, last.toBlock) : sql`true`)
    .orderBy(asc(chainRecords.recordedAt))
    .limit(1);
  return {
    lastSealAt: last?.recordedAt ?? null,
    unsealedOldestSeconds: oldest ? seconds(oldest.recordedAt, now) : null,
  };
}

export type EndpointCheck =
  | { state: "ok"; block: bigint }
  | { state: "disagree"; block: bigint; primary: string; witness: string }
  | { state: "lag"; block: bigint; behind: bigint }
  | { state: "unreachable"; error: string };

/**
 * A witness endpoint against the primary (8.4, R2): at the primary's finalized block, the witness
 * must have the same block hash. Behind by more than `lagBlocks` is a lag; a different hash is a
 * disagreement, which means one of them is lying or broken.
 */
export async function checkEndpoint(
  primary: ChainPort,
  witness: ChainPort,
  lagBlocks: number,
): Promise<EndpointCheck> {
  let block: bigint;
  let primaryHash: string | undefined;
  try {
    block = await primary.finalizedBlock();
    primaryHash = (await primary.block(block))?.hash;
  } catch (e) {
    return { state: "unreachable", error: `primary: ${errorMessage(e)}` };
  }
  if (primaryHash === undefined) return { state: "unreachable", error: "primary: no block" };
  try {
    const seen = await witness.block(block);
    if (seen === undefined) {
      const behind = (await primary.latestBlock()) - (await witness.latestBlock());
      return behind > BigInt(lagBlocks) ? { state: "lag", block, behind } : { state: "ok", block };
    }
    return seen.hash === primaryHash
      ? { state: "ok", block }
      : { state: "disagree", block, primary: primaryHash, witness: seen.hash };
  } catch (e) {
    return { state: "unreachable", error: `witness: ${errorMessage(e)}` };
  }
}
