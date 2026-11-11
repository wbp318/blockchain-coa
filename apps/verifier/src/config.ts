// Deployment configuration, read at run time from /verifier.json so one reproducible build serves
// every lab and every mirror (spec 9.4). The lab's own server is never asked which RPC endpoints to
// trust: that would let it answer its own question.
import type { IssuerRef } from "@vcoa/core";

export interface VerifierConfig {
  /** Chain id to RPC endpoints, at least two per chain, run by different parties. */
  rpc: Record<string, string[]>;
  /** Development only: one endpoint is enough. */
  allowSingleRpc?: boolean;
  /** Development only: accept http://localhost verification hosts (6.5). */
  allowDevelopmentHosts?: boolean;
  /** A lab's own verifier pins its issuer (6.5); a neutral one resolves it from the domain. */
  pin?: IssuerRef;
  /** Chain id to a block explorer's transaction URL prefix, for the technical details. */
  explorers?: Record<string, string>;
  /** Where the lab's API is; by default this page's own origin, the verification host. */
  apiBase?: string;
  /** The lab's accent colour, set in its console: a stripe across the top of the page, never the
   * colours of a verdict. */
  branding?: { accentColor?: string };
}

/** The accent colour, if it is exactly #rrggbb; anything else is ignored, never put in CSS. */
export function accentColor(cfg: Pick<VerifierConfig, "branding">): string | undefined {
  const c = cfg.branding?.accentColor;
  return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : undefined;
}

export async function loadConfig(fetchFn: typeof fetch = fetch): Promise<VerifierConfig> {
  // Matches the <link rel="preload"> in index.html, so the browser reuses that early response.
  const r = await fetchFn("/verifier.json");
  if (!r.ok) throw new Error(`/verifier.json: HTTP ${r.status}`);
  const cfg = (await r.json()) as VerifierConfig;
  // A visitor may bring their own endpoints (9.4): ?rpc=<url>&rpc=<url> replace the configured ones
  // for every chain.
  const own = new URLSearchParams(window.location.search)
    .getAll("rpc")
    .filter((u) => /^https?:\/\//.test(u));
  if (own.length > 0) {
    cfg.rpc = Object.fromEntries(Object.keys(cfg.rpc).map((k) => [k, own]));
  }
  return cfg;
}
