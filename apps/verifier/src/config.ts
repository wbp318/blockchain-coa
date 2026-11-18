// Deployment configuration, read at run time from /verifier.json so one reproducible build serves
// every lab and every mirror (spec 9.4). The lab's own server is never asked which RPC endpoints to
// trust: that would let it answer its own question.
import type { VerifierConfig } from "./config-types.ts";

export type { VerifierConfig } from "./config-types.ts";

/** The accent colour, if it is exactly #rrggbb; anything else is ignored, never put in CSS. */
export function accentColor(cfg: Pick<VerifierConfig, "branding">): string | undefined {
  const c = cfg.branding?.accentColor;
  return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : undefined;
}

/**
 * A visitor's own endpoints (spec 9.4, 10.1 T12): `?rpc=<url>&rpc=<url>` adds them to every
 * chain's configured ones, never replaces them. Every endpoint must agree, so one the visitor
 * trusts can expose configured endpoints that lie; and a link that names an attacker's endpoints
 * can only make the check fail, never pass a forged record on the lab's own page.
 */
export function withVisitorEndpoints(cfg: VerifierConfig, search: string): VerifierConfig {
  const own = new URLSearchParams(search).getAll("rpc").filter((u) => /^https?:\/\//.test(u));
  if (own.length === 0) return cfg;
  return {
    ...cfg,
    rpc: Object.fromEntries(
      Object.entries(cfg.rpc).map(([k, configured]) => [k, [...new Set([...configured, ...own])]]),
    ),
  };
}

export async function loadConfig(fetchFn: typeof fetch = fetch): Promise<VerifierConfig> {
  // Matches the <link rel="preload"> in index.html, so the browser reuses that early response.
  const r = await fetchFn("/verifier.json");
  if (!r.ok) throw new Error(`/verifier.json: HTTP ${r.status}`);
  return withVisitorEndpoints((await r.json()) as VerifierConfig, window.location.search);
}
