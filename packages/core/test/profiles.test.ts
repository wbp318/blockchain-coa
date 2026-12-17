import { describe, expect, test } from "vitest";
import {
  allowedValues,
  type CoaRecord,
  getProfile,
  JurisdictionProfileSchema,
  PROFILES,
  validateDraft,
  validateIntakeDraft,
} from "../src/index.ts";
import { coaRecord, intakeRecord } from "./fixtures.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const tx = getProfile("us-tx-hemp");
const generic = getProfile("generic");

/** A draft that satisfies the Texas profile. */
function txDraft(): CoaRecord {
  const d = clone(coaRecord()) as CoaRecord;
  d.parties = [
    {
      role: "manufacturer",
      name: "Example Hemp Co",
      license: "HEMP-9",
      address: "2 Elm St, Austin, TX",
    },
  ];
  d.results.summary = {
    delta9Thc: { value: "0.21", unit: "%" },
    thca: { value: "0.00", unit: "%" },
    totalDelta9Thc: { value: "0.21", unit: "%" },
    totalThc: { value: "0.21", unit: "%" },
  };
  for (const p of d.results.panels) {
    p.analyzedAt = "2026-11-09T10:00:00Z";
    p.method = { technique: "HPLC-DAD", sop: "SOP-1" };
  }
  return d;
}

const paths = (issues: { path: string }[]) => issues.map((i) => i.path);

describe("shipped profiles", () => {
  test("all conform to the profile schema, and every setting has a citation in us-tx-hemp", () => {
    for (const p of Object.values(PROFILES))
      expect(JurisdictionProfileSchema.safeParse(p).success).toBe(true);
    expect(Object.keys(PROFILES).sort()).toEqual(["cotton-classing", "generic", "us-tx-hemp"]);
    for (const setting of [
      "trackingSchemes",
      "requiredFields",
      "qrMode",
      "expiryRequired",
      "supersessionAuthorization",
      "minimumRetentionYears",
      "restrictedValues",
    ]) {
      expect(tx.citations[setting], setting).toBeDefined();
    }
  });

  test("getProfile refuses an unknown id", () => {
    expect(() => getProfile("us-ca-cannabis")).toThrow();
  });
});

/** The fixture names us-tx-hemp; a generic draft names no profile. */
function genericDraft(): CoaRecord {
  const d = clone(coaRecord()) as CoaRecord;
  delete d.report.profile;
  return d;
}

describe("generic", () => {
  test("the fixture COA has nothing to add", () => {
    expect(validateDraft(generic, genericDraft())).toEqual({ errors: [], warnings: [] });
  });

  test("tracking is optional", () => {
    const d = genericDraft();
    delete d.sample["tracking"];
    expect(validateDraft(generic, d).errors).toEqual([]);
  });

  test("result corrections are offered and need no authorization", () => {
    const d = genericDraft();
    d.report.revision = 1;
    d.report.supersedes = {
      recordHash: "5".repeat(64),
      coaId: "0ABCDEFGHJKMNPQRSTVWXYZ012",
      reasonCode: "result-correction",
      reason: "Recalculated.",
    };
    expect(validateDraft(generic, d).errors).toEqual([]);
  });
});

describe("cotton-classing", () => {
  const cotton = getProfile("cotton-classing");

  /** A classing certificate for a lot of cotton lint, in the profile's own words. */
  function cottonDraft(): CoaRecord {
    const d = clone(coaRecord()) as CoaRecord;
    d.report.profile = "cotton-classing";
    d.sample["matrix"] = "cotton-lint";
    d.sample["tracking"] = { scheme: "lot", jurisdiction: "US-MS", id: "DEMOGIN01|LOT-2026-0042" };
    d.results.panels = [
      {
        code: "hvi",
        status: "tested",
        analytes: [
          { name: "Micronaire", key: "micronaire", qualifier: "eq", value: "4.2" },
          { name: "Staple length", key: "length", qualifier: "eq", value: "1.17", unit: "in" },
          { name: "Strength", key: "strength", qualifier: "eq", value: "31.5", unit: "g/tex" },
          { name: "Uniformity", key: "uniformity", qualifier: "eq", value: "82.0", unit: "%" },
        ],
      },
    ] as CoaRecord["results"]["panels"];
    return d;
  }

  test("a classing certificate in its own words passes, for a lot or for one bale", () => {
    expect(validateDraft(cotton, cottonDraft())).toEqual({ errors: [], warnings: [] });
    const bale = cottonDraft();
    bale.sample["tracking"] = { scheme: "pbi", jurisdiction: "US-MS", id: "23012 3456789" };
    expect(validateDraft(cotton, bale)).toEqual({ errors: [], warnings: [] });
  });

  test("tracking is required, and only a lot or a bale: a PBI is twelve digits", () => {
    const none = cottonDraft();
    delete none.sample["tracking"];
    expect(paths(validateDraft(cotton, none).errors)).toContain("sample.tracking");
    const metrc = cottonDraft();
    metrc.sample["tracking"] = { scheme: "metrc", jurisdiction: "US-MS", id: "1A4FF03" };
    expect(paths(validateDraft(cotton, metrc).errors)).toContain("sample.tracking.scheme");
    const short = cottonDraft();
    short.sample["tracking"] = { scheme: "pbi", jurisdiction: "US-MS", id: "12345" };
    expect(paths(validateDraft(cotton, short).errors)).toContain("sample.tracking.id");
    expect(validateIntakeDraft(cotton, { sample: { tracking: undefined } }).errors).toHaveLength(1);
    expect(cotton.citations["trackingSchemes"]).toMatch(/cotton\.org/);
  });

  test("the matrix is cotton lint or cottonseed, and the sample's receipt date is asked for", () => {
    const flower = cottonDraft();
    flower.sample["matrix"] = "flower";
    const r = validateDraft(cotton, flower);
    expect(paths(r.errors)).toEqual(["sample.matrix"]);
    expect(allowedValues(cotton, "sample.matrix", undefined)).toEqual([
      "cotton-lint",
      "cottonseed",
    ]);
    const none = cottonDraft();
    delete none.sample["receivedAt"];
    expect(paths(validateDraft(cotton, none).errors)).toContain("sample.receivedAt");
  });

  test("an HVI analyte with an unknown key, no key, or an odd unit is a warning, never an error", () => {
    const d = cottonDraft();
    const analytes = d.results.panels[0]?.analytes as Record<string, unknown>[];
    analytes[0] = { name: "Mic", key: "mic", qualifier: "eq", value: "4.2" }; // not a key
    analytes[1] = { name: "Length", qualifier: "eq", value: "1.17", unit: "in" }; // no key
    analytes[2] = { name: "Strength", key: "strength", qualifier: "eq", value: "31", unit: "lb" };
    const r = validateDraft(cotton, d);
    expect(r.errors).toEqual([]);
    expect(paths(r.warnings)).toEqual([
      "results.panels.0.analytes.0.key",
      "results.panels.0.analytes.1.key",
      "results.panels.0.analytes.2.unit",
    ]);
    expect(r.warnings[0]?.message).toContain("micronaire");
    expect(r.warnings[0]?.citation).toMatch(/HVI/);
    // A profile without keys says nothing of them: the same analytes under the generic profile.
    const g = clone(d);
    delete (g.report as Record<string, unknown>)["profile"];
    expect(validateDraft(generic, g).warnings).toEqual([]);
  });

  test("it says it is a profile of practice, not of a rule", () => {
    expect((cotton.notes ?? []).join(" ")).toMatch(/not of a rule/);
    expect(cotton.jurisdiction).toBeUndefined();
  });
});

describe("us-tx-hemp", () => {
  test("a complete Texas draft passes", () => {
    expect(validateDraft(tx, txDraft())).toEqual({ errors: [], warnings: [] });
  });

  test.each([
    "report.expiresOn",
    "sample.sampler",
    "sample.batch.number",
    "sample.receivedAt",
    "sample.tracking",
    "results.summary.delta9Thc",
    "results.summary.totalDelta9Thc",
    "results.summary.totalThc",
  ])("missing %s is an error with a citation", (path) => {
    const d = txDraft() as unknown as Record<string, Record<string, unknown>>;
    const parts = path.split(".");
    let cur: Record<string, unknown> = d;
    for (const p of parts.slice(0, -1)) cur = cur[p] as Record<string, unknown>;
    delete cur[parts.at(-1) as string];
    const r = validateDraft(tx, d);
    expect(paths(r.errors)).toContain(path);
    expect(r.errors.find((e) => e.path === path)?.citation).toMatch(/25 TAC/);
  });

  test("a cultivator, processor, or manufacturer party with an address is required", () => {
    const d = txDraft();
    d.parties = [{ role: "client", name: "Shop" }];
    expect(paths(validateDraft(tx, d).errors)).toContain("parties");
    d.parties = [{ role: "processor", name: "P" }];
    expect(paths(validateDraft(tx, d).errors)).toContain("parties");
    d.parties = [{ role: "processor", name: "P", address: "x" }];
    expect(paths(validateDraft(tx, d).errors)).not.toContain("parties");
    // §300.301(d)(2) names the cultivator too, for a COA of the raw plant.
    d.parties = [{ role: "cultivator", name: "Farm", address: "x" }];
    expect(paths(validateDraft(tx, d).errors)).not.toContain("parties");
  });

  test("tracking must use the lot scheme with a producer and a lot number", () => {
    const d = txDraft();
    d.sample.tracking = { scheme: "metrc", jurisdiction: "US-TX", id: "1A4FF03" };
    expect(paths(validateDraft(tx, d).errors)).toContain("sample.tracking.scheme");
    d.sample.tracking = { scheme: "lot", jurisdiction: "US-TX", id: "NOPIPE" };
    expect(paths(validateDraft(tx, d).errors)).toContain("sample.tracking.id");
  });

  test("every tested panel needs its analysis date", () => {
    const d = txDraft();
    delete (d.results.panels[0] as { analyzedAt?: string }).analyzedAt;
    expect(paths(validateDraft(tx, d).errors)).toContain("results.panels.0.analyzedAt");
  });

  test("an expiry on or before the issue date is an error (an expired COA is invalid)", () => {
    const d = txDraft();
    d.report.expiresOn = "2026-11-09";
    expect(paths(validateDraft(tx, d).errors)).toContain("report.expiresOn");
  });

  test("methods, LOD or LOQ, and uncertainty are asked for when analytes are entered", () => {
    const d = txDraft();
    const panel = d.results.panels[0] as CoaRecord["results"]["panels"][0];
    delete panel.method;
    panel.analytes = [{ name: "Delta-9 THC", qualifier: "eq", value: "0.21", unit: "%" }];
    const w = paths(validateDraft(tx, d).warnings);
    expect(w).toEqual(
      expect.arrayContaining([
        "results.panels.0.method",
        "results.panels.0.analytes.0.loq",
        "results.panels.0.analytes.0.uncertainty",
      ]),
    );
  });

  test("a report that names another profile is an error", () => {
    const d = txDraft();
    d.report.profile = "generic";
    expect(paths(validateDraft(tx, d).errors)).toContain("report.profile");
  });

  test("a compliance, retest, or regulatory COA states pass or fail; a research report need not", () => {
    for (const purpose of ["compliance", "retest", "regulatory"] as const) {
      const d = txDraft();
      d.report.purpose = purpose;
      d.report.result = "none";
      const [e, ...rest] = validateDraft(tx, d).errors;
      expect(rest).toEqual([]);
      expect(e).toMatchObject({
        path: "report.result",
        message: `must be pass or fail for a ${purpose} report`,
      });
      expect(e?.citation).toMatch(/§300\.101\(10\)/);
      d.report.result = "fail";
      expect(validateDraft(tx, d).errors).toEqual([]);
      expect(allowedValues(tx, "report.result", purpose)).toEqual(["pass", "fail"]);
    }
    for (const purpose of ["rnd", "qa", "other"] as const) {
      const d = txDraft();
      d.report.purpose = purpose;
      d.report.result = "none";
      expect(validateDraft(tx, d).errors).toEqual([]);
      expect(allowedValues(tx, "report.result", purpose)).toBeUndefined();
    }
    // The generic profile restricts nothing.
    const g = clone(coaRecord()) as CoaRecord;
    g.report.profile = "generic";
    g.report.result = "none";
    expect(validateDraft(generic, g).errors).toEqual([]);
    expect(allowedValues(generic, "report.result", "compliance")).toBeUndefined();
  });

  test("supersession: reason always; result corrections offered; no authorization required", () => {
    const d = txDraft();
    d.report.revision = 1;
    d.report.supersedes = {
      recordHash: "5".repeat(64),
      coaId: "0ABCDEFGHJKMNPQRSTVWXYZ012",
      reasonCode: "result-correction",
      reason: "Recalculated.",
    };
    expect(validateDraft(tx, d).errors).toEqual([]);
  });
});

describe("supersession authorization settings", () => {
  const base = () => {
    const d = genericDraft();
    d.report.revision = 1;
    d.report.supersedes = {
      recordHash: "5".repeat(64),
      coaId: "0ABCDEFGHJKMNPQRSTVWXYZ012",
      reasonCode: "minor-correction",
      reason: "Typo.",
    };
    return d;
  };

  test("always: authorization required for any supersession", () => {
    const p = { ...generic, supersessionAuthorization: "always" as const };
    expect(paths(validateDraft(p, base()).errors)).toContain("report.supersedes.authorization");
  });

  test("when-results-change: required only for result corrections", () => {
    const p = { ...generic, supersessionAuthorization: "when-results-change" as const };
    expect(validateDraft(p, base()).errors).toEqual([]);
    const d = base();
    (d.report.supersedes as { reasonCode: string }).reasonCode = "result-correction";
    expect(paths(validateDraft(p, d).errors)).toContain("report.supersedes.authorization");
  });

  test("result corrections not offered", () => {
    const p = { ...generic, resultCorrectionAllowed: false };
    const d = base();
    (d.report.supersedes as { reasonCode: string }).reasonCode = "result-correction";
    expect(paths(validateDraft(p, d).errors)).toContain("report.supersedes.reasonCode");
  });
});

describe("intakes: only the tracking rules apply", () => {
  type Intake = Record<string, unknown> & { sample: Record<string, unknown> };
  const intake = (): Intake => clone(intakeRecord()) as Intake;

  test("the fixture intake satisfies both profiles", () => {
    expect(validateIntakeDraft(tx, intakeRecord())).toEqual({ errors: [], warnings: [] });
    expect(validateIntakeDraft(generic, intakeRecord())).toEqual({ errors: [], warnings: [] });
  });

  test("COA-only requirements (expiry, parties, results) are not asked of an intake", () => {
    const d = intake();
    delete d["parties"];
    expect(validateIntakeDraft(tx, d).errors).toEqual([]);
  });

  test("generic: tracking is optional", () => {
    const d = intake();
    delete d.sample["tracking"];
    expect(validateIntakeDraft(generic, d).errors).toEqual([]);
  });

  test("us-tx-hemp: a lot tracking key is required and must name a producer and a lot", () => {
    const missing = intake();
    delete missing.sample["tracking"];
    expect(validateIntakeDraft(tx, missing).errors).toEqual([
      expect.objectContaining({
        path: "sample.tracking",
        citation: expect.stringContaining("300.301"),
      }),
    ]);

    const metrc = intake();
    metrc.sample["tracking"] = { scheme: "metrc", jurisdiction: "US-TX", id: "1A4000000000" };
    expect(paths(validateIntakeDraft(tx, metrc).errors)).toEqual(["sample.tracking.scheme"]);

    const noLot = intake();
    noLot.sample["tracking"] = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9" };
    expect(paths(validateIntakeDraft(tx, noLot).errors)).toEqual(["sample.tracking.id"]);
  });
});
