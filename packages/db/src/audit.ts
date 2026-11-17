// The audit log (spec 9.7): append-only and hash-chained per organization. The hash is core's
// (auditEntryHash), so the service and an auditor's verifier compute it the same way.
//   hash = SHA-256(JCS({ seq, at, actor, action, subject, data, prevHash }))
// The first entry's prevHash is 64 zeros. Appends are serialized per organization with a
// transaction-scoped advisory lock, so concurrent requests cannot fork the chain.
import { AUDIT_GENESIS, auditEntryHash, type JsonObject, timestampFromSeconds } from "@vcoa/core";
import { desc, eq, sql } from "drizzle-orm";
import type { Tx } from "./database.ts";
import { auditLog } from "./schema.ts";

export const GENESIS = AUDIT_GENESIS;

export interface AuditInput {
  actor: string;
  action: string;
  subject: string;
  /** Inside the canonical JSON profile: no null, no floats. */
  data?: JsonObject;
}

export interface AuditEntry {
  seq: number;
  at: string;
  actor: string;
  action: string;
  subject: string;
  data: JsonObject;
  prevHash: string;
  hash: string;
}

/** The entry's hash, as core defines it for anyone checking an audit package (spec 9.5). */
export function entryHash(e: Omit<AuditEntry, "hash">): string {
  return auditEntryHash(e);
}

export async function appendAudit(
  tx: Tx,
  orgId: string,
  input: AuditInput,
  now: Date,
): Promise<AuditEntry> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`audit:${orgId}`}, 0))`);
  const [head] = await tx
    .select({ seq: auditLog.seq, hash: auditLog.hash })
    .from(auditLog)
    // Explicit, not left to row-level security: an operator task runs as the owner, which RLS
    // does not filter.
    .where(eq(auditLog.orgId, orgId))
    .orderBy(desc(auditLog.seq))
    .limit(1);
  const base = {
    seq: (head?.seq ?? 0) + 1,
    at: timestampFromSeconds(Math.floor(now.getTime() / 1000)),
    actor: input.actor,
    action: input.action,
    subject: input.subject,
    data: input.data ?? {},
    prevHash: head?.hash ?? GENESIS,
  };
  const entry: AuditEntry = { ...base, hash: entryHash(base) };
  await tx.insert(auditLog).values({ orgId, ...entry });
  return entry;
}

/** Check a whole chain, in seq order: sequence, links, and every hash. */
export function verifyAuditChain(
  entries: readonly AuditEntry[],
): { ok: true } | { ok: false; seq: number; reason: string } {
  let prev = GENESIS;
  for (const [i, e] of entries.entries()) {
    if (e.seq !== i + 1) return { ok: false, seq: e.seq, reason: "sequence gap" };
    if (e.prevHash !== prev)
      return { ok: false, seq: e.seq, reason: "previous hash does not match" };
    if (entryHash(e) !== e.hash)
      return { ok: false, seq: e.seq, reason: "entry hash does not match" };
    prev = e.hash;
  }
  return { ok: true };
}
