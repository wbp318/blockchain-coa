// Which batch authorities a verifier accepts (6.3, 6.7). Kept apart from the BLS code in
// batch-ref.ts, so a verifier can decide what to check before loading it (plan P5.5).
import type { BatchProof, IssuerRef } from "./schemas.ts";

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
