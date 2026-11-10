// Batch reference, spec section 6.3: a verifiable random function built from a BLS signature
// (BLS12-381, public key in G1, signature in G2, ciphersuite
// BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_).
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { ProtocolError } from "./errors.ts";
import { sha256Hex } from "./hash.ts";
import type { Hash } from "./scalars.ts";
import type { BatchProof, IssuerRef, Tracking } from "./schemas.ts";
import { utf8Encode } from "./utf8.ts";

export type { Tracking };

const bls = bls12_381.longSignatures;
const R = bls12_381.fields.Fr.ORDER;
const MESSAGE_TAG = "coa-batchref-v1";
const OUTPUT_TAG = "coa-batchref-v1:out";
const PUBLIC_KEY_RE = /^[0-9a-f]{96}$/;
const SIGMA_RE = /^[0-9a-f]{192}$/;

function invalidTracking(why: string): never {
  throw new ProtocolError("tracking.invalid", why);
}

/**
 * Normalize a tracking id: NFKC; reject if anything outside ASCII remains; uppercase a-z;
 * delete everything but A-Z, 0-9 and `|`. The result is non-empty. `|` appears only in the
 * `lot` scheme, exactly once, with something on each side.
 */
export function normalizeTrackingId(scheme: Tracking["scheme"], id: string): string {
  const nfkc = id.normalize("NFKC");
  if (!/^\p{ASCII}*$/u.test(nfkc)) invalidTracking("tracking id has non-ASCII characters");
  const out = nfkc.toUpperCase().replace(/[^A-Z0-9|]/g, "");
  if (out.length === 0) invalidTracking("tracking id is empty after normalization");
  const parts = out.split("|");
  if (scheme === "lot") {
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
      invalidTracking("a lot id is <producer>|<lot number>");
    }
  } else if (parts.length !== 1) {
    invalidTracking("| is allowed only in the lot scheme");
  }
  return out;
}

/** `"coa-batchref-v1" 0x00 scheme 0x00 jurisdiction 0x00 normalizedId`, UTF-8. */
export function batchRefMessage(tracking: Tracking): Uint8Array {
  const id = normalizeTrackingId(tracking.scheme, tracking.id);
  const z = new Uint8Array([0]);
  return concatBytes(
    utf8Encode(MESSAGE_TAG),
    z,
    utf8Encode(tracking.scheme),
    z,
    utf8Encode(tracking.jurisdiction),
    z,
    utf8Encode(id),
  );
}

/** `batchRef = SHA-256("coa-batchref-v1:out" 0x00 sigma)`, sigma as its 96 bytes. */
export function batchRefFromSigma(sigma: string): Hash {
  if (!SIGMA_RE.test(sigma)) throw new ProtocolError("vrf.sigma", "sigma is 192 lowercase hex");
  return sha256Hex(concatBytes(utf8Encode(OUTPUT_TAG), new Uint8Array([0]), hexToBytes(sigma)));
}

function checkSecretKey(secretKey: Uint8Array): void {
  const n = secretKey.length === 32 ? BigInt(`0x${bytesToHex(secretKey)}`) : 0n;
  if (n <= 0n || n >= R) throw new ProtocolError("vrf.secret-key", "secret key must be 1..r-1");
}

/** The 48-byte compressed G1 public key, as 96 lowercase hex. */
export function vrfPublicKey(secretKey: Uint8Array): string {
  checkSecretKey(secretKey);
  return bytesToHex(bls.getPublicKey(secretKey).toBytes(true));
}

export function generateVrfKey(): { secretKey: Uint8Array; publicKey: string } {
  const { secretKey } = bls.keygen();
  return { secretKey, publicKey: vrfPublicKey(secretKey) };
}

/** The lab's side: sigma and the batch reference for a tracking key. */
export function signBatchRef(
  secretKey: Uint8Array,
  tracking: Tracking,
): { sigma: string; batchRef: Hash } {
  checkSecretKey(secretKey);
  const sig = bls.sign(bls.hash(batchRefMessage(tracking)), secretKey);
  const sigma = bytesToHex(bls.Signature.toBytes(sig));
  return { sigma, batchRef: batchRefFromSigma(sigma) };
}

export type BatchProofResult = { ok: true; batchRef: Hash } | { ok: false; reason: string };

/**
 * Verify sigma for a tracking key under a VRF public key and derive the batch reference.
 * Rejects the identity point, points outside the prime-order subgroup, and any encoding that
 * is not the canonical compressed form, since sigma's bytes determine the reference.
 * Never throws for bad input.
 */
export function verifyBatchProof(
  publicKey: string,
  tracking: Tracking,
  sigma: string,
): BatchProofResult {
  if (!PUBLIC_KEY_RE.test(publicKey)) return { ok: false, reason: "malformed public key" };
  if (!SIGMA_RE.test(sigma)) return { ok: false, reason: "malformed sigma" };
  let message: Uint8Array;
  try {
    message = batchRefMessage(tracking);
  } catch (e) {
    if (e instanceof ProtocolError) return { ok: false, reason: e.message };
    throw e;
  }
  let pk: ReturnType<typeof bls12_381.G1.Point.fromBytes>;
  let sig: ReturnType<typeof bls.Signature.fromBytes>;
  try {
    pk = bls12_381.G1.Point.fromBytes(hexToBytes(publicKey));
  } catch {
    return { ok: false, reason: "public key is not a valid G1 point" };
  }
  try {
    sig = bls.Signature.fromBytes(hexToBytes(sigma));
  } catch {
    return { ok: false, reason: "signature is not a valid G2 point" };
  }
  if (pk.is0()) return { ok: false, reason: "public key is the identity point" };
  if (sig.is0()) return { ok: false, reason: "signature is the identity point" };
  try {
    pk.assertValidity();
    sig.assertValidity();
  } catch {
    return { ok: false, reason: "point is not on the curve" };
  }
  if (!pk.isTorsionFree()) return { ok: false, reason: "public key is outside the subgroup" };
  if (!sig.isTorsionFree()) return { ok: false, reason: "signature is outside the subgroup" };
  if (bytesToHex(pk.toBytes(true)) !== publicKey) {
    return { ok: false, reason: "public key is not canonically encoded" };
  }
  if (bytesToHex(bls.Signature.toBytes(sig)) !== sigma) {
    return { ok: false, reason: "signature is not canonically encoded" };
  }
  if (!bls.verify(sig, bls.hash(message), pk)) {
    return { ok: false, reason: "signature does not verify" };
  }
  return { ok: true, batchRef: batchRefFromSigma(sigma) };
}

// ---------------------------------------------------------------------------
// Trust policy

/** What a verifier accepts beyond the record itself (6.3, 6.7). Widened in state mode (14.1). */
export interface TrustPolicy {
  /** Whether a batch proof made by `authority` is accepted for a record issued by `record`. */
  acceptsBatchAuthority(authority: IssuerRef, record: IssuerRef): boolean;
}

export function sameIssuer(a: IssuerRef, b: IssuerRef): boolean {
  return a.chainId === b.chainId && a.registry === b.registry && a.issuerId === b.issuerId;
}

/** Version 1 default: only the record's own issuer is a batch authority. */
export const defaultTrustPolicy: TrustPolicy = {
  acceptsBatchAuthority: (authority, record) => sameIssuer(authority, record),
};

/** The proofs whose authority the policy accepts; any other is ignored, not failed. */
export function acceptedBatchProofs(
  proofs: readonly BatchProof[],
  recordIssuer: IssuerRef,
  policy: TrustPolicy = defaultTrustPolicy,
): BatchProof[] {
  return proofs.filter((p) => policy.acceptsBatchAuthority(p.authority, recordIssuer));
}
