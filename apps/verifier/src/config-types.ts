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
  /**
   * A regulator whose list of licensed labs this verifier reads (spec 14.1): the page then says
   * whether the lab that issued a COA is on it. The list is believed only if the regulator
   * recorded it on-chain and has not revoked it, so the host that serves it cannot add a lab.
   */
  regulator?: RegulatorMode;
  /**
   * Brands whose acknowledgments of a COA this verifier reads (spec 14.2): a brand, as an issuer,
   * says on-chain that a COA is for its lot and product, and the page shows it beside "Match it to
   * your product". Each is believed only if the brand recorded it on-chain and has not revoked it.
   */
  brands?: BrandMode[];
  /** The lab's accent colour, set in its console: a stripe across the top of the page, never the
   * colours of a verdict. */
  branding?: { accentColor?: string };
}

export interface BrandMode {
  /** The brand's issuer: it records its acknowledgments as Statements. */
  issuer: IssuerRef;
  /** Its name, as readers see it. */
  name: string;
  /** Where it serves them, https (http only on localhost): <baseUrl>/public/v1/acknowledgments/<recordHash>. */
  baseUrl: string;
}

export interface RegulatorMode {
  /** The regulator's issuer: it records its list of licensed labs as a Statement. */
  issuer: IssuerRef;
  /** Its name, as readers see it. */
  name: string;
  /** Where it serves the list, https (http only on localhost): <baseUrl>/public/v1/licensed-labs. */
  baseUrl: string;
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
