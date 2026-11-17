// The audit-log checkpoint (spec 9.3, 6.4, 9.7; plan P9.2). Once an hour per organization, the
// worker makes an evidence leaf of kind `audit-log` that commits the head of the organization's
// audit-log hash chain: one manifest entry, path `audit-log/<first>-<last>`, size the number of
// entries covered, sha256 the hash of the last of them. The leaf joins the next evidence batch,
// whose root goes on-chain, so the log up to that entry is tamper-evident to anyone outside the
// lab: rewrite any covered entry and the chain of hashes no longer ends at the committed one.
//
// The first tick of each hour checkpoints what the hour before it logged. The first tick the
// worker ever runs for an organization only starts the clock: its first checkpoint comes at the
// next hour, so each one covers whole hours, and a new deployment does not send a transaction
// for every lab the moment it starts.
//
// No new entries, no leaf. The worker's own entries do not by themselves call for a checkpoint:
// each checkpoint leads to a batch, a transaction, and a seal, all of which the worker logs, and
// each of those entries would otherwise call for the next checkpoint, every hour for ever, with a
// transaction on the records chain each hour and one on Ethereum each day for an idle lab. They
// are covered by the next checkpoint that a person's, a machine's, or the operator's action calls
// for, since every checkpoint starts where the last one ended.
import {
  EvidenceLeafSchema,
  generateNonce,
  type IssuerRef,
  recordHash,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import {
  appendAudit,
  auditLog,
  chainCursors,
  type Database,
  evidenceLeaves,
  type Tx,
} from "@vcoa/db";
import { and, desc, eq, gt, inArray, ne } from "drizzle-orm";

/** The actor of the worker's own audit entries. */
export const WORKER_ACTOR = "worker";
/** The hour last checked, and the last entry a checkpoint covered (in `chain_cursors`). */
const PERIOD = "audit-checkpoint-period";
const COVERED = "audit-checkpoint-seq";

export interface Checkpoint {
  leafHash: string;
  first: number;
  last: number;
  /** The hash of entry `last`: the head the checkpoint commits. */
  head: string;
}

/**
 * Make this period's checkpoint if it is due and something other than the worker has been logged
 * since the last one; returns it, or undefined. Run it before the evidence batcher, so the leaf
 * goes into the batch closed in the same tick.
 */
export async function checkpointAuditLog(
  db: Database,
  org: IssuerRef & { id: string },
  now: Date,
  intervalSeconds: number,
): Promise<Checkpoint | undefined> {
  const period = Math.floor(now.getTime() / 1000 / intervalSeconds);
  return db.withOrg(org.id, async (tx) => {
    const cursors = await tx
      .select()
      .from(chainCursors)
      .where(
        and(
          eq(chainCursors.orgId, org.id),
          eq(chainCursors.chainId, org.chainId),
          inArray(chainCursors.name, [PERIOD, COVERED]),
        ),
      )
      .for("update");
    const cursor = (name: string) => cursors.find((c) => c.name === name)?.blockNumber;
    const checked = cursor(PERIOD);
    if (checked !== undefined && checked >= period) return undefined;
    await setCursor(tx, org, PERIOD, period);
    if (checked === undefined) return undefined;

    const covered = cursor(COVERED) ?? 0;
    const [due] = await tx
      .select({ seq: auditLog.seq })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, org.id),
          gt(auditLog.seq, covered),
          ne(auditLog.actor, WORKER_ACTOR),
        ),
      )
      .limit(1);
    if (due === undefined) return undefined;

    // Entries are appended under a lock held to commit, so what is committed has no gaps.
    const [head] = await tx
      .select({ seq: auditLog.seq, hash: auditLog.hash })
      .from(auditLog)
      .where(eq(auditLog.orgId, org.id))
      .orderBy(desc(auditLog.seq))
      .limit(1);
    if (head === undefined) return undefined;
    const first = covered + 1;
    const last = head.seq;
    const leaf = validateDocument(EvidenceLeafSchema, {
      type: "evidence",
      v: 1,
      nonce: generateNonce(),
      issuer: { chainId: org.chainId, registry: org.registry, issuerId: org.issuerId },
      kind: "audit-log",
      createdAt: timestampFromSeconds(Math.floor(now.getTime() / 1000)),
      manifest: [{ path: `audit-log/${first}-${last}`, size: last - first + 1, sha256: head.hash }],
    });
    if (!leaf.ok) throw new Error(`audit-log checkpoint: ${JSON.stringify(leaf.issues)}`);
    const leafHash = recordHash(leaf.value);
    await tx
      .insert(evidenceLeaves)
      .values({ orgId: org.id, leafHash, leaf: leaf.value, createdAt: now });
    await setCursor(tx, org, COVERED, last);
    await appendAudit(
      tx,
      org.id,
      {
        actor: WORKER_ACTOR,
        action: "audit.checkpoint",
        subject: `evidence:${leafHash}`,
        data: { first, last },
      },
      now,
    );
    return { leafHash, first, last, head: head.hash };
  });
}

async function setCursor(
  tx: Tx,
  org: { id: string; chainId: number },
  name: string,
  value: number,
): Promise<void> {
  await tx
    .insert(chainCursors)
    .values({ orgId: org.id, chainId: org.chainId, name, blockNumber: value })
    .onConflictDoUpdate({
      target: [chainCursors.orgId, chainCursors.chainId, chainCursors.name],
      set: { blockNumber: value },
    });
}
