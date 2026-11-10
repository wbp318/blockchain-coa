// Batch references (spec 6.3) as the service keeps them. The first time a tracking key is seen it
// is signed under every VRF key that is not lost, and each sigma is stored. The reference written
// on-chain is the active key's, and it never changes for that tracking key, even after rotation.
import {
  type BatchProof,
  generateVrfKey,
  type IssuerRef,
  normalizeTrackingId,
  signBatchRef,
  type Tracking,
  vrfPublicKey,
} from "@vcoa/core";
import { appendAudit, batches, type Database, type Tx, vrfKeys } from "@vcoa/db";
import { and, eq, ne } from "drizzle-orm";
import { Problem } from "./http.ts";
import type { SecretStore } from "./secrets.ts";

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
    const secret = await secrets.get(k.secretRef);
    if (vrfPublicKey(secret) !== k.publicKey) {
      throw new Error(`the secret for VRF key ${k.keyId} does not match its public key`);
    }
    signed.push({ keyId: k.keyId, ...signBatchRef(secret, tracking) });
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
): Promise<string> {
  const normalizedId = normalizeTrackingId(tracking.scheme, tracking.id);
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

/**
 * Create the organization's first VRF key. Rotation, backup, and publishing the key in issuer
 * metadata come with P7.1; until then a second active key is refused.
 */
export async function createVrfKey(
  db: Database,
  secrets: SecretStore,
  orgId: string,
  keyId: string,
  now: Date = new Date(),
): Promise<{ keyId: string; publicKey: string }> {
  if (!/^[a-z0-9-]{1,32}$/.test(keyId)) throw new Error("a key id matches ^[a-z0-9-]{1,32}$");
  const activeKey = (tx: Tx) =>
    tx
      .select({ keyId: vrfKeys.keyId })
      .from(vrfKeys)
      .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.status, "active")));
  const [existing] = await db.withOrg(orgId, activeKey);
  if (existing) throw new Error(`VRF key ${existing.keyId} is already active`);
  const { secretKey, publicKey } = generateVrfKey();
  const secretRef = await secrets.put(`vrf-${orgId}-${keyId}`, secretKey);
  await db.withOrg(orgId, async (tx) => {
    // Checked again under the transaction; the insert and its audit entry commit together.
    const [raced] = await activeKey(tx);
    if (raced) throw new Error(`VRF key ${raced.keyId} is already active`);
    await tx
      .insert(vrfKeys)
      .values({ orgId, keyId, publicKey, secretRef, status: "active", validFrom: now });
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "vrf-key.create",
        subject: `vrf-key:${keyId}`,
        data: { publicKey },
      },
      now,
    );
  });
  return { keyId, publicKey };
}
