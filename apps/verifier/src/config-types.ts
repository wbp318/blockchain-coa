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
  /**
   * A lab that moved to another chain (spec 8.7): its other records registries, where a dropped
   * file is also looked for. Each counts only if it is linked to the pinned issuer (6.5).
   */
  recordsRegistries?: IssuerRef[];
  /** Chain id to a block explorer's transaction URL prefix, for the technical details. */
  explorers?: Record<string, string>;
  /** Where the lab's API is; by default this page's own origin, the verification host. */
  apiBase?: string;
  /**
   * State mode (spec 14.1): the jurisdiction's batch authority, whose proofs alone are accepted,
   * and batch history across every lab that has recorded under a batch's reference.
   */
  state?: StateMode;
  /** The lab's accent colour, set in its console: a stripe across the top of the page, never the
   * colours of a verdict. */
  branding?: { accentColor?: string };
}

export interface StateMode {
  /** The authority's issuer: its VRF key is in its issuer metadata. */
  authority: IssuerRef;
  /** Its name, as readers see it. */
  name: string;
  /**
   * Where its issuer metadata is served, absolute or on this host; it is used only if it hashes to
   * the authority's on-chain metadataHash. Default: the metadataURI on chain.
   */
  metadataUrl?: string;
  /** The labs' names, by issuer id. */
  labs?: Record<string, string>;
}
