// COA drafts: paths, starting from an intake, and importing analytes from what a LIMS exports.
import { describe, expect, test } from "vitest";
import {
  draftFromIntake,
  evidenceLabel,
  evidenceOf,
  getPath,
  parseAnalytes,
  relabelEvidence,
  setPath,
  withEvidence,
  withoutEvidence,
} from "../src/coa-draft.ts";

describe("paths", () => {
  test("read and write nested values, and arrays by index", () => {
    const d = { report: { number: "R-1" }, results: { panels: [{ code: "cannabinoids" }] } };
    expect(getPath(d, "report.number")).toBe("R-1");
    expect(getPath(d, "results.panels.0.code")).toBe("cannabinoids");
    expect(getPath(d, "lab.name")).toBeUndefined();
    const e = setPath(d, "results.panels.0.status", "tested");
    expect(getPath(e, "results.panels.0")).toEqual({ code: "cannabinoids", status: "tested" });
    expect(getPath(d, "results.panels.0.status")).toBeUndefined(); // the original is untouched
    expect(setPath({}, "sample.batch.number", "LOT-1")).toEqual({
      sample: { batch: { number: "LOT-1" } },
    });
  });

  test("clearing a field removes it, and an object left empty goes too", () => {
    const d = { sample: { batch: { number: "LOT-1" }, name: "X" } };
    expect(setPath(d, "sample.batch.number", "")).toEqual({ sample: { name: "X" } });
    expect(setPath(d, "sample.name", undefined)).toEqual({
      sample: { batch: { number: "LOT-1" } },
    });
  });
});

describe("a new COA from its intake", () => {
  const lab = { name: "Demo Lab", licenses: [{ jurisdiction: "US-TX", number: "DSHS-1" }] };
  test("takes the sample, parties, and requested tests; the lab's own details", () => {
    const d = draftFromIntake(
      {
        receivedAt: "2026-11-10T14:00:00Z",
        purpose: "rnd",
        sample: {
          labSampleId: "S-1",
          matrix: "edible",
          name: "Gummies",
          tracking: { scheme: "lot", jurisdiction: "US-TX", id: "H|1" },
          condition: "accepted",
        },
        parties: [{ role: "client", name: "Acme" }],
        requestedPanels: ["cannabinoids", "pesticides"],
      },
      lab,
      "2026-11-11T10:00:00Z",
    );
    expect(d).toEqual({
      report: {
        number: "",
        issuedAt: "2026-11-11T10:00:00Z",
        purpose: "rnd",
        result: "pass",
        approvedBy: [],
      },
      lab,
      sample: {
        labSampleId: "S-1",
        matrix: "edible",
        name: "Gummies",
        tracking: { scheme: "lot", jurisdiction: "US-TX", id: "H|1" },
        receivedAt: "2026-11-10T14:00:00Z",
      },
      parties: [{ role: "client", name: "Acme" }],
      results: {
        panels: [
          { code: "cannabinoids", status: "tested" },
          { code: "pesticides", status: "tested" },
        ],
      },
    });
  });

  test("without an intake: an empty sample and a cannabinoid panel to start", () => {
    const d = draftFromIntake(undefined, lab, "2026-11-11T10:00:00Z");
    expect(d["sample"]).toEqual({});
    expect(getPath(d, "results.panels")).toEqual([{ code: "cannabinoids", status: "tested" }]);
  });
});

describe("importing analytes", () => {
  test("CSV with a header row, in the words a LIMS uses", () => {
    const csv = [
      "Analyte,Result,Unit,LOD,LOQ,Limit,Pass/Fail",
      "Delta-9 THC,0.21,%,0.001,0.003,0.3,Pass",
      "THCA,ND,%,0.001,0.003,,",
      '"Cannabinol, CBN",<LOQ,%,0.001,0.003,,',
      "Bifenthrin,1,234.5,ppb,,,,",
    ].join("\n");
    const r = parseAnalytes(csv);
    expect(r.analytes).toEqual([
      {
        name: "Delta-9 THC",
        qualifier: "eq",
        value: "0.21",
        unit: "%",
        lod: "0.001",
        loq: "0.003",
        limit: { value: "0.3", unit: "%" },
        status: "pass",
      },
      { name: "THCA", qualifier: "nd", unit: "%", lod: "0.001", loq: "0.003" },
      { name: "Cannabinol, CBN", qualifier: "lt-loq", unit: "%", lod: "0.001", loq: "0.003" },
    ]);
    // An unquoted thousands separator shifts the columns: reported, not guessed at.
    expect(r.problems).toEqual([
      'line 5: more cells than columns; quote any value with a comma, as in "1,234.5"',
    ]);
  });

  test("rows that cannot be read are reported by line, and the rest are kept", () => {
    const r = parseAnalytes("name,value,unit\nCBD,0.5,%\n,0.1,%\nCBG,abc,%\n");
    expect(r.analytes).toEqual([{ name: "CBD", qualifier: "eq", value: "0.5", unit: "%" }]);
    expect(r.problems).toEqual([
      "line 3: no analyte name",
      "line 4 (CBG): no result or qualifier that can be read",
    ]);
  });

  test("a JSON array, including a limit as a quantity", () => {
    const r = parseAnalytes(
      JSON.stringify([
        { name: "Lead", value: 0.12, unit: "ppm", limit: { value: "0.5", unit: "ppm" } },
        { analyte: "Arsenic", qualifier: "nd", unit: "ppm" },
      ]),
    );
    expect(r.analytes).toEqual([
      {
        name: "Lead",
        qualifier: "eq",
        value: "0.12",
        unit: "ppm",
        limit: { value: "0.5", unit: "ppm" },
      },
      { name: "Arsenic", qualifier: "nd", unit: "ppm" },
    ]);
    expect(r.problems).toEqual([]);
  });

  test("no header, bad JSON, or nothing at all", () => {
    expect(parseAnalytes("0.1,%").problems[0]).toMatch(/first line must name the columns/);
    expect(parseAnalytes("[nope").problems).toEqual(["the JSON could not be read"]);
    expect(parseAnalytes("  ").problems).toEqual(["nothing to import"]);
  });
});

describe("evidence links (spec 6.2 `evidence`)", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  test("added once, removed, relabelled; an empty label is dropped", () => {
    let list = withEvidence([], { leaf: A, kind: "raw-data", label: "LC-7, run-42" });
    list = withEvidence(list, { leaf: B, kind: "qc" });
    expect(withEvidence(list, { leaf: A, kind: "raw-data" })).toEqual(list);
    expect(relabelEvidence(list, B, "QC worksheet")[1]).toEqual({
      leaf: B,
      kind: "qc",
      label: "QC worksheet",
    });
    expect(relabelEvidence(list, A, "  ")[0]).toEqual({ leaf: A, kind: "raw-data" });
    expect(withoutEvidence(list, A)).toEqual([{ leaf: B, kind: "qc" }]);
  });

  test("read from a draft, leaving out what is not a link", () => {
    expect(evidenceOf({})).toEqual([]);
    expect(evidenceOf({ evidence: [{ leaf: A, kind: "qc" }, "junk", { kind: "qc" }] })).toEqual([
      { leaf: A, kind: "qc" },
    ]);
  });

  test("a label from the leaf's instrument and run; none for an audit-log checkpoint's range", () => {
    expect(
      evidenceLabel({
        kind: "raw-data",
        source: { instrument: "LC-7" },
        firstPath: "run-42/a.raw",
      }),
    ).toBe("LC-7, run-42");
    expect(evidenceLabel({ kind: "raw-data", firstPath: "single.raw" })).toBe("single.raw");
    expect(evidenceLabel({ kind: "audit-log", firstPath: "audit-log/1-57" })).toBeUndefined();
    expect(evidenceLabel({ kind: "qc", source: null })).toBeUndefined();
  });
});
