import { describe, expect, test } from "vitest";
import {
  type CoaRecord,
  checkResultsConsistency,
  decarboxylatedTotalMatches,
} from "../src/index.ts";
import { coaRecord } from "./fixtures.ts";

describe("total = a + 0.877 b, within reported rounding", () => {
  test.each<[string, string, string, boolean]>([
    ["0.21", "0.21", "0.00", true],
    ["17.64", "0.10", "20.00", true], // 0.10 + 17.54
    ["17.6", "0.10", "20.00", true], // rounded to one place
    ["17.8", "0.10", "20.00", false],
    ["0.3", "0.3", "0", true],
    ["1.000", "0.123", "1.000", true], // 0.123 + 0.877
    ["1.010", "0.123", "1.000", false],
    ["-0.0", "0.0", "0.0", true],
  ])("%s vs %s + 0.877 x %s: %s", (total, a, b, ok) => {
    expect(decarboxylatedTotalMatches(total, a, b)).toBe(ok);
  });
});

describe("checkResultsConsistency", () => {
  const base = () => coaRecord() as CoaRecord;

  test("the fixture is consistent", () => {
    const r = checkResultsConsistency(base());
    expect(r.issues).toEqual([]);
    expect(r.ran).toBeGreaterThan(0);
  });

  test("totals in different units are not compared", () => {
    const r = base();
    r.results.summary = {
      delta9Thc: { value: "0.21", unit: "%" },
      thca: { value: "1", unit: "mg/g" },
      totalDelta9Thc: { value: "9", unit: "%" },
    };
    expect(checkResultsConsistency(r).issues).toEqual([]);
  });

  test("an analyte over its limit marked pass", () => {
    const r = base();
    r.results.panels = [
      {
        code: "pesticides",
        status: "fail",
        analytes: [
          {
            name: "Bifenazate",
            qualifier: "eq",
            value: "0.5",
            unit: "ppm",
            limit: { value: "0.1", unit: "ppm" },
            status: "pass",
          },
        ],
      },
    ];
    r.report.result = "fail";
    expect(checkResultsConsistency(r).issues).toEqual([
      "pesticides: Bifenazate is marked pass but its value and limit say fail",
    ]);
  });

  test("a failing analyte in a panel not marked fail, and a failing panel in a passing report", () => {
    const r = base();
    r.results.panels = [
      {
        code: "microbials",
        status: "pass",
        analytes: [{ name: "E. coli", qualifier: "detected", status: "fail" }],
      },
    ];
    r.report.result = "pass";
    expect(checkResultsConsistency(r).issues).toEqual([
      "microbials: an analyte fails but the panel is marked pass",
    ]);
    r.results.panels[0] = {
      ...(r.results.panels[0] as (typeof r.results.panels)[0]),
      status: "fail",
    };
    expect(checkResultsConsistency(r).issues).toEqual([
      "a panel fails but the report result is pass",
    ]);
  });

  test("not detected with a limit should pass", () => {
    const r = base();
    r.results.panels = [
      {
        code: "mycotoxins",
        status: "fail",
        analytes: [
          {
            name: "Aflatoxin B1",
            qualifier: "nd",
            unit: "ppb",
            limit: { value: "20", unit: "ppb" },
            status: "fail",
          },
        ],
      },
    ];
    r.report.result = "fail";
    expect(checkResultsConsistency(r).issues).toHaveLength(1);
  });
});
