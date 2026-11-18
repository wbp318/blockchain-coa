import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  bytesToId26,
  generateId26,
  Id26Schema,
  id26ToBytes,
  isId26,
  normalizeId26,
  ProtocolError,
  parseId26,
} from "../src/index.ts";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

describe("Id26", () => {
  test("generated ids are canonical: 26 chars, Crockford alphabet, leading 0-7", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generateId26();
      expect(id).toHaveLength(26);
      expect([...id].every((c) => ALPHABET.includes(c))).toBe(true);
      expect("01234567").toContain(id[0]);
      expect(isId26(id)).toBe(true);
      seen.add(id);
    }
    expect(seen.size).toBe(1000);
  });

  // T16: verification ids carry 128 random bits.
  test("encodes 128 bits big-endian", () => {
    expect(bytesToId26(new Uint8Array(16))).toBe("0".repeat(26));
    expect(bytesToId26(new Uint8Array(16).fill(0xff))).toBe(`7${"Z".repeat(25)}`);
    const one = new Uint8Array(16);
    one[15] = 1;
    expect(bytesToId26(one)).toBe(`${"0".repeat(25)}1`);
    const top = new Uint8Array(16);
    top[0] = 0x80;
    expect(bytesToId26(top)).toBe(`4${"0".repeat(25)}`);
  });

  test("bytes round-trip", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (b) => {
        const id = bytesToId26(b);
        expect(isId26(id)).toBe(true);
        expect(id26ToBytes(id)).toEqual(b);
      }),
    );
  });

  test("bytesToId26 requires exactly 16 bytes", () => {
    expect(() => bytesToId26(new Uint8Array(15))).toThrow(ProtocolError);
    expect(() => bytesToId26(new Uint8Array(17))).toThrow(ProtocolError);
  });

  test("normalize accepts lowercase and maps I, L to 1 and O to 0", () => {
    const id = "3N8KQ2T7VWXYZ0123456789ABC";
    expect(normalizeId26(id.toLowerCase())).toBe(id);
    expect(normalizeId26("3N8KQ2T7VWXYZO123456789ABC")).toBe(id);
    expect(normalizeId26("3N8KQ2T7VWXYZ0I23456789ABC")).toBe(id);
    expect(normalizeId26("3n8kq2t7vwxyzol23456789abc")).toBe(id);
  });

  test("isId26 accepts only the canonical form", () => {
    expect(isId26("3N8KQ2T7VWXYZ0123456789ABC")).toBe(true);
    expect(isId26("3n8kq2t7vwxyz0123456789abc")).toBe(false);
    expect(isId26("3N8KQ2T7VWXYZO123456789ABC")).toBe(false);
    expect(Id26Schema.safeParse("3n8kq2t7vwxyz0123456789abc").success).toBe(false);
  });

  test.each([
    ["too short", "3N8KQ2T7VWXYZ0123456789AB"],
    ["too long", "3N8KQ2T7VWXYZ0123456789ABCD"],
    ["leading 8 (over 128 bits)", "8N8KQ2T7VWXYZ0123456789ABC"],
    ["U is not Crockford", "3N8KQ2T7VWXYZ0123456789ABU"],
    ["hyphen", "3N8KQ2T7-WXYZ0123456789ABC"],
    ["space", " 3N8KQ2T7VWXYZ0123456789AB"],
    ["empty", ""],
    ["dotless i (uppercases to I)", "3N8KQ2T7VWXYZ0\u013123456789ABC"],
    ["long s (uppercases to S)", "3N8KQ2T7VWXYZ0123456789AB\u017f"],
  ])("normalize rejects %s", (_, v) => {
    expect(normalizeId26(v)).toBeUndefined();
    expect(() => parseId26(v)).toThrow(ProtocolError);
  });

  test("normalize is idempotent and canonical ids are fixed points", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (b) => {
        const id = bytesToId26(b);
        expect(normalizeId26(id)).toBe(id);
        expect(normalizeId26(id.toLowerCase())).toBe(id);
      }),
    );
  });
});
