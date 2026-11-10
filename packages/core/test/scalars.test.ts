import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  AddressSchema,
  DateSchema,
  DecimalSchema,
  generateNonce,
  HashSchema,
  isAddress,
  isDate,
  isDecimal,
  isHash,
  isJurisdiction,
  isNonce,
  isTimestamp,
  JurisdictionSchema,
  NonceSchema,
  ProtocolError,
  parseTimestamp,
  TimestampSchema,
  timestampFromSeconds,
  timestampToSeconds,
} from "../src/index.ts";

describe("Hash", () => {
  test("accepts 64 lowercase hex characters", () => {
    expect(isHash("a".repeat(64))).toBe(true);
    expect(isHash("0123456789abcdef".repeat(4))).toBe(true);
  });
  test.each([
    ["uppercase", "A".repeat(64)],
    ["prefixed", `0x${"a".repeat(64)}`],
    ["short", "a".repeat(63)],
    ["long", "a".repeat(65)],
    ["non-hex", `${"a".repeat(63)}g`],
    ["empty", ""],
  ])("rejects %s", (_, v) => {
    expect(isHash(v)).toBe(false);
    expect(HashSchema.safeParse(v).success).toBe(false);
  });
});

describe("Address", () => {
  test("accepts lowercase 0x-prefixed 20 bytes", () => {
    expect(isAddress(`0x${"ab".repeat(20)}`)).toBe(true);
  });
  test.each([
    ["checksum casing", "0x52908400098527886E0F7030069857D2E4169EE7"],
    ["no prefix", "ab".repeat(20)],
    ["short", `0x${"ab".repeat(19)}`],
    ["uppercase X", `0X${"ab".repeat(20)}`],
  ])("rejects %s", (_, v) => {
    expect(isAddress(v)).toBe(false);
    expect(AddressSchema.safeParse(v).success).toBe(false);
  });
});

describe("Decimal", () => {
  test.each(["0", "21.50", "21.5", "-3", "-0.001", "1000000", "0.0"])("accepts %s", (v) => {
    expect(isDecimal(v)).toBe(true);
  });
  test.each(["", "01", "1.", ".5", "+1", "1e3", "1,5", " 1", "1 ", "NaN", "--1", "1.2.3"])(
    "rejects %j",
    (v) => {
      expect(isDecimal(v)).toBe(false);
      expect(DecimalSchema.safeParse(v).success).toBe(false);
    },
  );
  test("keeps significant figures: 21.50 and 21.5 are different strings and both valid", () => {
    expect(DecimalSchema.parse("21.50")).toBe("21.50");
    expect(DecimalSchema.parse("21.5")).toBe("21.5");
  });
});

describe("Timestamp", () => {
  test.each([
    "2026-11-09T00:00:00Z",
    "2024-02-29T23:59:59Z",
    "2000-02-29T12:00:00Z",
    "1970-01-01T00:00:00Z",
  ])("accepts %s", (v) => {
    expect(isTimestamp(v)).toBe(true);
    expect(TimestampSchema.parse(v)).toBe(v);
  });
  test.each([
    ["fractional seconds", "2026-11-09T00:00:00.000Z"],
    ["offset", "2026-11-09T00:00:00+00:00"],
    ["no zone", "2026-11-09T00:00:00"],
    ["lowercase z", "2026-11-09T00:00:00z"],
    ["space separator", "2026-11-09 00:00:00Z"],
    ["month 13", "2026-13-01T00:00:00Z"],
    ["day 0", "2026-11-00T00:00:00Z"],
    ["Feb 29 non-leap", "2025-02-29T00:00:00Z"],
    ["Feb 29 1900", "1900-02-29T00:00:00Z"],
    ["Apr 31", "2026-04-31T00:00:00Z"],
    ["hour 24", "2026-11-09T24:00:00Z"],
    ["minute 60", "2026-11-09T00:60:00Z"],
    ["leap second", "2016-12-31T23:59:60Z"],
  ])("rejects %s", (_, v) => {
    expect(isTimestamp(v)).toBe(false);
    expect(TimestampSchema.safeParse(v).success).toBe(false);
  });
  test("converts to and from Unix seconds", () => {
    expect(timestampToSeconds("1970-01-01T00:00:00Z")).toBe(0);
    expect(timestampToSeconds("2026-11-09T12:34:56Z")).toBe(1794227696);
    expect(timestampFromSeconds(1794227696)).toBe("2026-11-09T12:34:56Z");
  });
  test("seconds round-trip for any time in 1970..9999", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 253402300799 }), (s) => {
        const ts = timestampFromSeconds(s);
        expect(isTimestamp(ts)).toBe(true);
        expect(timestampToSeconds(ts)).toBe(s);
      }),
    );
  });
  test("parseTimestamp throws a ProtocolError on bad input", () => {
    expect(() => parseTimestamp("nope")).toThrow(ProtocolError);
  });
  test("timestampFromSeconds rejects non-integers and out-of-range", () => {
    expect(() => timestampFromSeconds(1.5)).toThrow(ProtocolError);
    expect(() => timestampFromSeconds(-1)).toThrow(ProtocolError);
    expect(() => timestampFromSeconds(253402300800)).toThrow(ProtocolError);
  });
});

describe("Date", () => {
  test.each(["2026-11-09", "2024-02-29"])("accepts %s", (v) => {
    expect(isDate(v)).toBe(true);
    expect(DateSchema.parse(v)).toBe(v);
  });
  test.each(["2026-11-9", "2025-02-29", "2026-11-09T00:00:00Z", "20261109", "2026-00-10"])(
    "rejects %s",
    (v) => {
      expect(isDate(v)).toBe(false);
    },
  );
});

describe("Nonce", () => {
  test("generated nonces are 32 lowercase hex and distinct", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const n = generateNonce();
      expect(isNonce(n)).toBe(true);
      expect(NonceSchema.parse(n)).toBe(n);
      seen.add(n);
    }
    expect(seen.size).toBe(1000);
  });
  test.each(["a".repeat(31), "A".repeat(32), "a".repeat(33), `0x${"a".repeat(30)}`])(
    "rejects %s",
    (v) => {
      expect(isNonce(v)).toBe(false);
    },
  );
});

describe("Jurisdiction", () => {
  test.each(["US", "US-TX", "US-CA", "CA-ON", "GB-ENG", "FR-75"])("accepts %s", (v) => {
    expect(isJurisdiction(v)).toBe(true);
    expect(JurisdictionSchema.parse(v)).toBe(v);
  });
  test.each(["us-tx", "USA", "US-", "US-TEXA", "U", "US_TX", ""])("rejects %s", (v) => {
    expect(isJurisdiction(v)).toBe(false);
  });
});
