import { describe, expect, test } from "vitest";
import { BrandAckSchema, brandAck, brandAckHash } from "../src/index.ts";
import { issuer } from "./fixtures.ts";

const brand = { ...issuer, issuerId: 7 };
const coa = { issuer, recordHash: "ab".repeat(32) };

describe("a brand's acknowledgment (14.2)", () => {
  test("text is NFC and trimmed, so one acknowledgment has one hash", () => {
    const composed = brandAck(brand, 1, coa, "LOT-É", "Café Gummies");
    const decomposed = brandAck(brand, 1, coa, " LOT-É ", "Café Gummies ");
    expect(brandAckHash(decomposed)).toBe(brandAckHash(composed));
    expect(BrandAckSchema.safeParse(composed).success).toBe(true);
  });

  test("saying it again after taking it back is a new document, by its serial", () => {
    const a = brandAck(brand, 1, coa, "LOT-42", "Gummies");
    const b = brandAck(brand, 2, coa, "LOT-42", "Gummies");
    expect(brandAckHash(a)).not.toBe(brandAckHash(b));
  });

  test("the schema takes what the builder makes and nothing extra, and not empty text", () => {
    const a = brandAck(brand, 1, coa, "LOT-42", "Gummies");
    expect(BrandAckSchema.safeParse({ ...a, extra: 1 }).success).toBe(false);
    expect(BrandAckSchema.safeParse({ ...a, lot: "" }).success).toBe(false);
    expect(BrandAckSchema.safeParse({ ...a, seq: 0 }).success).toBe(false);
    expect(BrandAckSchema.safeParse({ ...a, lot: "é" }).success).toBe(false); // not NFC
    expect(BrandAckSchema.safeParse({ ...a, coa: { ...a.coa, recordHash: "short" } }).success).toBe(
      false,
    );
  });
});
