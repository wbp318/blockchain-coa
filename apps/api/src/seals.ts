// Seals as the API serves them (spec 8.5, 9.2; plan P8.6): seal proofs in a record's bundle, and
// the published seal documents with their ordered lists of logs, for anyone to mirror and check.
// Only seals recorded on the seal chain are published; the worker makes and records them.
import {
  EVENT_TOPICS,
  type IssuerRef,
  type Log,
  MerkleTree,
  type SealDocument,
  type SealProof,
  sealLeafHash,
} from "@vcoa/core";
import { sealLeaves, seals, type Tx } from "@vcoa/db";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";

const PUBLISHED = ["recorded", "finalized"];
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** The seal's leaf list, in order. */
export async function sealLogs(tx: Tx, sealHash: string): Promise<Log[]> {
  const rows = await tx
    .select({ log: sealLeaves.log })
    .from(sealLeaves)
    .where(eq(sealLeaves.sealHash, sealHash))
    .orderBy(asc(sealLeaves.leafIndex));
  return rows.map((r) => r.log as Log);
}

/** The organization's published seals, oldest first. */
export async function publishedSeals(tx: Tx, sealer: IssuerRef) {
  return tx
    .select()
    .from(seals)
    .where(and(eq(seals.chainId, sealer.chainId), inArray(seals.state, PUBLISHED)))
    .orderBy(asc(seals.fromBlock));
}

/** One published seal, or undefined. */
export async function publishedSeal(tx: Tx, sealer: IssuerRef, sealHash: string) {
  const [row] = await tx
    .select()
    .from(seals)
    .where(
      and(
        eq(seals.sealHash, sealHash),
        eq(seals.chainId, sealer.chainId),
        inArray(seals.state, PUBLISHED),
      ),
    );
  return row;
}

/**
 * A proof for each published seal that covers the record's block (spec 8.5, "Seal proof"): the
 * seal, the record's Recorded log, its position, and the audit path to the seal's root.
 */
export async function sealProofs(
  tx: Tx,
  sealer: IssuerRef | undefined,
  recordHash: string,
  blockNumber: number,
): Promise<SealProof[]> {
  if (sealer === undefined) return [];
  const covering = await tx
    .select()
    .from(seals)
    .where(
      and(
        eq(seals.chainId, sealer.chainId),
        inArray(seals.state, PUBLISHED),
        lte(seals.fromBlock, blockNumber),
        gte(seals.toBlock, blockNumber),
      ),
    )
    .orderBy(asc(seals.fromBlock));
  const out: SealProof[] = [];
  for (const row of covering) {
    const logs = await sealLogs(tx, row.sealHash);
    const index = logs.findIndex(
      (l) => l.topics[0] === EVENT_TOPICS.Recorded && l.topics[2] === recordHash,
    );
    if (index < 0 || row.txHash === null) continue;
    const tree = new MerkleTree(logs.map((l) => bytes(sealLeafHash(l))));
    out.push({
      seal: row.document as SealDocument,
      log: logs[index] as Log,
      index,
      path: tree.proof(index).map(hex),
      anchor: { ...sealer, txHash: row.txHash },
    });
  }
  return out;
}
