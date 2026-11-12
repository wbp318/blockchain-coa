// The outbox (spec 9.3). A state change that must reach the chain inserts a row into chain_ops in
// the same transaction as the change itself, and the worker sends it. The payload is exactly what
// the contract takes, so the worker can compare it with what the chain already holds.
//
// The worker moves a business row's state (intakes.state, coas.state) only with conditional
// updates, e.g. queued -> recorded while still queued: a revocation can be requested while the
// record operation is in flight, and must not be overwritten when it confirms.
import { sql } from "drizzle-orm";
import type { Tx } from "./database.ts";
import { chainOps, organizations } from "./schema.ts";

const HASH_RE = /^[0-9a-f]{64}$/;

/** A `RecordInput` (spec 7.2) without its record hash, which is the row's own column. */
export interface RecordPayload {
  /** `Kind`: 1 intake, 2 COA, 3 evidence root, 4 statement, 5 seal. */
  kind: 1 | 2 | 3 | 4 | 5;
  /** Purpose code (7.2). */
  purpose: number;
  /** 64 hex digits; all zeros for none. */
  batchRef: string;
  fileHash: string;
  supersedes: string;
}

/** `revoke(issuerId, recordHash, reasonCode, reasonHash)` (7.4). */
export interface RevokePayload {
  reasonCode: number;
  /** SHA-256 of the canonical revocation notice, or all zeros. */
  reasonHash: string;
}

export type ChainOp =
  | { op: "record"; recordHash: string; payload: RecordPayload }
  | { op: "revoke"; recordHash: string; payload: RevokePayload };

/**
 * Queue an operation for the worker. Call inside the transaction that makes the change. It goes
 * to the organization's records chain, unless `chainId` names another (its seal chain, 8.5).
 */
export async function enqueueChainOp(
  tx: Tx,
  orgId: string,
  op: ChainOp,
  now: Date,
  chainId?: number,
): Promise<number> {
  const hashes =
    op.op === "record"
      ? [op.recordHash, op.payload.batchRef, op.payload.fileHash, op.payload.supersedes]
      : [op.recordHash, op.payload.reasonHash];
  for (const h of hashes) {
    if (!HASH_RE.test(h)) throw new Error(`not a 64-digit lowercase hex hash: ${h}`);
  }
  const [row] = await tx
    .insert(chainOps)
    .values({
      orgId,
      chainId:
        chainId ??
        sql<number>`(select ${organizations.chainId} from ${organizations} where ${organizations.id} = ${orgId})`,
      op: op.op,
      recordHash: op.recordHash,
      payload: op.payload,
      state: "queued",
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: chainOps.id });
  return (row as { id: number }).id;
}
