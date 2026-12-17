// A regulator's list of licensed labs (spec 14.1): which issuers the regulator says it licenses.
// The regulator records a Statement whose hash is that of this document, under its own issuer, and
// serves the document itself; a verifier believes the document only if its hash is an active
// Statement of the regulator's, so nobody else can add a lab, and the regulator cannot quietly
// change the list (an old one is revoked, and stays visible). It is the regulator's word about who
// is licensed now, not a judgement on any record the lab made.
import { z } from "zod";
import { recordHash } from "./hash.ts";
import type { Hash } from "./scalars.ts";
import { type IssuerRef, IssuerRefSchema } from "./schemas.ts";

export interface LicensedLabs {
  type: "licensed-labs";
  v: 1;
  /** The regulator that makes and records this list. */
  regulator: IssuerRef;
  /**
   * Which list this is, counting from 1. A list that goes back to an earlier set of labs (a lab
   * reinstated) is still a new document with a new hash, because a revoked record cannot be
   * recorded again.
   */
  seq: number;
  /** The issuers that are licensed labs, in a fixed order. */
  labs: IssuerRef[];
}

export const LicensedLabsSchema = z.strictObject({
  type: z.literal("licensed-labs"),
  v: z.literal(1),
  regulator: IssuerRefSchema,
  seq: z.number().int().min(1).max(1_000_000),
  labs: z.array(IssuerRefSchema).min(1).max(10000),
});

const norm = (r: IssuerRef): IssuerRef => ({
  chainId: r.chainId,
  registry: r.registry.toLowerCase() as IssuerRef["registry"],
  issuerId: r.issuerId,
});

const order = (a: IssuerRef, b: IssuerRef) =>
  a.chainId - b.chainId || a.registry.localeCompare(b.registry) || a.issuerId - b.issuerId;

/** The document, with labs in a fixed order and none twice, so one list has one hash. */
export function licensedLabs(
  regulator: IssuerRef,
  seq: number,
  labs: readonly IssuerRef[],
): LicensedLabs {
  const sorted = labs.map(norm).sort(order);
  const unique = sorted.filter((p, i) => i === 0 || order(sorted[i - 1] as IssuerRef, p) !== 0);
  return { type: "licensed-labs", v: 1, regulator: norm(regulator), seq, labs: unique };
}

/** The hash the regulator records, with kind `Statement`, to vouch for the list. */
export const licensedLabsHash = (doc: LicensedLabs): Hash => recordHash(doc);
