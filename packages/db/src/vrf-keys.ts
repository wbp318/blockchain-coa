// VRF key statuses as the published issuer document gives them (spec 10.2; plan P7.2). Shared by
// the API, where an administrator activates a document by hand, and the worker, which activates
// it when it sees the document's hash on-chain.
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "./database.ts";
import { vrfKeys } from "./schema.ts";

/**
 * When an issuer document becomes the active one, its VRF key statuses take effect: the key it
 * lists as active becomes the one new tracking keys use, and the key it replaces is retired. Only
 * those two moves are made. A lost key stays lost, and a key is made active only when no other
 * is, so a document that disagrees with the keys table changes nothing rather than failing.
 */
export async function applyPublishedKeyStatuses(
  tx: Tx,
  orgId: string,
  doc: unknown,
): Promise<void> {
  const listed = (doc as { vrfKeys?: { id: string; status: string }[] }).vrfKeys ?? [];
  const ids = (status: string) => listed.filter((k) => k.status === status).map((k) => k.id);
  const retired = ids("retired");
  if (retired.length > 0) {
    await tx
      .update(vrfKeys)
      .set({ status: "retired" })
      .where(
        and(
          eq(vrfKeys.orgId, orgId),
          inArray(vrfKeys.keyId, retired),
          eq(vrfKeys.status, "active"),
        ),
      );
  }
  const [active] = ids("active");
  if (active === undefined) return;
  const current = await tx
    .select({ keyId: vrfKeys.keyId })
    .from(vrfKeys)
    .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.status, "active")));
  if (current.some((k) => k.keyId !== active)) return;
  await tx
    .update(vrfKeys)
    .set({ status: "active" })
    .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.keyId, active), eq(vrfKeys.status, "pending")));
}
