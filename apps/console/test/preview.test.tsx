// The preview draws a draft with the verifier's own components (plan P6.3), so a lab sees the
// product to match and the results exactly as a reader will.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { draftFromIntake, setPath } from "../src/coa-draft.ts";
import { findingsOf, Preview, previewable } from "../src/pages/coa-editor.tsx";

const draft = () => {
  let d = draftFromIntake(
    {
      receivedAt: "2026-11-10T14:00:00Z",
      purpose: "compliance",
      sample: {
        labSampleId: "S-42",
        matrix: "edible",
        name: "Hemp Gummies 25mg",
        batch: { number: "LOT-42" },
      },
    },
    { name: "Demo Lab", licenses: [] },
    "2026-11-11T10:00:00Z",
  );
  d = setPath(d, "results.summary.totalThc", { value: "0.21", unit: "%" });
  return setPath(d, "report.expiresOn", "2020-01-01");
};

describe("the preview", () => {
  test("marks the lab's own words with the language the report says (WCAG 3.1.2)", () => {
    const withLanguage = setPath(draft(), "report.language", "es");
    const html = renderToStaticMarkup(<Preview record={previewable(withLanguage)} />);
    expect(html).toContain('lang="es"');
    expect(html).toMatch(/<dd class="big" lang="es">Hemp Gummies 25mg<\/dd>/);
    // Without it, the page's own language: no tag on the lab's text.
    const plain = renderToStaticMarkup(<Preview record={previewable(draft())} />);
    expect(plain).not.toMatch(/<dd class="big" lang=/);
  });

  test("shows what the verifier shows: the product to match, the lot, and the results", () => {
    const html = renderToStaticMarkup(<Preview record={previewable(draft())} />);
    expect(html).toContain("Match it to your product");
    expect(html).toContain("Hemp Gummies 25mg");
    expect(html).toContain("LOT-42");
    expect(html).toContain("0.21 %");
    expect(html).toContain("Lab&#x27;s overall result");
    // The verifier's own wording, including a COA past its expiry date.
    expect(html).toMatch(/Expires: 2020-01-01.*expired/i);
  });

  test("a draft without its sample or panels yet says what is missing", () => {
    expect(previewable({ report: {}, sample: {} })).toBeUndefined();
    const html = renderToStaticMarkup(<Preview record={undefined} />);
    expect(html).toContain("Add the sample and at least one panel");
  });
});

describe("findings", () => {
  test("schema issues by path; a missing file means no PDF has been uploaded", () => {
    const found = findingsOf({
      schema: ["$.report.number: must not be empty", "$.file: Invalid input: expected object"],
      profile: {
        errors: [
          { path: "sample.tracking", message: "a tracking key is required", severity: "error" },
        ],
        warnings: [],
      },
      links: [],
      consistency: ["totals disagree"],
    });
    expect(found).toEqual([
      { path: "report.number", message: "must not be empty", severity: "error" },
      { path: "file", message: "no PDF yet: upload the COA", severity: "error" },
      { path: "sample.tracking", message: "a tracking key is required", severity: "error" },
      { path: "results", message: "totals disagree", severity: "warning" },
    ]);
  });
});
