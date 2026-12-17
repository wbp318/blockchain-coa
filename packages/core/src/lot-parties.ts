// A lot's parties (spec 14.1): which issuers the lot authority says belong to a lot. The authority
// records a Statement whose hash is that of this document, under the lot's `batchRef`, and serves
// the document itself; a verifier believes the document only if its hash is an active Statement
// of the authority's, so nobody else can add a party, and the authority cannot quietly change the
// list (an old one is revoked, and stays visible). It is a list the authority vouches for, not a
// proof that each party handled the lot.
import { z } from "zod";
import { recordHash } from "./hash.ts";
import { type Hash, HashSchema } from "./scalars.ts";
import { type IssuerRef, IssuerRefSchema } from "./schemas.ts";

export interface LotParties {
  type: "lot-parties";
  v: 1;
  /** The lot authority that makes and records this list. */
  authority: IssuerRef;
  /** The lot's reference on-chain. */
  batchRef: Hash;
  /** The issuers that are parties of the lot, in a fixed order. */
  parties: IssuerRef[];
}

export const LotPartiesSchema = z.strictObject({
  type: z.literal("lot-parties"),
  v: z.literal(1),
  authority: IssuerRefSchema,
  batchRef: HashSchema,
  parties: z.array(IssuerRefSchema).min(1).max(1000),
});

const norm = (r: IssuerRef): IssuerRef => ({
  chainId: r.chainId,
  registry: r.registry.toLowerCase() as IssuerRef["registry"],
  issuerId: r.issuerId,
});

const order = (a: IssuerRef, b: IssuerRef) =>
  a.chainId - b.chainId || a.registry.localeCompare(b.registry) || a.issuerId - b.issuerId;

/** The document, with parties in a fixed order and none twice, so one list has one hash. */
export function lotParties(
  authority: IssuerRef,
  batchRef: Hash,
  parties: readonly IssuerRef[],
): LotParties {
  const sorted = parties.map(norm).sort(order);
  const unique = sorted.filter((p, i) => i === 0 || order(sorted[i - 1] as IssuerRef, p) !== 0);
  return {
    type: "lot-parties",
    v: 1,
    authority: norm(authority),
    batchRef: batchRef.toLowerCase() as Hash,
    parties: unique,
  };
}

/** The hash the authority records, with kind `Statement` and the lot's `batchRef`, to vouch for it. */
export const lotPartiesHash = (doc: LotParties): Hash => recordHash(doc);
