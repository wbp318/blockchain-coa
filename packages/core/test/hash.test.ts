import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  bytesToHash,
  hashToBytes,
  ProtocolError,
  recordHash,
  sha256,
  sha256Hex,
} from "../src/index.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("sha256", () => {
  test("FIPS 180-2 vectors", () => {
    expect(sha256Hex(new Uint8Array())).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex(utf8("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256(utf8("abc"))).toHaveLength(32);
  });
});

describe("recordHash", () => {
  // Expected values computed independently with Python's hashlib over the canonical text.
  test("is SHA-256 of the UTF-8 canonical form", () => {
    expect(recordHash({ a: 1 })).toBe(
      "015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862",
    );
    expect(recordHash({ b: [1, 2], a: String.fromCodePoint(0xe9) })).toBe(
      "9cfb1f938a87f2b8f3b8cc429c7a09116d54f048322742d4c23d4767b85f85da",
    );
  });

  test("ignores member order", () => {
    expect(recordHash({ x: 1, y: { b: 2, a: 3 } })).toBe(recordHash({ y: { a: 3, b: 2 }, x: 1 }));
  });

  test("refuses values outside the profile", () => {
    expect(() => recordHash({ a: null })).toThrow(ProtocolError);
    expect(() => recordHash({ a: 1.5 })).toThrow(ProtocolError);
  });

  test("property: changing any string member changes the hash", () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/), fc.string({ maxLength: 8 }), {
          minKeys: 1,
          maxKeys: 6,
        }),
        fc.nat(),
        (rec, pick) => {
          const keys = Object.keys(rec);
          const k = keys[pick % keys.length] as string;
          const changed = { ...rec, [k]: `${rec[k]}x` };
          expect(recordHash(changed)).not.toBe(recordHash(rec));
        },
      ),
    );
  });
});

describe("hash bytes", () => {
  test("round-trip", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (b) => {
        const h = bytesToHash(b);
        expect(h).toMatch(/^[0-9a-f]{64}$/);
        expect(hashToBytes(h)).toEqual(b);
      }),
    );
  });

  test("rejects wrong length and bad text", () => {
    expect(() => bytesToHash(new Uint8Array(31))).toThrow(ProtocolError);
    expect(() => hashToBytes("A".repeat(64))).toThrow(ProtocolError);
    expect(() => hashToBytes("ab")).toThrow(ProtocolError);
  });
});
