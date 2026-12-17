// The verifier's HTTP headers (spec 9.4; plan P5.7), per deployment: the Content Security Policy
// lets the page talk to its own origin (the lab's API and .well-known document), the configured
// RPC endpoints, and any HTTPS endpoint a visitor adds (T12): those are added to the configured
// ones and must agree with them, so they can make a check fail but never pass. Scripts stay
// limited to the page's own, by script-src. Written as a `_headers` file (Netlify, Cloudflare
// Pages, and others read it); any other host serves the same headers from `securityHeaders()`.
import type { VerifierConfig } from "../src/config-types.ts";

const origin = (url: string) => new URL(url).origin;

export function securityHeaders(
  config: VerifierConfig,
  scriptHashes: string[],
): Record<string, string> {
  const connect = new Set<string>(["'self'"]);
  if (config.apiBase) connect.add(origin(config.apiBase));
  for (const urls of Object.values(config.rpc)) for (const u of urls) connect.add(origin(u));
  // State mode (14.1): the host serving the authority's issuer metadata, when it is another one.
  const stateMetadata = config.state?.metadataUrl;
  if (stateMetadata !== undefined && /^https?:\/\//.test(stateMetadata))
    connect.add(origin(stateMetadata));
  // A regulator's list of licensed labs (14.1) is read from the regulator's own host.
  if (config.regulator !== undefined) connect.add(origin(config.regulator.baseUrl));
  // A brand's acknowledgments (14.2) are read from the brand's own host.
  for (const b of config.brands ?? []) connect.add(origin(b.baseUrl));
  const everyHttps = [...connect].every((c) => c === "'self'" || c.startsWith("https:"));
  const csp = [
    "default-src 'none'",
    ["script-src 'self'", ...scriptHashes.map((h) => `'${h}'`)].join(" "),
    "style-src 'self'",
    // pdf.js draws to canvases and may hand fonts and images over as data or blob URLs.
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "worker-src 'self'",
    // https: for a visitor's own endpoints (9.4, T12; see withVisitorEndpoints).
    `connect-src ${[...connect].join(" ")} https:`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    // Only when every endpoint is HTTPS: it would break a local development chain.
    ...(everyHttps ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Strict-Transport-Security": "max-age=31536000",
  };
}

/** The `_headers` file: every path gets the security headers; hashed assets cache for a year. */
export function headersFile(config: VerifierConfig, scriptHashes: string[]): string {
  const lines = ["/*"];
  for (const [k, v] of Object.entries(securityHeaders(config, scriptHashes)))
    lines.push(`  ${k}: ${v}`);
  lines.push("", "/assets/*", "  Cache-Control: public, max-age=31536000, immutable", "");
  return lines.join("\n");
}

/** The `_redirects` file: every route is the single page (spec 9.4 routes). */
export const REDIRECTS = "/assets/*  /assets/:splat  200\n/*  /index.html  200\n";
