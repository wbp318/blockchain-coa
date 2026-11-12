// The verifier's deployment configuration as a type, apart from the code that loads it in the
// browser, so the tools that write its headers (tooling/headers.ts) and the hosts that serve it
// (apps/gateway) can use it without the DOM.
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
