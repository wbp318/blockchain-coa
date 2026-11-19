// Registry links (spec 6.5, 8.7): how a lab that records on more than one registry, after moving
// to another chain, says that both are its own. Each registry records, under its own issuer, a
// Statement whose hash is that of the link document naming it and the other registry. A verifier
// computes the hash from the two registries alone; there is no document to fetch.
import { recordHash } from "./hash.ts";
import type { Hash } from "./scalars.ts";
import type { IssuerRef } from "./schemas.ts";

/** `{ type: "registry-link", v: 1, issuer, linked }`: recorded in `issuer`'s registry. */
export interface RegistryLink {
  type: "registry-link";
  v: 1;
  issuer: IssuerRef;
  linked: IssuerRef;
}

const ref = (r: IssuerRef): IssuerRef => ({
  chainId: r.chainId,
  registry: r.registry.toLowerCase() as IssuerRef["registry"],
  issuerId: r.issuerId,
});

export function registryLink(issuer: IssuerRef, linked: IssuerRef): RegistryLink {
  return { type: "registry-link", v: 1, issuer: ref(issuer), linked: ref(linked) };
}

/** The hash of the link document `issuer`'s registry records to name `linked` as the same lab's. */
export function registryLinkHash(issuer: IssuerRef, linked: IssuerRef): Hash {
  return recordHash(registryLink(issuer, linked));
}
