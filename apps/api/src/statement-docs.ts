// A document the organization vouches for by recording its hash on-chain as a Statement (spec 14):
// a regulator's list of licensed labs, a transparency report, a brand's acknowledgment. The
// document is kept and served by the organization; the chain holds the hash, so a verifier
// believes the document only if the Statement is there and has not been revoked.
//
// One subject (a period, a COA, the licence list) has at most one document in force. Putting a new
// one revokes the one it replaces, first, so the subject never has two in force, even for a moment
// (outbox order is revoke, then record); the database's unique index is the last guard.
import { type Hash, KIND, ZERO_HASH } from "@vcoa/core";
import { enqueueChainOp, statementDocs, type Tx } from "@vcoa/db";
import { and, eq, sql } from "drizzle-orm";
import { Problem } from "./http.ts";

/** The reason a replaced document is revoked with: 255, other (7.4). */
const REPLACED = 255;

export type StatementDocType = typeof statementDocs.$inferSelect.type;

/** One change to a subject at a time: two that raced would each replace the same document. */
export async function lockSubject(tx: Tx, orgId: string, type: StatementDocType, subject: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`statement-docs:${orgId}:${type}:${subject}`}, 0))`,
  );
}

/** The document in force for a subject, if any (call under `lockSubject`). */
export async function activeDoc(tx: Tx, type: StatementDocType, subject: string) {
  const [row] = await tx
    .select()
    .from(statementDocs)
    .where(
      and(
        eq(statementDocs.type, type),
        eq(statementDocs.subject, subject),
        eq(statementDocs.state, "active"),
      ),
    )
    .for("update");
  return row;
}

/**
 * Keep `document` as the subject's document in force, queue its Statement, and revoke the one it
 * replaces. Refused if this exact document was kept before: a revoked record cannot be recorded
 * again, so a document must differ from every earlier one (give it a serial or a date).
 */
export async function putStatementDoc(
  tx: Tx,
  orgId: string,
  actor: string,
  at: Date,
  d: {
    type: StatementDocType;
    subject: string;
    document: object;
    hash: Hash;
    /** The reference the Statement is recorded under; none for a document about no lot. */
    batchRef?: Hash;
  },
): Promise<{ replaced: string[] }> {
  const before = await tx
    .select({ state: statementDocs.state })
    .from(statementDocs)
    .where(eq(statementDocs.recordHash, d.hash));
  if (before.length > 0) {
    throw new Problem(
      409,
      "Conflict",
      "this exact document was kept before; a replaced document cannot be recorded again, so it must differ",
    );
  }
  const old = await activeDoc(tx, d.type, d.subject);
  const replaced: string[] = [];
  if (old !== undefined) {
    await tx
      .update(statementDocs)
      .set({ state: "revoked", revokedAt: at })
      .where(eq(statementDocs.recordHash, old.recordHash));
    await enqueueChainOp(
      tx,
      orgId,
      {
        op: "revoke",
        recordHash: old.recordHash,
        payload: { reasonCode: REPLACED, reasonHash: ZERO_HASH },
      },
      at,
    );
    replaced.push(old.recordHash);
  }
  await tx.insert(statementDocs).values({
    orgId,
    recordHash: d.hash,
    type: d.type,
    subject: d.subject,
    document: d.document,
    state: "active",
    createdBy: actor,
    createdAt: at,
  });
  await enqueueChainOp(
    tx,
    orgId,
    {
      op: "record",
      recordHash: d.hash,
      payload: {
        kind: KIND.Statement,
        purpose: 0,
        batchRef: d.batchRef ?? ZERO_HASH,
        fileHash: ZERO_HASH,
        supersedes: ZERO_HASH,
      },
    },
    at,
  );
  return { replaced };
}

/** Revoke the document in force for a subject, with nothing to replace it; false if none. */
export async function revokeStatementDoc(
  tx: Tx,
  orgId: string,
  d: { type: StatementDocType; subject: string },
  at: Date,
): Promise<string | undefined> {
  const old = await activeDoc(tx, d.type, d.subject);
  if (old === undefined) return undefined;
  await tx
    .update(statementDocs)
    .set({ state: "revoked", revokedAt: at })
    .where(eq(statementDocs.recordHash, old.recordHash));
  await enqueueChainOp(
    tx,
    orgId,
    {
      op: "revoke",
      recordHash: old.recordHash,
      payload: { reasonCode: REPLACED, reasonHash: ZERO_HASH },
    },
    at,
  );
  return old.recordHash;
}
