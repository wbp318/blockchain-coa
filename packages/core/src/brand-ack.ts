// A brand's acknowledgment of a COA (spec 14.2): a producer that is an issuer of its own says, on
// the chain, that this COA is for its lot and its product. The brand records a `Statement` whose
// hash is that of this document, under its own issuer, and serves the document; a verifier that
// knows the brand believes it only if its hash is an active Statement of the brand's, so nobody
// else can acknowledge for it, and the brand cannot quietly change what it said (a changed
// acknowledgment replaces the old, which is revoked and stays visible).
//
// It narrows threat T4 (a genuine COA attached to the wrong product): the person holding a product
// can see that the brand itself says the COA is for this lot. It is the brand's word, not proof
// the product in the hand is the product the brand meant.
import { z } from "zod";
import { recordHash } from "./hash.ts";
import { type Hash, HashSchema } from "./scalars.ts";
import { type IssuerRef, IssuerRefSchema } from "./schemas.ts";

export interface BrandAck {
  type: "brand-ack";
  v: 1;
  /** The brand that makes and records this acknowledgment. */
  brand: IssuerRef;
  /**
   * Which acknowledgment of this COA this is, counting from 1. A brand that says the same thing
   * again after taking it back makes a new document with a new hash, since a revoked record cannot
   * be recorded again.
   */
  seq: number;
  /** The COA acknowledged: the lab that issued it, and its record hash. */
  coa: { issuer: IssuerRef; recordHash: Hash };
  /** The brand's own lot number. */
  lot: string;
  /** The product, as its label names it. */
  product: string;
}

const Text = z
  .string()
  .min(1)
  .max(128)
  .refine((s) => s.normalize("NFC") === s, "not in NFC");

export const BrandAckSchema = z.strictObject({
  type: z.literal("brand-ack"),
  v: z.literal(1),
  brand: IssuerRefSchema,
  seq: z.number().int().min(1).max(1_000_000),
  coa: z.strictObject({ issuer: IssuerRefSchema, recordHash: HashSchema }),
  lot: Text,
  product: Text,
});

const norm = (r: IssuerRef): IssuerRef => ({
  chainId: r.chainId,
  registry: r.registry.toLowerCase() as IssuerRef["registry"],
  issuerId: r.issuerId,
});

/** The document, text in NFC, so one acknowledgment has one hash. */
export function brandAck(
  brand: IssuerRef,
  seq: number,
  coa: { issuer: IssuerRef; recordHash: Hash },
  lot: string,
  product: string,
): BrandAck {
  return {
    type: "brand-ack",
    v: 1,
    brand: norm(brand),
    seq,
    coa: { issuer: norm(coa.issuer), recordHash: coa.recordHash.toLowerCase() },
    lot: lot.normalize("NFC").trim(),
    product: product.normalize("NFC").trim(),
  };
}

/** The hash the brand records, with kind `Statement`, to vouch for it. */
export const brandAckHash = (doc: BrandAck): Hash => recordHash(doc);
