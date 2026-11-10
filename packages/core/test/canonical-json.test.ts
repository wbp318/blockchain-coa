import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  assertProfile,
  canonicalBytes,
  canonicalize,
  isInProfile,
  type JsonValue,
  ProtocolError,
  parseJson,
  parseJsonBytes,
  utf8Encode,
} from "../src/index.ts";

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ProtocolError) return e.code;
    throw e;
  }
  return undefined;
};

/** Arbitrary values inside the 6.1 profile. */
const nfcString = fc.string({ unit: "grapheme", maxLength: 12 }).map((s) => s.normalize("NFC"));
const memberName = fc.stringMatching(/^[a-z][A-Za-z0-9]{0,8}$/);
const profileValue: fc.Arbitrary<JsonValue> = fc.letrec<{ value: JsonValue }>((tie) => ({
  value: fc.oneof(
    { depthSize: "small" },
    fc.boolean(),
    fc.maxSafeInteger(),
    nfcString,
    fc.array(tie("value"), { maxLength: 4 }),
    fc.dictionary(memberName, tie("value"), { maxKeys: 4 }),
  ),
})).value;

describe("profile", () => {
  test.each<[string, unknown]>([
    ["true", true],
    ["integer", 42],
    ["negative integer", -7],
    ["max safe", Number.MAX_SAFE_INTEGER],
    ["min safe", Number.MIN_SAFE_INTEGER],
    ["string", "abc"],
    ["array", [1, "a", false]],
    ["object", { a: 1, bC2: { dE: [] } }],
    ["empty object", {}],
  ])("accepts %s", (_, v) => {
    expect(isInProfile(v)).toBe(true);
  });

  test.each<[string, unknown, string]>([
    ["null", null, "json.null"],
    ["float", 1.5, "json.number"],
    ["NaN", Number.NaN, "json.number"],
    ["Infinity", Number.POSITIVE_INFINITY, "json.number"],
    ["above safe range", 2 ** 53, "json.number"],
    ["below safe range", -(2 ** 53), "json.number"],
    ["bigint", 1n, "json.type"],
    ["undefined member", { a: undefined }, "json.type"],
    ["function", () => 1, "json.type"],
    ["Date", new Date(0), "json.type"],
    ["Map", new Map(), "json.type"],
    ["class instance", new (class X {})(), "json.type"],
    ["sparse array", Object.assign(new Array(3), { 0: 1, 2: 3 }), "json.type"],
    ["name with uppercase start", { Abc: 1 }, "json.name"],
    ["name with digit start", { "1a": 1 }, "json.name"],
    ["name with underscore", { a_b: 1 }, "json.name"],
    ["name with hyphen", { "a-b": 1 }, "json.name"],
    ["empty name", { "": 1 }, "json.name"],
    ["non-NFC string (decomposed e-acute)", "e\u0301", "json.nfc"],
    ["lone high surrogate", "a\ud800", "json.surrogate"],
    ["lone low surrogate", "\udc00b", "json.surrogate"],
    ["nested null", { a: [1, { b: null }] }, "json.null"],
  ])("rejects %s", (_, v, code) => {
    expect(isInProfile(v)).toBe(false);
    expect(codeOf(() => assertProfile(v))).toBe(code);
  });

  test("error message names the path", () => {
    expect(() => assertProfile({ a: [1, { b: null }] })).toThrow(/\$\.a\[1\]\.b/);
  });

  test("accepts a paired surrogate (emoji) and precomposed NFC text", () => {
    expect(isInProfile("\u{1F33F} caf\u00e9")).toBe(true);
  });
});

describe("canonicalize (RFC 8785 under the 6.1 profile)", () => {
  test("sorts members and removes whitespace", () => {
    expect(canonicalize({ b: 1, a: { d: true, c: [3, 2, 1] } })).toBe(
      '{"a":{"c":[3,2,1],"d":true},"b":1}',
    );
  });

  test("sorts by UTF-16 code units, so uppercase sorts before lowercase", () => {
    expect(canonicalize({ ab: 1, aB: 2, a: 3, a0: 4 })).toBe('{"a":3,"a0":4,"aB":2,"ab":1}');
  });

  test("RFC 8785 section 3.2.3 string example", () => {
    // The RFC's input string: "\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/"
    const input = "\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"/";
    const BS = "\\";
    const expected = `"\u20ac$${BS}u000f${BS}nA'B${BS}"${BS}${BS}${BS}${BS}${BS}"/"`;
    expect(canonicalize(input)).toBe(expected);
  });

  test("escapes per RFC 8785 3.2.2.2", () => {
    expect(canonicalize("\b\f\n\r\t")).toBe('"\\b\\f\\n\\r\\t"');
    expect(canonicalize("\u0000\u001f")).toBe('"\\u0000\\u001f"');
    expect(canonicalize("\u007f\u2028/<")).toBe('"\u007f\u2028/<"');
  });

  test("integers", () => {
    expect(canonicalize(-0)).toBe("0");
    expect(canonicalize([0, -1, 9007199254740991, -9007199254740991])).toBe(
      "[0,-1,9007199254740991,-9007199254740991]",
    );
  });

  test("UTF-8 bytes", () => {
    expect(canonicalBytes({ a: "\u00e9" })).toEqual(
      new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3, 0xa9, 0x22, 0x7d]),
    );
  });

  test("refuses values outside the profile", () => {
    expect(codeOf(() => canonicalize({ a: null }))).toBe("json.null");
    expect(codeOf(() => canonicalize(0.5))).toBe("json.number");
  });

  test("property: idempotent, and agrees with JSON.parse", () => {
    fc.assert(
      fc.property(profileValue, (v) => {
        const c = canonicalize(v);
        expect(canonicalize(parseJson(c))).toBe(c);
        expect(canonicalize(JSON.parse(c))).toBe(c);
        expect(parseJson(c)).toEqual(JSON.parse(c));
      }),
    );
  });

  test("property: member order and whitespace in the text do not matter", () => {
    fc.assert(
      fc.property(profileValue, (v) => {
        const pretty = JSON.stringify(v, null, 2);
        expect(canonicalize(parseJson(pretty))).toBe(canonicalize(v));
      }),
    );
  });
});

describe("parseJson (strict text parser)", () => {
  test("parses ordinary JSON", () => {
    expect(parseJson(' { "a" : [ 1 , -2 , "x\\u00e9\\n" ] , "b" : true } ')).toEqual({
      a: [1, -2, "x\u00e9\n"],
      b: true,
    });
  });

  test.each<[string, string, string]>([
    ["fraction", '{"a":1.0}', "json.number"],
    ["exponent", '{"a":1e2}', "json.number"],
    ["capital exponent", '{"a":1E2}', "json.number"],
    ["leading zero", '{"a":01}', "json.syntax"],
    ["plus sign", '{"a":+1}', "json.syntax"],
    ["out of range integer", '{"a":9007199254740992}', "json.number"],
    ["huge integer", `{"a":${"9".repeat(400)}}`, "json.number"],
    ["duplicate member", '{"a":1,"a":2}', "json.duplicate"],
    ["duplicate nested member", '{"a":{"b":1,"b":1}}', "json.duplicate"],
    ["null", '{"a":null}', "json.null"],
    ["trailing comma", '{"a":1,}', "json.syntax"],
    ["single quotes", "{'a':1}", "json.syntax"],
    ["unescaped control char", '"a\nb"', "json.syntax"],
    ["bad escape", '"\\x41"', "json.syntax"],
    ["lone surrogate escape", '"\\ud800"', "json.surrogate"],
    ["trailing garbage", '{"a":1} x', "json.syntax"],
    ["two values", "1 2", "json.syntax"],
    ["empty", "", "json.syntax"],
    ["byte order mark", '\ufeff{"a":1}', "json.syntax"],
    ["comment", '{"a":1 /* c */}', "json.syntax"],
    ["non-NFC string", '"e\\u0301"', "json.nfc"],
    ["bad member name", '{"A":1}', "json.name"],
  ])("rejects %s", (_, text, code) => {
    expect(codeOf(() => parseJson(text))).toBe(code);
  });

  test("accepts -0 as the integer 0", () => {
    expect(canonicalize(parseJson("-0"))).toBe("0");
  });

  test("parseJsonBytes rejects invalid UTF-8", () => {
    expect(codeOf(() => parseJsonBytes(new Uint8Array([0x22, 0xff, 0x22])))).toBe("json.utf8");
    expect(parseJsonBytes(utf8Encode('{"a":"\u00e9"}'))).toEqual({ a: "\u00e9" });
  });

  test("accepts surrogate pairs written as escapes", () => {
    expect(parseJson('"\\ud83c\\udf3f"')).toBe("\u{1F33F}");
  });

  test("rejects nesting deeper than the limit", () => {
    expect(codeOf(() => parseJson(`${"[".repeat(200)}${"]".repeat(200)}`))).toBe("json.depth");
    expect(codeOf(() => parseJson(`${"[".repeat(65)}${"]".repeat(65)}`))).toBe("json.depth");
    expect(parseJson(`${"[".repeat(64)}${"]".repeat(64)}`)).toBeDefined();
  });

  test("assertProfile applies the same depth limit, which also stops cycles", () => {
    const cyclic: { a?: unknown } = {};
    cyclic.a = cyclic;
    expect(codeOf(() => assertProfile(cyclic))).toBe("json.depth");
  });
});
