// A shared batch authority (spec 14.1; plan P8.10). In state mode the jurisdiction, or a contractor
// for it, holds one VRF key and returns the proof for a tracking key to any licensed lab, so every
// lab derives the same batch reference and the registry's batchIssuers shows every lab that has
// tested a batch. A lab that uses it (its setting `sharedBatchAuthority`) asks it instead of
// signing with its own keys. The authority is an issuer too: its VRF key is in its own issuer
// metadata, which state verifiers check against the chain.
import { type IssuerRef, signBatchRef, type Tracking, vrfPublicKey } from "@vcoa/core";

export interface BatchAuthority {
  readonly authority: IssuerRef;
  /** The proof for a tracking key under the authority's active key, and the reference it gives. */
  prove(tracking: Tracking): Promise<{ keyId: string; sigma: string; batchRef: string }>;
}

/**
 * An authority whose key is held in this process: for demonstrations and tests. A real one is the
 * state's own service, reached over the network behind the same interface.
 */
export function localBatchAuthority(
  authority: IssuerRef,
  keyId: string,
  secretKey: Uint8Array,
): BatchAuthority & { publicKey: string } {
  return {
    authority,
    publicKey: vrfPublicKey(secretKey),
    async prove(tracking) {
      return { keyId, ...signBatchRef(secretKey, tracking) };
    },
  };
}
