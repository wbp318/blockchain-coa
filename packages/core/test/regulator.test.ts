import { describe, expect, test } from "vitest";
import { LicensedLabsSchema, licensedLabs, licensedLabsHash } from "../src/index.ts";
import { issuer } from "./fixtures.ts";

const lab = (issuerId: number, registry = issuer.registry) => ({ ...issuer, registry, issuerId });

describe("a regulator's list of licensed labs (14.1)", () => {
  test("one list has one hash, whatever order or case it was given in", () => {
    const a = licensedLabs(lab(9), 1, [lab(3), lab(1), lab(2)]);
    const b = licensedLabs(lab(9), 1, [lab(2), lab(3), lab(1), lab(1)]);
    expect(a.labs.map((l) => l.issuerId)).toEqual([1, 2, 3]);
    expect(licensedLabsHash(a)).toBe(licensedLabsHash(b));
    const upper = licensedLabs(lab(9), 1, [lab(1, issuer.registry.toUpperCase() as never)]);
    expect(upper.labs[0]?.registry).toBe(issuer.registry.toLowerCase());
  });

  test("a different list has a different hash, and so has the same labs again as a later list", () => {
    const hash = (seq: number, ...ids: number[]) =>
      licensedLabsHash(
        licensedLabs(
          lab(9),
          seq,
          ids.map((i) => lab(i)),
        ),
      );
    expect(hash(1, 1)).not.toBe(hash(1, 1, 2));
    expect(hash(1, 1)).not.toBe(hash(3, 1));
  });

  test("the schema takes what the builder makes and nothing extra", () => {
    const doc = licensedLabs(lab(9), 1, [lab(1)]);
    expect(LicensedLabsSchema.safeParse(doc).success).toBe(true);
    expect(LicensedLabsSchema.safeParse({ ...doc, extra: 1 }).success).toBe(false);
    expect(LicensedLabsSchema.safeParse({ ...doc, labs: [] }).success).toBe(false);
  });
});
