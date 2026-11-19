// The validation pack's parts (plan P10.6): reading each reporter's results, matching a traced test
// to them, and making a copied document's links work from the pack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPlaywright, readVitest, relink, resultFor, titlePattern } from "./validation-pack.ts";

/** A placeholder as a title written as a template literal shows it in the source. */
const $ = (name: string) => ["$", "{", name, "}"].join("");

test("a title as written matches what it printed, placeholders and all", () => {
  assert.ok(titlePattern(`a link: ${$("name")}`).test("a link: VALID_SUPERSEDED"));
  assert.ok(
    titlePattern(`every page in ${$("lang")}: axe clean`).test("every page in es: axe clean"),
  );
  assert.ok(titlePattern("%s").test("VALID.json"));
  assert.ok(!titlePattern(`a link: ${$("name")}`).test("a link:"));
  assert.ok(!titlePattern("an intake (P4.2)").test("an intake P4.2"));
  assert.ok(titlePattern("an intake (P4.2)").test("an intake (P4.2)"));
});

test("Vitest's and Playwright's results, by file and title", () => {
  const vitest = readVitest(
    {
      testResults: [
        {
          name: "/repo/apps/api/test/a.test.ts",
          assertionResults: [
            { ancestorTitles: ["intakes"], title: "records one", status: "passed" },
            { ancestorTitles: [], title: "skipped here", status: "pending" },
          ],
        },
      ],
    },
    "/repo",
  );
  assert.deepEqual(vitest, [
    { file: "apps/api/test/a.test.ts", titles: ["intakes", "records one"], status: "passed" },
    { file: "apps/api/test/a.test.ts", titles: ["skipped here"], status: "skipped" },
  ]);
  const pw = readPlaywright({
    suites: [
      {
        title: "verifier.spec.ts",
        file: "verifier.spec.ts",
        specs: [{ title: "a link: VALID", tests: [{ status: "expected" }] }],
        suites: [
          {
            title: "at 320 pixels",
            specs: [{ title: "no sideways scroll", tests: [{ status: "unexpected" }] }],
          },
        ],
      },
    ],
  });
  assert.deepEqual(pw, [
    { file: "tests/e2e/specs/verifier.spec.ts", titles: ["a link: VALID"], status: "passed" },
    {
      file: "tests/e2e/specs/verifier.spec.ts",
      titles: ["at 320 pixels", "no sideways scroll"],
      status: "failed",
    },
  ]);
});

test("a traced test's result: every case must pass; a suite-only runner rests on the suite", () => {
  const results = [
    { file: "x.spec.ts", titles: ["a link: VALID"], status: "passed" as const },
    { file: "x.spec.ts", titles: ["a link: REVOKED"], status: "passed" as const },
    { file: "x.spec.ts", titles: ["b: one"], status: "failed" as const },
    { file: "x.spec.ts", titles: ["b: two"], status: "passed" as const },
  ];
  const ref = (path: string, title: string) => ({ path, link: path, title });
  assert.deepEqual(resultFor(ref("x.spec.ts", `a link: ${$("name")}`), results, false), {
    status: "passed",
    count: 2,
  });
  assert.equal(resultFor(ref("x.spec.ts", `b: ${$("n")}`), results, false).status, "failed");
  assert.equal(resultFor(ref("x.spec.ts", "c"), results, false).status, "not run");
  assert.equal(
    resultFor(ref("t/test_v.py", "test_v"), results, true).status,
    "passed with its suite",
  );
  assert.equal(resultFor(ref("C.t.sol", "test_c"), results, false).status, "not run");
});

test("links: to a document in the pack by its place there, to anything else at the commit", () => {
  const md =
    "See [the steps](qualification.md#the-steps), [SOP-01](procedures/SOP-01.md), [the spec](../../SPEC.md#91-lab-console), [a site](https://example.com), and [above](#top).";
  const blob = "https://github.com/o/r/blob/abc";
  assert.equal(
    relink(md, "docs/validation/README.md", "README.md", blob),
    "See [the steps](qualification.md#the-steps), [SOP-01](procedures/SOP-01.md), [the spec](https://github.com/o/r/blob/abc/SPEC.md#91-lab-console), [a site](https://example.com), and [above](#top).",
  );
  assert.equal(
    relink(
      "[log](../../../CHANGELOG.md)",
      "docs/validation/procedures/SOP-01.md",
      "procedures/SOP-01.md",
      blob,
    ),
    "[log](../CHANGELOG.md)",
  );
  // With no repository address, a link out of the pack is left as it was.
  assert.equal(
    relink("[x](../../SPEC.md)", "docs/validation/README.md", "README.md", undefined),
    "[x](../../SPEC.md)",
  );
});
