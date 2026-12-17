// A lab's side of the shared batch authority (spec 14.1; plan P12.2): asks the state's service for
// the proof of a tracking key, over the network, behind the `BatchAuthority` interface the API
// already uses. The lab does not trust the answer: the proof must verify under the public key the
// authority's issuer metadata names for that key id, and give the reference it states. A service
// that is wrong, or an attacker in the middle, can make a request fail, never put a reference in a
// lab's records that a verifier would refuse.
import { type IssuerRef, type Tracking, verifyBatchProof } from "@vcoa/core";
import type { BatchAuthority } from "./batch-authority.ts";
import { issuerArg } from "./batch-authority-service.ts";

export interface HttpBatchAuthorityOptions {
  /** The authority's issuer. */
  authority: IssuerRef;
  /** The service's base URL: https, except localhost. */
  url: string;
  /** This lab's credential. */
  token: string;
  /** The authority's VRF public keys by key id, from its issuer metadata. */
  publicKeys: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function httpBatchAuthority(o: HttpBatchAuthorityOptions): BatchAuthority {
  const base = o.url.replace(/\/+$/, "");
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)) {
    throw new Error("the batch authority's URL must be https");
  }
  const doFetch = o.fetch ?? fetch;
  return {
    authority: o.authority,
    async prove(tracking: Tracking) {
      const r = await doFetch(`${base}/v1/proofs`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
        body: JSON.stringify({
          scheme: tracking.scheme,
          jurisdiction: tracking.jurisdiction,
          id: tracking.id,
          ...(tracking.samplePackageId === undefined
            ? {}
            : { samplePackageId: tracking.samplePackageId }),
        }),
        signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      });
      if (r.status !== 200) throw new Error(`the batch authority answered HTTP ${r.status}`);
      const body = (await r.json()) as { keyId?: unknown; sigma?: unknown; batchRef?: unknown };
      const { keyId, sigma, batchRef } = body;
      if (typeof keyId !== "string" || typeof sigma !== "string" || typeof batchRef !== "string") {
        throw new Error("the batch authority's answer is malformed");
      }
      const key = o.publicKeys[keyId];
      if (key === undefined) throw new Error(`the batch authority used an unknown key, ${keyId}`);
      const v = verifyBatchProof(key, tracking, sigma);
      if (!v.ok) throw new Error(`the batch authority's proof does not verify: ${v.reason}`);
      if (v.batchRef !== batchRef)
        throw new Error("the batch authority's reference is not its proof's");
      return { keyId, sigma, batchRef: v.batchRef };
    },
  };
}

/**
 * The shared authority a lab's processes ask, from the environment (plan P12.2), or nothing when
 * the lab keeps its own keys:
 *   BATCH_AUTHORITY_ISSUER  <chain id>:<registry>:<issuer id>
 *   BATCH_AUTHORITY_URL     the service's base URL (https)
 *   BATCH_AUTHORITY_TOKEN   this lab's credential from the operator
 *   BATCH_AUTHORITY_KEYS    JSON: key id to VRF public key, as in the authority's issuer metadata
 */
export function batchAuthorityFromEnv(
  env: Record<string, string | undefined>,
): BatchAuthority | undefined {
  const url = env["BATCH_AUTHORITY_URL"];
  if (!url) return undefined;
  const token = env["BATCH_AUTHORITY_TOKEN"];
  const issuer = env["BATCH_AUTHORITY_ISSUER"];
  const keys = env["BATCH_AUTHORITY_KEYS"];
  if (!token || !issuer || !keys) {
    throw new Error(
      "BATCH_AUTHORITY_URL needs BATCH_AUTHORITY_TOKEN, BATCH_AUTHORITY_ISSUER and BATCH_AUTHORITY_KEYS",
    );
  }
  return httpBatchAuthority({
    authority: issuerArg(issuer),
    url,
    token,
    publicKeys: JSON.parse(keys) as Record<string, string>,
  });
}
