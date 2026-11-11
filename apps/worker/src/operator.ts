// Operator actions on the outbox.
import { appendAudit, chainOps, type Database, enqueueChainOp, type RecordPayload } from "@vcoa/db";
import { and, desc, eq, inArray } from "drizzle-orm";

/**
 * After a signer is invalidated (spec 7.3, scenario S8), queue the genuine records again so the
 * current signer re-attests them; each keeps its original recordedAt. Which records are genuine
 * is decided from the service's own database and audit log, not from the chain (10.2). Returns
 * how many were queued; a hash the service never recorded is refused.
 */
export async function queueReattestation(
  db: Database,
  orgId: string,
  recordHashes: string[],
  actor: string,
  now: Date = new Date(),
): Promise<number> {
  return db.withOrg(orgId, async (tx) => {
    const done = await tx
      .select()
      .from(chainOps)
      .where(
        and(
          eq(chainOps.op, "record"),
          inArray(chainOps.recordHash, recordHashes),
          inArray(chainOps.state, ["confirmed", "finalized"]),
        ),
      )
      .orderBy(desc(chainOps.id));
    for (const h of recordHashes) {
      const original = done.find((o) => o.recordHash === h);
      if (original === undefined) throw new Error(`the service has no recorded operation for ${h}`);
      await enqueueChainOp(
        tx,
        orgId,
        { op: "record", recordHash: h, payload: original.payload as RecordPayload },
        now,
      );
    }
    await appendAudit(
      tx,
      orgId,
      {
        actor,
        action: "chain.reattest.queue",
        subject: `org:${orgId}`,
        data: { records: recordHashes },
      },
      now,
    );
    return recordHashes.length;
  });
}
