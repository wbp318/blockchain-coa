import { describe, expect, test } from "vitest";
import {
  buildBaleLink,
  buildLink,
  buildQrContent,
  isQrAlphanumeric,
  KIND,
  kindName,
  ProtocolError,
  PURPOSE_CODES,
  parseLink,
  purposeCode,
  purposeFromCode,
  REVOCATION_REASONS,
  revocationReason,
} from "../src/index.ts";

const ID = "3N8KQ2T7VWXYZ0123456789ABC";
const BASE = "https://verify.examplelab.com";

describe("verification link (6.8)", () => {
  test("build", () => {
    expect(buildLink(BASE, ID)).toBe(`${BASE}/v/${ID}`);
    expect(buildLink("https://examplelab.com/verify", ID)).toBe(
      `https://examplelab.com/verify/v/${ID}`,
    );
  });

  test("QR content is the same link in uppercase, all in QR alphanumeric mode", () => {
    const qr = buildQrContent(BASE, ID);
    expect(qr).toBe(`HTTPS://VERIFY.EXAMPLELAB.COM/V/${ID}`);
    expect(isQrAlphanumeric(qr)).toBe(true);
    expect(buildQrContent("http://localhost:5173", ID)).toBe(`HTTP://LOCALHOST:5173/V/${ID}`);
  });

  test("QR content refuses a base URL outside the alphanumeric set", () => {
    expect(() => buildQrContent("https://examplelab.com/verify_here", ID)).toThrow(ProtocolError);
  });

  test("builders refuse a bad id or base URL", () => {
    expect(() => buildLink(BASE, "not-an-id")).toThrow(ProtocolError);
    expect(() => buildLink(`${BASE}/`, ID)).toThrow(ProtocolError);
  });

  test("parse the link and its QR form to the same result", () => {
    const expected = { baseUrl: BASE, id: ID };
    expect(parseLink(`${BASE}/v/${ID}`)).toEqual(expected);
    expect(parseLink(`HTTPS://VERIFY.EXAMPLELAB.COM/V/${ID}`)).toEqual(expected);
  });

  test("parse normalizes the id: lowercase, and O, I, L", () => {
    const messy = ID.toLowerCase().replace("0", "o").replace("1", "l");
    expect(parseLink(`${BASE}/v/${messy}`).id).toBe(ID);
  });

  test("parse keeps a base path and ignores a query or fragment", () => {
    expect(parseLink(`https://examplelab.com/verify/v/${ID}?utm_source=label#top`)).toEqual({
      baseUrl: "https://examplelab.com/verify",
      id: ID,
    });
  });

  test.each([
    `ftp://verify.examplelab.com/v/${ID}`,
    `https://verify.examplelab.com/x/${ID}`,
    `https://verify.examplelab.com/v/${ID}/extra`,
    "https://verify.examplelab.com/v/NOTANID",
    `verify.examplelab.com/v/${ID}`,
    `https://user@verify.examplelab.com/v/${ID}`,
  ])("parse rejects %s", (url) => {
    expect(() => parseLink(url)).toThrow(ProtocolError);
  });
});

describe("a bale tag's link (6.4, 6.8)", () => {
  const LEAF = "ab".repeat(32);
  test("<base>/bale/<coaId>/<leaf>, used as it is", () => {
    expect(buildBaleLink(BASE, ID, LEAF)).toBe(`${BASE}/bale/${ID}/${LEAF}`);
    expect(buildBaleLink(`${BASE}/v1`, ID, LEAF)).toBe(`${BASE}/v1/bale/${ID}/${LEAF}`);
  });
  test("refuses a bad base, a bad id, or a leaf that is not a lowercase fingerprint", () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as ProtocolError).code;
      }
      return undefined;
    };
    expect(code(() => buildBaleLink("http://example.com", ID, LEAF))).toBe("link.base");
    expect(code(() => buildBaleLink(BASE, "nope", LEAF))).toBe("link.id");
    expect(code(() => buildBaleLink(BASE, ID, LEAF.toUpperCase()))).toBe("link.leaf");
    expect(code(() => buildBaleLink(BASE, ID, "ab"))).toBe("link.leaf");
  });
});

describe("code tables (7.2)", () => {
  test("purpose codes both ways", () => {
    expect(PURPOSE_CODES).toEqual({
      compliance: 1,
      rnd: 2,
      retest: 3,
      qa: 4,
      regulatory: 5,
      other: 255,
    });
    for (const [p, c] of Object.entries(PURPOSE_CODES)) {
      expect(purposeCode(p as keyof typeof PURPOSE_CODES)).toBe(c);
      expect(purposeFromCode(c)).toBe(p);
    }
    expect(purposeFromCode(0)).toBeUndefined();
    expect(purposeFromCode(6)).toBeUndefined();
  });

  test("revocation reasons", () => {
    expect(Object.keys(REVOCATION_REASONS).map(Number)).toEqual([1, 2, 3, 4, 5, 255]);
    expect(revocationReason(5)).toBe("key-compromise-cleanup");
    expect(() => revocationReason(0)).toThrow(ProtocolError);
  });

  test("kind names", () => {
    expect(kindName(KIND.Coa)).toBe("Coa");
    expect(kindName(KIND.EvidenceRoot)).toBe("EvidenceRoot");
    expect(kindName(9)).toBeUndefined();
  });
});
