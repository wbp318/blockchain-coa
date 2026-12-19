import { describe, expect, test } from "vitest";
import {
  CoaBundleSchema,
  CoaRecordSchema,
  compareCodePoints,
  EvidenceLeafSchema,
  EvidenceProofSchema,
  IntakeBundleSchema,
  IntakeRecordSchema,
  IssuerMetadataSchema,
  ProtocolError,
  parseDocument,
  RevocationNoticeSchema,
  SealDocumentSchema,
  SealProofSchema,
  validateDocument,
} from "../src/index.ts";
import {
  clone,
  coaBundle,
  coaRecord,
  evidenceLeaf,
  evidenceProof,
  h,
  intakeRecord,
  issuer,
  issuerMetadata,
  minimalCoaRecord,
  revocationNotice,
  sealDocument,
  sealProof,
} from "./fixtures.ts";

type Obj = Record<string, unknown>;

/** Set (or with `undefined`, delete) the member at a dotted path; numeric segments index arrays. */
function at<T>(doc: T, path: string, value: unknown): T {
  const out = clone(doc) as Obj;
  const parts = path.split(".");
  let cur: Obj = out;
  for (const p of parts.slice(0, -1)) cur = cur[p] as Obj;
  const last = parts.at(-1) as string;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  return out as T;
}

const ok = (schema: Parameters<typeof validateDocument>[0], v: unknown) => {
  const r = validateDocument(schema, v);
  if (!r.ok) throw new Error(r.issues.join("\n"));
  return true;
};
const bad = (schema: Parameters<typeof validateDocument>[0], v: unknown) =>
  validateDocument(schema, v).ok === false;

describe("COA record (6.2.1)", () => {
  test("a full record is valid", () => expect(ok(CoaRecordSchema, coaRecord())).toBe(true));
  test("a record with only required members is valid", () =>
    expect(ok(CoaRecordSchema, minimalCoaRecord())).toBe(true));

  test.each([
    "type",
    "v",
    "nonce",
    "issuer",
    "issuer.chainId",
    "issuer.registry",
    "issuer.issuerId",
    "coaId",
    "report",
    "report.number",
    "report.revision",
    "report.issuedAt",
    "report.purpose",
    "report.result",
    "report.approvedBy",
    "lab",
    "lab.name",
    "lab.licenses",
    "sample.labSampleId",
    "sample.name",
    "sample.matrix",
    "file",
    "file.name",
    "file.mediaType",
    "file.size",
    "file.sha256",
    "results",
    "results.panels",
  ])("missing %s is invalid", (path) => {
    expect(bad(CoaRecordSchema, at(coaRecord(), path, undefined))).toBe(true);
  });

  test.each<[string, [string, unknown]]>([
    ["unknown top-level member", ["extra", 1]],
    ["unknown member in report", ["report.extra", 1]],
    ["unknown member in tracking", ["sample.tracking.extra", 1]],
    ["unknown member in an analyte", ["results.panels.0.analytes.0.extra", 1]],
    ["ext below the top level", ["report.ext", {}]],
    ["type other than coa", ["type", "intake"]],
    ["version 2", ["v", 2]],
    ["lowercase coaId", ["coaId", "3n8kq2t7vwxyz0123456789abc"]],
    ["empty report number", ["report.number", ""]],
    ["negative revision", ["report.revision", -1]],
    ["unknown purpose", ["report.purpose", "audit"]],
    ["unknown result", ["report.result", "inconclusive"]],
    ["unknown matrix", ["sample.matrix", "seed"]],
    ["unknown tracking scheme", ["sample.tracking.scheme", "seedtosale"]],
    ["empty tracking id", ["sample.tracking.id", ""]],
    ["empty approvedBy", ["report.approvedBy", []]],
    ["approver without title", ["report.approvedBy", [{ name: "A" }]]],
    ["empty optional array (parties)", ["parties", []]],
    ["empty optional array (photoSha256)", ["sample.photoSha256", []]],
    ["unknown party role", ["parties", [{ role: "broker", name: "X" }]]],
    ["sampler with neither name nor id", ["sample.sampler", {}]],
    ["media type other than PDF", ["file.mediaType", "image/png"]],
    ["zero-byte file", ["file.size", 0]],
    ["uppercase file hash", ["file.sha256", "B".repeat(64)]],
    ["Decimal written as a number", ["sample.sampleSize.value", 10]],
    ["Decimal with exponent", ["sample.sampleSize.value", "1e1"]],
    ["empty panels", ["results.panels", []]],
    ["unknown panel code", ["results.panels.0.code", "potency"]],
    ["unknown panel status", ["results.panels.0.status", "ok"]],
    ["eq analyte without value", ["results.panels.0.analytes.0.value", undefined]],
    ["unknown qualifier", ["results.panels.0.analytes.0.qualifier", "approx"]],
    ["unknown basis", ["results.basis", "wet-weight"]],
    ["unknown evidence kind", ["evidence.0.kind", "video"]],
    ["issuerId 0", ["issuer.issuerId", 0]],
    ["chainId 0", ["issuer.chainId", 0]],
    ["checksummed registry", ["issuer.registry", `0x${"AB".repeat(20)}`]],
    ["bad expiresOn", ["report.expiresOn", "2027-02-30"]],
    ["bad jurisdiction", ["report.jurisdiction", "Texas"]],
    ["language with a space", ["report.language", "en US"]],
    ["language of one letter", ["report.language", "e"]],
    ["language with an underscore", ["report.language", "en_US"]],
    ["language over 35 characters", ["report.language", `en-${"abcdefgh-".repeat(4)}ab`]],
    ["empty language", ["report.language", ""]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(CoaRecordSchema, at(coaRecord(), path, value))).toBe(true);
  });

  test.each(["es", "en-US", "zh-Hans-CN", "es-419", "sr-Latn"])(
    "report.language %s is valid; the member is optional (6.2.1)",
    (tag) => {
      expect(ok(CoaRecordSchema, at(coaRecord(), "report.language", tag))).toBe(true);
    },
  );

  test("ext at the top level may hold anything inside the profile", () => {
    const r = at(coaRecord(), "ext", { anything: [1, "x", { deep: true }] });
    expect(ok(CoaRecordSchema, r)).toBe(true);
    expect(bad(CoaRecordSchema, at(r, "ext.bad_name", 1))).toBe(true);
  });

  test("lt-loq and nd analytes need no value; gt does", () => {
    const base = coaRecord();
    expect(
      ok(CoaRecordSchema, at(base, "results.panels.0.analytes.0", { name: "X", qualifier: "nd" })),
    ).toBe(true);
    expect(
      ok(
        CoaRecordSchema,
        at(base, "results.panels.0.analytes.0", { name: "X", qualifier: "lt-loq" }),
      ),
    ).toBe(true);
    expect(
      bad(CoaRecordSchema, at(base, "results.panels.0.analytes.0", { name: "X", qualifier: "gt" })),
    ).toBe(true);
  });

  describe("supersession (6.2.4)", () => {
    const supersedes = {
      recordHash: h("5"),
      coaId: "0ABCDEFGHJKMNPQRSTVWXYZ012",
      reasonCode: "minor-correction",
      reason: "Corrected client address.",
      authorization: { authority: "Texas DSHS", reference: "email 2026-11-10", date: "2026-11-10" },
    };
    test("revision 1 with supersedes is valid", () => {
      const r = at(at(coaRecord(), "report.revision", 1), "report.supersedes", supersedes);
      expect(ok(CoaRecordSchema, r)).toBe(true);
    });
    test("supersedes on revision 0 is invalid", () => {
      expect(bad(CoaRecordSchema, at(coaRecord(), "report.supersedes", supersedes))).toBe(true);
    });
    test("reason is required and reasonCode is a known code", () => {
      const r = at(coaRecord(), "report.revision", 1);
      expect(
        bad(CoaRecordSchema, at(r, "report.supersedes", { ...supersedes, reason: undefined })),
      ).toBe(true);
      expect(
        bad(CoaRecordSchema, at(r, "report.supersedes", { ...supersedes, reasonCode: "typo" })),
      ).toBe(true);
    });
  });

  test("a value outside the canonical profile is reported, not coerced", () => {
    const r = validateDocument(CoaRecordSchema, at(coaRecord(), "sample.strain", null));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join()).toMatch(/null/);
  });

  test("parseDocument throws a ProtocolError with code schema.invalid", () => {
    try {
      parseDocument(CoaRecordSchema, at(coaRecord(), "v", 2));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ProtocolError);
      expect((e as ProtocolError).code).toBe("schema.invalid");
    }
    expect(parseDocument(CoaRecordSchema, coaRecord()).coaId).toBe("3N8KQ2T7VWXYZ0123456789ABC");
  });
});

describe("cotton vocabulary", () => {
  // The code lists grew for cotton (pre-launch): matrices, a fiber panel, a bale's tracking scheme,
  // the parties of a lot, and a bale's record as evidence. A record using them is valid; a value
  // nobody defined still is not.
  const cotton = () => {
    let r = coaRecord();
    r = at(r, "sample.matrix", "cotton-lint");
    r = at(r, "sample.tracking", { scheme: "pbi", jurisdiction: "US-MS", id: "23012 3456789" });
    r = at(r, "parties", [{ role: "ginner", name: "Example Gin" }]);
    r = at(r, "results.panels", [{ code: "hvi", status: "tested" }]);
    return r;
  };
  test("a cotton COA record is valid", () => expect(ok(CoaRecordSchema, cotton())).toBe(true));
  test("each new value is accepted where its list applies", () => {
    for (const [path, value] of [
      ["sample.matrix", "cottonseed"],
      ["parties.0.role", "warehouse"],
      ["parties.0.role", "merchant"],
      ["parties.0.role", "mill"],
    ] as const)
      expect(ok(CoaRecordSchema, at(cotton(), path, value))).toBe(true);
    expect(ok(EvidenceLeafSchema, at(evidenceLeaf(), "kind", "bale-record"))).toBe(true);
  });
  test("a value outside the lists is refused", () => {
    expect(bad(CoaRecordSchema, at(cotton(), "sample.matrix", "cotton-boll"))).toBe(true);
    expect(bad(CoaRecordSchema, at(cotton(), "results.panels.0.code", "staple"))).toBe(true);
    expect(bad(EvidenceLeafSchema, at(evidenceLeaf(), "kind", "bale"))).toBe(true);
  });
});

describe("intake record (6.2.2)", () => {
  test("valid", () => expect(ok(IntakeRecordSchema, intakeRecord())).toBe(true));
  test.each<[string, [string, unknown]]>([
    ["missing intakeId", ["intakeId", undefined]],
    ["missing receivedAt", ["receivedAt", undefined]],
    ["missing purpose", ["purpose", undefined]],
    ["missing labSampleId", ["sample.labSampleId", undefined]],
    ["unknown member", ["sample.extra", 1]],
    ["unknown condition", ["sample.condition", "damaged"]],
    ["negative containerCount", ["sample.containerCount", -1]],
    ["empty requestedPanels", ["requestedPanels", []]],
    ["unknown requested panel", ["requestedPanels", ["potency"]]],
    ["COA-only member", ["sample.intake", { recordHash: h("a") }]],
    ["type coa", ["type", "coa"]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(IntakeRecordSchema, at(intakeRecord(), path, value))).toBe(true);
  });
});

describe("evidence leaf (6.4)", () => {
  test("valid", () => expect(ok(EvidenceLeafSchema, evidenceLeaf())).toBe(true));

  test.each<[string, [string, unknown]]>([
    ["empty manifest", ["manifest", []]],
    ["unknown kind", ["kind", "video"]],
    ["missing createdAt", ["createdAt", undefined]],
    ["negative size", ["manifest.0.size", -1]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(EvidenceLeafSchema, at(evidenceLeaf(), path, value))).toBe(true);
  });

  const withPaths = (...paths: string[]) =>
    at(
      evidenceLeaf(),
      "manifest",
      paths.map((path) => ({ path, size: 1, sha256: h("1") })),
    );

  test("manifest must be sorted by path and have no duplicates", () => {
    expect(ok(EvidenceLeafSchema, withPaths("a", "b/c", "b/d"))).toBe(true);
    expect(bad(EvidenceLeafSchema, withPaths("b", "a"))).toBe(true);
    expect(bad(EvidenceLeafSchema, withPaths("a", "a"))).toBe(true);
  });

  test("manifest order is by UTF-8 bytes (code points), not UTF-16 code units", () => {
    const fullwidthTilde = String.fromCodePoint(0xff5e); // UTF-16 FF5E
    const herb = String.fromCodePoint(0x1f33f); // UTF-16 D83C DF3F: sorts first in UTF-16
    expect(compareCodePoints(fullwidthTilde, herb)).toBeLessThan(0);
    expect([herb, fullwidthTilde].sort()[0]).toBe(herb); // JavaScript's default disagrees
    expect(ok(EvidenceLeafSchema, withPaths(fullwidthTilde, herb))).toBe(true);
    expect(bad(EvidenceLeafSchema, withPaths(herb, fullwidthTilde))).toBe(true);
  });

  test.each(["/abs", "a/", "a//b", "../a", "a/../b", "./a", "a/.", ".", "a\\b", ""])(
    "manifest path %j is invalid",
    (p) => {
      expect(bad(EvidenceLeafSchema, withPaths(p))).toBe(true);
    },
  );

  describe("audit-log leaf", () => {
    const auditLeaf = (path: string, size: number, extra = false) =>
      at(at(evidenceLeaf(), "kind", "audit-log"), "manifest", [
        { path, size, sha256: h("1") },
        ...(extra ? [{ path: "z", size: 1, sha256: h("2") }] : []),
      ]);
    test("one entry covering first..last with size = count", () => {
      expect(ok(EvidenceLeafSchema, auditLeaf("audit-log/1-100", 100))).toBe(true);
      expect(ok(EvidenceLeafSchema, auditLeaf("audit-log/7-7", 1))).toBe(true);
    });
    test.each<[string, number, boolean]>([
      ["audit-log/1-100", 99, false],
      ["audit-log/100-1", 0, false],
      ["audit-log/01-2", 2, false],
      ["audit/1-2", 2, false],
      ["audit-log/1-2", 2, true],
    ])("%s size %d (extra entry: %s) is invalid", (p, size, extra) => {
      expect(bad(EvidenceLeafSchema, auditLeaf(p, size, extra))).toBe(true);
    });
  });
});

describe("issuer metadata (6.5)", () => {
  test("valid", () => expect(ok(IssuerMetadataSchema, issuerMetadata())).toBe(true));

  test.each([
    "https://verify.examplelab.com",
    "https://examplelab.com/verify",
    "https://verify.examplelab.com:8443",
    "http://localhost:8080",
    "http://127.0.0.1:5173/x",
  ])("verifyBaseUrl %s is valid", (u) => {
    expect(ok(IssuerMetadataSchema, at(issuerMetadata(), "verifyBaseUrl", u))).toBe(true);
  });

  test.each([
    "https://verify.examplelab.com/",
    "http://verify.examplelab.com",
    "https://Verify.examplelab.com",
    "https://user@verify.examplelab.com",
    "https://verify.examplelab.com?x=1",
    "https://verify.examplelab.com#x",
    "verify.examplelab.com",
    "ftp://verify.examplelab.com",
  ])("verifyBaseUrl %s is invalid", (u) => {
    expect(bad(IssuerMetadataSchema, at(issuerMetadata(), "verifyBaseUrl", u))).toBe(true);
  });

  test.each<[string, [string, unknown]]>([
    ["uppercase domain", ["domain", "ExampleLab.com"]],
    ["domain with scheme", ["domain", "https://examplelab.com"]],
    ["no registries", ["registries", []]],
    ["unknown registry role", ["registries.0.role", "archive"]],
    ["toBlock before fromBlock", ["registries.0.toBlock", 99]],
    ["bad key id", ["vrfKeys.0.id", "Key_1"]],
    ["short public key", ["vrfKeys.0.publicKey", "8".repeat(94)]],
    ["unknown alg", ["vrfKeys.0.alg", "ecvrf"]],
    ["lostAt without lost", ["vrfKeys.0.lostAt", "2026-11-05T00:00:00Z"]],
    ["lost without lostAt", ["vrfKeys.0.status", "lost"]],
    ["other disclosure", ["disclosure.batchHistory", "full"]],
    ["bad email", ["contact.email", "not-an-email"]],
    ["unknown member", ["extra", 1]],
    ["ext is not allowed here", ["ext", {}]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(IssuerMetadataSchema, at(issuerMetadata(), path, value))).toBe(true);
  });

  test("at most one active VRF key, and key ids are unique", () => {
    const md = issuerMetadata();
    const k = md.vrfKeys[0] as Obj;
    expect(bad(IssuerMetadataSchema, at(md, "vrfKeys", [k, { ...k, id: "k2" }]))).toBe(true);
    expect(bad(IssuerMetadataSchema, at(md, "vrfKeys", [k, { ...k, status: "retired" }]))).toBe(
      true,
    );
    const lost = { ...k, id: "k0", status: "lost", lostAt: "2026-11-05T00:00:00Z" };
    const retired = { ...k, id: "k9", status: "retired" };
    expect(ok(IssuerMetadataSchema, at(md, "vrfKeys", [lost, retired, k]))).toBe(true);
    expect(ok(IssuerMetadataSchema, at(md, "vrfKeys", []))).toBe(true);
  });
});

describe("revocation notice (7.2)", () => {
  test("valid", () => expect(ok(RevocationNoticeSchema, revocationNotice())).toBe(true));
  test.each<[string, [string, unknown]]>([
    ["reason code 0", ["reasonCode", 0]],
    ["unknown reason code", ["reasonCode", 6]],
    ["missing reason", ["reason", undefined]],
    ["timestamp as date", ["date", "2026-11-10T00:00:00Z"]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(RevocationNoticeSchema, at(revocationNotice(), path, value))).toBe(true);
  });
  test("reason code 255 (other) is valid", () => {
    expect(ok(RevocationNoticeSchema, at(revocationNotice(), "reasonCode", 255))).toBe(true);
  });
});

describe("seal document and seal proof (8.5)", () => {
  test("valid seal document; the first seal has no prev", () => {
    expect(ok(SealDocumentSchema, sealDocument())).toBe(true);
    expect(ok(SealDocumentSchema, at(sealDocument(), "prev", undefined))).toBe(true);
  });
  test.each<[string, [string, unknown]]>([
    ["toBlock before fromBlock", ["toBlock", 99]],
    ["zero count", ["count", 0]],
    ["nonce (a seal has none)", ["nonce", "0".repeat(32)]],
  ])("seal document with %s is invalid", (_, [path, value]) => {
    expect(bad(SealDocumentSchema, at(sealDocument(), path, value))).toBe(true);
  });

  test("valid seal proof", () => expect(ok(SealProofSchema, sealProof())).toBe(true));
  test.each<[string, [string, unknown]]>([
    ["no topics", ["log.topics", []]],
    ["five topics", ["log.topics", [h("1"), h("2"), h("3"), h("4"), h("5")]]],
    ["odd-length data", ["log.data", "abc"]],
    ["prefixed data", ["log.data", "0x00"]],
    ["index beyond count", ["index", 3]],
    ["unprefixed txHash", ["anchor.txHash", h("9")]],
    ["log block outside the seal range", ["log.blockNumber", 201]],
  ])("seal proof with %s is invalid", (_, [path, value]) => {
    expect(bad(SealProofSchema, at(sealProof(), path, value))).toBe(true);
  });
  test("empty log data is valid", () => {
    expect(ok(SealProofSchema, at(sealProof(), "log.data", ""))).toBe(true);
  });
});

describe("evidence proof (6.4)", () => {
  test("valid", () => expect(ok(EvidenceProofSchema, evidenceProof())).toBe(true));
  test("index must be below size", () => {
    expect(bad(EvidenceProofSchema, at(evidenceProof(), "index", 2))).toBe(true);
    expect(bad(EvidenceProofSchema, at(evidenceProof(), "size", 0))).toBe(true);
  });
});

describe("bundles (6.6)", () => {
  test("a full COA bundle is valid", () => expect(ok(CoaBundleSchema, coaBundle())).toBe(true));

  test("a bundle with only record, recordHash, and metadata is valid (pending, no history)", () => {
    const { anchor: _a, batch: _b, seals: _s, ...b } = coaBundle();
    expect(ok(CoaBundleSchema, b)).toBe(true);
  });

  test("a revoked COA's bundle carries the notice", () => {
    expect(ok(CoaBundleSchema, at(coaBundle(), "revocation", revocationNotice()))).toBe(true);
  });

  test.each<[string, [string, unknown]]>([
    ["missing issuerMetadata", ["issuerMetadata", undefined]],
    ["missing recordHash", ["recordHash", undefined]],
    ["unknown member", ["extra", 1]],
    ["short sigma", ["batch.proofs.0.sigma", "9".repeat(190)]],
    ["empty proofs", ["batch.proofs", []]],
    ["bad key id", ["batch.proofs.0.keyId", "K1"]],
    ["unprefixed anchor txHash", ["anchor.txHash", h("9")]],
    ["empty seals", ["seals", []]],
    ["intake record inside a COA bundle", ["record", intakeRecord()]],
  ])("%s is invalid", (_, [path, value]) => {
    expect(bad(CoaBundleSchema, at(coaBundle(), path, value))).toBe(true);
  });

  test("intake bundle", () => {
    const b = { ...coaBundle(), type: "intake-bundle", record: intakeRecord() };
    expect(ok(IntakeBundleSchema, b)).toBe(true);
    expect(bad(IntakeBundleSchema, { ...b, record: coaRecord() })).toBe(true);
    expect(bad(IntakeBundleSchema, { ...b, type: "coa-bundle" })).toBe(true);
  });

  test("the record's issuer is just data here; 6.7 compares it to the trusted issuer", () => {
    const b = at(coaBundle(), "record.issuer", { ...issuer, issuerId: 99 });
    expect(ok(CoaBundleSchema, b)).toBe(true);
  });
});
