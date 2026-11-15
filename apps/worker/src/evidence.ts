// The evidence batcher (spec 6.4, 9.3; plan P9.1). Once an interval (10 minutes by default) per
// organization, every leaf still waiting goes into one Merkle tree, in the order the leaves were
// made: RFC 6962, each leaf's data its 32-byte leafHash. In one transaction the batch is closed,
// each leaf gets its index and its proof, the root is queued for the chain as a record of kind
// EvidenceRoot, and the audit log says so (the outbox rule of 9.3). The worker's confirmation step
// then marks the batch recorded, and finalized, as it does every record.
import { type EvidenceLeaf, type EvidenceProof, MerkleTree, ZERO_HASH } from "@vcoa/core";
import {
  appendAudit,
  chainCursors,
  type Database,
  enqueueChainOp,
  evidenceBatches,
  evidenceLeaves,
  type Tx,
} from "@vcoa/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));

/** The kind of an evidence root on-chain (spec 7.2). */
export const KIND_EVIDENCE_ROOT = 3;
const CURSOR = "evidence-period";

export interface ClosedBatch {
  id: number;
  root: string;
  size: number;
}

/**
 * Close this interval's batch if it is due and leaves wait; returns it, or undefined. The cursor
 * keeps it to once an interval, even across restarts.
 */
export async function closeEvidenceBatch(
  db: Database,
  org: { id: string; chainId: number },
  now: Date,
  intervalSeconds: number,
): Promise<ClosedBatch | undefined> {
  const period = Math.floor(now.getTime() / 1000 / intervalSeconds);
  return db.withOrg(org.id, async (tx) => {
    const [cursor] = await tx
      .select()
      .from(chainCursors)
      .where(and(eq(chainCursors.chainId, org.chainId), eq(chainCursors.name, CURSOR)))
      .for("update");
    if (cursor && cursor.blockNumber >= period) return undefined;
    await tx
      .insert(chainCursors)
      .values({ orgId: org.id, chainId: org.chainId, name: CURSOR, blockNumber: period })
      .onConflictDoUpdate({
        target: [chainCursors.orgId, chainCursors.chainId, chainCursors.name],
        set: { blockNumber: period },
      });
    const waiting = await tx
      .select({ leafHash: evidenceLeaves.leafHash, leaf: evidenceLeaves.leaf })
      .from(evidenceLeaves)
      .where(isNull(evidenceLeaves.batchId))
      .orderBy(asc(evidenceLeaves.seq));
    // No batch is made when there are no leaves (6.4).
    if (waiting.length === 0) return undefined;
    return writeBatch(tx, org.id, waiting, now);
  });
}

async function writeBatch(
  tx: Tx,
  orgId: string,
  waiting: { leafHash: string; leaf: unknown }[],
  now: Date,
): Promise<ClosedBatch> {
  const tree = new MerkleTree(waiting.map((w) => bytes(w.leafHash)));
  const root = hex(tree.root);
  const size = waiting.length;
  const [batch] = await tx
    .insert(evidenceBatches)
    .values({ orgId, root, size, state: "closed", createdAt: now, closedAt: now })
    .returning({ id: evidenceBatches.id });
  const id = (batch as { id: number }).id;
  // Each leaf's index and proof, set in chunks of one statement each: a batch can hold thousands.
  const CHUNK = 500;
  for (let start = 0; start < size; start += CHUNK) {
    const rows = waiting.slice(start, start + CHUNK).map((w, j) => {
      const index = start + j;
      const proof: EvidenceProof = {
        leaf: w.leaf as EvidenceLeaf,
        leafHash: w.leafHash,
        root,
        index,
        size,
        path: tree.proof(index).map(hex),
      };
      return sql`(${w.leafHash}, ${index}::integer, ${JSON.stringify(proof)}::jsonb)`;
    });
    await tx.execute(sql`
      update evidence_leaves as l
         set batch_id = ${id}, leaf_index = v.idx, proof = v.proof
        from (values ${sql.join(rows, sql`, `)}) as v(leaf_hash, idx, proof)
       where l.org_id = ${orgId} and l.leaf_hash = v.leaf_hash and l.batch_id is null`);
  }
  await enqueueChainOp(
    tx,
    orgId,
    {
      op: "record",
      recordHash: root,
      payload: {
        kind: KIND_EVIDENCE_ROOT,
        purpose: 0,
        batchRef: ZERO_HASH,
        fileHash: ZERO_HASH,
        supersedes: ZERO_HASH,
      },
    },
    now,
  );
  await appendAudit(
    tx,
    orgId,
    {
      actor: "worker",
      action: "evidence.batch",
      subject: `evidence-batch:${id}`,
      data: { root, size },
    },
    now,
  );
  return { id, root, size };
}

/** The batches whose roots these record operations carried move with them (9.3, Confirmation). */
export async function markEvidenceBatches(
  tx: Tx,
  orgId: string,
  roots: string[],
  from: "closed" | "recorded",
  to: "closed" | "recorded" | "finalized",
): Promise<void> {
  if (roots.length === 0) return;
  await tx
    .update(evidenceBatches)
    .set({ state: to })
    .where(
      and(
        eq(evidenceBatches.orgId, orgId),
        inArray(evidenceBatches.root, roots),
        eq(evidenceBatches.state, from),
      ),
    );
}
