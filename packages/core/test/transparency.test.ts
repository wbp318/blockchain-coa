import { describe, expect, test } from "vitest";
import {
  auditTransparency,
  type ChainCoa,
  type CoaRecord,
  outcomeFlags,
  periodBounds,
  periodOf,
  recordHash,
  type TransparencyLeaf,
  TransparencyProofSchema,
  TransparencyReportSchema,
  thcBand,
  transparencyProof,
  transparencyReport,
  transparencyReportHash,
  verifyTransparencyProof,
  ZERO_HASH,
} from "../src/index.ts";
import { clone, coaRecord, issuer } from "./fixtures.ts";

const record = (over: (r: ReturnType<typeof coaRecord>) => void = () => {}): CoaRecord => {
  const r = clone(coaRecord());
  over(r);
  return r as unknown as CoaRecord;
};
const withThc = (v: string) => (r: ReturnType<typeof coaRecord>) => {
  r.sample.matrix = "flower";
  (r.results.summary as { totalThc?: unknown }).totalThc = { value: v, unit: "%" };
};

/** n COAs with distinct hashes and the flags of distinct records. */
function month(n = 5) {
  const coas = Array.from({ length: n }, (_, i) => {
    const rec = record((r) => {
      withThc(String(8 + i * 6))(r); // 8, 14, 20, 26, 32
      if (i === 1) r.report.purpose = "retest";
      if (i === 2) r.report.result = "fail";
    });
    return { hash: recordHash(rec), rec };
  });
  const leaves: TransparencyLeaf[] = coas.map((c) => ({
    recordHash: c.hash,
    flags: outcomeFlags(c.rec),
  }));
  const chain: ChainCoa[] = coas.map((c) => ({
    recordHash: c.hash,
    purpose: c.rec.report.purpose === "retest" ? 3 : 1,
    supersedes: ZERO_HASH,
  }));
  return { coas, leaves, chain, doc: transparencyReport(issuer, "2026-11", leaves) };
}

describe("a COA's outcome flags (14.3)", () => {
  test("come from the record alone, and band flower potency without rounding", () => {
    expect(outcomeFlags(record(withThc("19.99")))).toMatchObject({
      thcBand: "15-20",
      matrix: "flower",
    });
    expect(thcBand(9.999)).toBe("<10");
    expect(thcBand(10)).toBe("10-15");
    expect(thcBand(30)).toBe("30+");
    const f = outcomeFlags(record());
    expect(f.reissue).toBe(false);
    expect(f.panels.map((p) => p.code)).toEqual(
      record()
        .results.panels.map((p) => p.code)
        .sort(),
    );
  });

  test("a figure that is not a percentage, or a matrix that is not flower, is not banded", () => {
    expect(
      outcomeFlags(
        record((r) => {
          withThc("20")(r);
          (r.results.summary as unknown as { totalThc: { unit: string } }).totalThc.unit = "mg/g";
        }),
      ).thcBand,
    ).toBeUndefined();
    expect(
      outcomeFlags(
        record((r) => {
          withThc("20")(r);
          r.sample.matrix = "vape";
        }),
      ).thcBand,
    ).toBeUndefined();
  });
});

describe("a month's report", () => {
  test("its figures are its leaves', and the commitment is their root", () => {
    const { doc, leaves } = month();
    expect(doc.counts).toEqual({
      coas: 5,
      byPurpose: { compliance: 4, retest: 1 },
      byResult: { pass: 4, fail: 1, none: 0 },
      retests: 1,
      reissues: 0,
    });
    expect(doc.potency).toEqual({
      flower: 5,
      bands: [
        { band: "<10", count: 1 },
        { band: "10-15", count: 1 },
        { band: "20-25", count: 1 },
        { band: "25-30", count: 1 },
        { band: "30+", count: 1 },
      ],
    });
    expect(doc.commitment.leaves).toBe(5);
    // Order does not matter: one set of leaves, one report.
    expect(transparencyReport(issuer, "2026-11", [...leaves].reverse())).toEqual(doc);
    expect(TransparencyReportSchema.safeParse(doc).success).toBe(true);
    expect(transparencyReportHash(doc)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a period is a UTC month", () => {
    expect(periodBounds("2026-11")).toEqual({
      from: Date.UTC(2026, 10, 1) / 1000,
      to: Date.UTC(2026, 11, 1) / 1000,
    });
    expect(periodBounds("2026-12")?.to).toBe(Date.UTC(2027, 0, 1) / 1000);
    expect(periodBounds("2026-13")).toBeUndefined();
    expect(periodBounds("nov")).toBeUndefined();
    expect(periodOf(Date.UTC(2026, 10, 30, 23, 59, 59) / 1000)).toBe("2026-11");
    expect(periodOf(Date.UTC(2026, 11, 1) / 1000)).toBe("2026-12");
  });
});

describe("a COA's proof that it was counted", () => {
  test("leads from its leaf to the committed root, for every COA", () => {
    const { leaves, doc } = month(7);
    for (const l of leaves) {
      const p = transparencyProof("2026-11", leaves, l.recordHash);
      expect(p).toBeDefined();
      expect(p?.root).toBe(doc.commitment.root);
      expect(verifyTransparencyProof(p as never)).toBe(true);
      expect(TransparencyProofSchema.safeParse(p).success).toBe(true);
    }
    expect(transparencyProof("2026-11", leaves, "ab".repeat(32))).toBeUndefined();
  });

  test("fails if the flags were changed, the leaf is another, or the position is wrong", () => {
    const { leaves } = month();
    const p = transparencyProof("2026-11", leaves, (leaves[0] as TransparencyLeaf).recordHash);
    if (p === undefined) throw new Error("no proof");
    expect(
      verifyTransparencyProof({
        ...p,
        leaf: {
          ...p.leaf,
          flags: { ...p.leaf.flags, result: p.leaf.flags.result === "pass" ? "fail" : "pass" },
        },
      }),
    ).toBe(false);
    expect(
      verifyTransparencyProof({ ...p, leaf: { ...p.leaf, recordHash: "cd".repeat(32) } }),
    ).toBe(false);
    expect(verifyTransparencyProof({ ...p, index: (p.index + 1) % p.size })).toBe(false);
    expect(verifyTransparencyProof({ ...p, root: "00".repeat(32) })).toBe(false);
  });
});

describe("auditing a report against the chain", () => {
  test("an honest report has no problems", () => {
    const { doc, leaves, chain } = month();
    expect(auditTransparency(doc, leaves, chain)).toEqual([]);
  });

  test("a COA left out is found: the chain shows it, the report does not", () => {
    const { leaves, chain } = month();
    const left = leaves.slice(1); // the lab drops one, and commits to the rest
    const doc = transparencyReport(issuer, "2026-11", left);
    const problems = auditTransparency(doc, left, chain);
    expect(
      problems.some((p) => p.includes("the chain shows 5 COAs") && p.includes("counts 4")),
    ).toBe(true);
    expect(
      problems.some(
        (p) =>
          p.includes((leaves[0] as TransparencyLeaf).recordHash) && p.includes("not in the report"),
      ),
    ).toBe(true);
  });

  test("a COA counted that is not on the chain, a leaf counted twice, a changed root, and figures the leaves do not give", () => {
    const { doc, leaves, chain } = month();
    const extra: TransparencyLeaf = {
      recordHash: "ee".repeat(32),
      flags: (leaves[0] as TransparencyLeaf).flags,
    };
    const padded = [...leaves, extra];
    expect(
      auditTransparency(transparencyReport(issuer, "2026-11", padded), padded, chain).join(" "),
    ).toContain("is not a COA the chain shows");
    const twice = [...leaves, leaves[0] as TransparencyLeaf];
    expect(
      auditTransparency(transparencyReport(issuer, "2026-11", twice), twice, chain).join(" "),
    ).toContain("counted twice");
    expect(
      auditTransparency(
        { ...doc, commitment: { ...doc.commitment, root: "11".repeat(32) } },
        leaves,
        chain,
      ).join(" "),
    ).toContain("do not rebuild");
    // A lab that publishes a better fail rate than its leaves give.
    const rosy = { ...doc, counts: { ...doc.counts, byResult: { pass: 5, fail: 0, none: 0 } } };
    expect(auditTransparency(rosy, leaves, chain)).toEqual([
      "the report's figures are not those of its leaves",
    ]);
  });

  test("leaves whose purposes or reissues are not what the chain recorded", () => {
    const { doc, leaves, chain } = month();
    // The lab's leaves call a retest a compliance COA (to hide its retest rate).
    const hidden = leaves.map((l) => ({
      ...l,
      flags: { ...l.flags, purpose: "compliance" as const },
    }));
    const d = transparencyReport(issuer, "2026-11", hidden);
    expect(auditTransparency(d, hidden, chain).join(" ")).toContain(
      "purposes are not the purposes recorded on the chain",
    );
    const reissued = chain.map((c, i) => (i === 0 ? { ...c, supersedes: "ab".repeat(32) } : c));
    expect(auditTransparency(doc, leaves, reissued).join(" ")).toContain(
      "reissues are not those recorded",
    );
  });
});
