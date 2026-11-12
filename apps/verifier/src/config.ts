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
