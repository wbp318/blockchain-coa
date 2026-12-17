// Batch references (spec 6.3) as the service keeps them. The first time a tracking key is seen it
// is signed under every VRF key that is not lost, and each sigma is stored. The reference written
// on-chain is the active key's, and it never changes for that tracking key, even after rotation.
import {
  type BatchProof,
  type IssuerRef,
  normalizeTrackingId,
  signBatchRef,
  type Tracking,
} from "@vcoa/core";
import type { SecretStore } from "@vcoa/db";
import { authorityBatches, batches, organizations, type Tx, vrfKeys } from "@vcoa/db";
import { and, eq, ne } from "drizzle-orm";
import type { BatchAuthority } from "./batch-authority.ts";
import { Problem } from "./http.ts";
import { vrfSecret } from "./vrf-keys.ts";

const trackingKey = (orgId: string, scheme: string, jurisdiction: string, normalizedId: string) =>
  and(
    eq(batches.orgId, orgId),
    eq(batches.scheme, scheme),
    eq(batches.jurisdiction, jurisdiction),
    eq(batches.normalizedId, normalizedId),
  );

interface Signed {
  keyId: string;
  sigma: string;
  batchRef: string;
}

/**
 * Sigma for the tracking key under every VRF key that is not lost and has no stored proof.
 * Throws when nothing is stored and there is no active key, since a new tracking key needs one.
 */
async function signMissing(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  tracking: Tracking,
  normalizedId: string,
): Promise<{ signed: Signed[]; hasOnChain: boolean; activeKeyId: string | undefined }> {
  const stored = await tx
    .select()
    .from(batches)
    .where(trackingKey(orgId, tracking.scheme, tracking.jurisdiction, normalizedId));
  const keys = await tx
    .select()
    .from(vrfKeys)
    .where(and(eq(vrfKeys.orgId, orgId), ne(vrfKeys.status, "lost")));
  const hasOnChain = stored.some((b) => b.onChain);
  const activeKeyId = keys.find((k) => k.status === "active")?.keyId;
  if (!hasOnChain && activeKeyId === undefined) {
    throw new Problem(
      409,
      "No active VRF key",
      "the organization needs an active VRF key before it can record a tracking key",
    );
  }
  const signed: Signed[] = [];
  for (const k of keys) {
    if (stored.some((b) => b.keyId === k.keyId)) continue;
    signed.push({ keyId: k.keyId, ...signBatchRef(await vrfSecret(secrets, k), tracking) });
  }
  return { signed, hasOnChain, activeKeyId };
}

/**
 * The on-chain batch reference for a tracking key. The first time it is seen it is signed under
 * every VRF key that is not lost, each sigma is stored, and the active key's reference becomes
 * the on-chain one for good. Call inside the transaction that records the intake or COA (9.3).
 */
export async function resolveBatchRef(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  tracking: Tracking,
  now: Date,
  shared?: BatchAuthority,
): Promise<string> {
  const normalizedId = normalizeTrackingId(tracking.scheme, tracking.id);
  if (await usesSharedAuthority(tx, orgId)) {
    return sharedBatchRef(tx, orgId, tracking, normalizedId, now, shared);
  }
  const { signed, hasOnChain, activeKeyId } = await signMissing(
    tx,
    secrets,
    orgId,
    tracking,
    normalizedId,
  );
  for (const s of signed) {
    // A concurrent first use computes the same sigma (BLS signatures are unique), so a conflict
    // here is the same row arriving twice.
    await tx
      .insert(batches)
      .values({
        orgId,
        scheme: tracking.scheme,
        jurisdiction: tracking.jurisdiction,
        normalizedId,
        keyId: s.keyId,
        sigma: s.sigma,
        batchRef: s.batchRef,
        firstSeen: now,
        onChain: !hasOnChain && s.keyId === activeKeyId,
      })
      .onConflictDoNothing();
  }
  const [row] = await tx
    .select({ batchRef: batches.batchRef })
    .from(batches)
    .where(
      and(
        trackingKey(orgId, tracking.scheme, tracking.jurisdiction, normalizedId),
        eq(batches.onChain, true),
      ),
    );
  if (row === undefined) throw new Error("no on-chain batch reference after resolving");
  return row.batchRef;
}

/**
 * The proofs a bundle carries for a record with this on-chain reference (spec 6.3, "VRF key
 * rotation"): every stored proof, including a lost key's, which keeps a batch first seen before
 * the loss linked; and a proof under any key that is not lost and was added since the tracking
 * key was first seen, computed here and not stored, so reading a bundle changes nothing.
 */
export async function batchProofs(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  authority: IssuerRef,
  onChainRef: string,
): Promise<BatchProof[]> {
  // A reference from the shared authority: its proof, which the lab cannot add to (14.1).
  const [fromAuthority] = await tx
    .select()
    .from(authorityBatches)
    .where(and(eq(authorityBatches.orgId, orgId), eq(authorityBatches.batchRef, onChainRef)));
  if (fromAuthority) {
    return [
      {
        authority: fromAuthority.authority,
        keyId: fromAuthority.keyId,
        sigma: fromAuthority.sigma,
      },
    ];
  }
  const [primary] = await tx
    .select()
    .from(batches)
    .where(
      and(eq(batches.orgId, orgId), eq(batches.batchRef, onChainRef), eq(batches.onChain, true)),
    );
  if (primary === undefined) return [];
  // A normalized id normalizes to itself, so it stands in for the id as entered.
  const tracking = {
    scheme: primary.scheme,
    jurisdiction: primary.jurisdiction,
    id: primary.normalizedId,
  } as Tracking;
  const stored = await tx
    .select({ keyId: batches.keyId, sigma: batches.sigma })
    .from(batches)
    .where(trackingKey(orgId, primary.scheme, primary.jurisdiction, primary.normalizedId));
  const { signed } = await signMissing(tx, secrets, orgId, tracking, primary.normalizedId);
  return [...stored, ...signed]
    .sort((a, b) => (a.keyId < b.keyId ? -1 : a.keyId > b.keyId ? 1 : 0))
    .map((r) => ({ authority, keyId: r.keyId, sigma: r.sigma }));
}

/** Whether the organization takes its batch references from the shared authority (14.1). */
async function usesSharedAuthority(tx: Tx, orgId: string): Promise<boolean> {
  const [org] = await tx
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return org?.settings["sharedBatchAuthority"] === true;
}

/**
 * The reference for a tracking key from the shared authority, fixed at first use: the proof is
 * asked for once and kept, so a later change of the authority's key never moves a batch.
 */
async function sharedBatchRef(
  tx: Tx,
  orgId: string,
  tracking: Tracking,
  normalizedId: string,
  now: Date,
  shared: BatchAuthority | undefined,
): Promise<string> {
  const where = and(
    eq(authorityBatches.orgId, orgId),
    eq(authorityBatches.scheme, tracking.scheme),
    eq(authorityBatches.jurisdiction, tracking.jurisdiction),
    eq(authorityBatches.normalizedId, normalizedId),
  );
  const [kept] = await tx.select().from(authorityBatches).where(where);
  if (kept) return kept.batchRef;
  if (shared === undefined) {
    throw new Problem(
      503,
      "No batch authority",
      "this organization takes batch references from a shared authority, and none is configured",
    );
  }
  // A service that refuses, does not answer, or answers with a proof that does not check is a
  // reference not made: the intake or COA waits, and nothing is recorded under a guess.
  let proof: Awaited<ReturnType<BatchAuthority["prove"]>>;
  try {
    proof = await shared.prove({ ...tracking, id: normalizedId } as Tracking);
  } catch (e) {
    throw new Problem(
      502,
      "Batch authority",
      `the batch authority gave no proof: ${(e as Error).message}`,
    );
  }
  await tx
    .insert(authorityBatches)
    .values({
      orgId,
      scheme: tracking.scheme,
      jurisdiction: tracking.jurisdiction,
      normalizedId,
      authority: shared.authority,
      keyId: proof.keyId,
      sigma: proof.sigma,
      batchRef: proof.batchRef,
      firstSeen: now,
    })
    .onConflictDoNothing();
  const [row] = await tx.select().from(authorityBatches).where(where);
  return (row ?? proof).batchRef;
}
