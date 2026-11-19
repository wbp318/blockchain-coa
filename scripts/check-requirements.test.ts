// The requirements check (plan P10.6), on small made-up files, and on the repository itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkQualificationDoc,
  checkRepository,
  checkRequirements,
  namesTest,
  slug,
} from "./check-requirements.ts";

const SPEC = "# Spec\n\n## 4. Users and core scenarios\n\n### 9.1 Lab console\n";
const FILES: Record<string, string> = {
  "SPEC.md": SPEC,
  "apps/api/test/a.test.ts": `describe("intakes", () => {\n  test("an intake is recorded", async () => {});\n  test(\n    "a long title that the formatter put on its own line",\n    async () => {},\n  );\n});\n// "a title only in a comment"\n`,
  "tools/pyverify/tests/test_x.py": "class T:\n    def test_every_vector(self):\n        pass\n",
  "packages/contracts/test/R.t.sol": "contract R { function invariant_I1_kept() public {} }\n",
};
const STEPS = [{ id: "Q1", requirements: ["UR-01"] }];

const doc = (body: string) => `# Requirements\n\n## Recording\n\n${body}`;
const UR01 = `### UR-01 Intake

Each sample is recorded.

Source: spec [9.1](../../SPEC.md#91-lab-console)

Qualification: Q1

Tests:
- [apps/api/test/a.test.ts](../../apps/api/test/a.test.ts) › an intake is recorded
- [tools/pyverify/tests/test_x.py](../../tools/pyverify/tests/test_x.py) › test_every_vector
- [packages/contracts/test/R.t.sol](../../packages/contracts/test/R.t.sol) › invariant_I1_kept
`;

const check = (md: string, steps = STEPS) =>
  checkRequirements(md, {
    spec: SPEC,
    exists: (p) => p in FILES || p === "docs/validation/requirements.md",
    read: (p) => FILES[p],
    steps,
  });

test("a requirement whose tests, steps, and links all exist passes", () => {
  const r = check(doc(UR01));
  assert.deepEqual(r.problems, []);
  assert.equal(r.requirements.length, 1);
  assert.deepEqual(r.requirements[0]?.qualification, ["Q1"]);
  assert.equal(r.requirements[0]?.group, "Recording");
  assert.equal(r.requirements[0]?.statement, "Each sample is recorded.");
});

test("a test is found by its title in a test call, a Python def, or a Solidity function", () => {
  const ts = FILES["apps/api/test/a.test.ts"] as string;
  assert.ok(namesTest("a.test.ts", ts, "an intake is recorded"));
  assert.ok(namesTest("a.test.ts", ts, "a long title that the formatter put on its own line"));
  assert.ok(namesTest("a.test.ts", ts, "intakes"));
  assert.ok(!namesTest("a.test.ts", ts, "a title only in a comment"));
  assert.ok(!namesTest("a.test.ts", ts, "an intake"));
  assert.ok(
    namesTest("x.py", FILES["tools/pyverify/tests/test_x.py"] as string, "test_every_vector"),
  );
  assert.ok(!namesTest("x.py", FILES["tools/pyverify/tests/test_x.py"] as string, "test_every"));
  assert.ok(
    namesTest("R.t.sol", FILES["packages/contracts/test/R.t.sol"] as string, "invariant_I1_kept"),
  );
});

test("a missing test, a renamed one, and a requirement with none are problems", () => {
  const renamed = UR01.replace("an intake is recorded", "an intake was recorded");
  assert.deepEqual(check(doc(renamed)).problems, [
    'UR-01: apps/api/test/a.test.ts has no test titled "an intake was recorded"',
  ]);
  const gone = UR01.replace(
    "tools/pyverify/tests/test_x.py](",
    "tools/pyverify/tests/test_y.py](",
  ).replace("[tools/pyverify/tests/test_x.py]", "[tools/pyverify/tests/test_y.py]");
  assert.ok(
    check(doc(gone)).problems.includes("UR-01: tools/pyverify/tests/test_y.py does not exist"),
  );
  const none = UR01.replace(/Tests:\n[\s\S]*$/, "Tests:\n");
  assert.ok(check(doc(none)).problems.includes("UR-01: no test"));
});

test("qualification steps must match the run's own, both ways", () => {
  assert.deepEqual(
    check(doc(UR01.replace("Qualification: Q1", "Qualification: Q1, Q2"))).problems,
    ["UR-01: qualification Q1, Q2, but the run's steps that check it are Q1"],
  );
  assert.deepEqual(check(doc(UR01), [...STEPS, { id: "Q2", requirements: ["UR-07"] }]).problems, [
    "qualification step Q2 names UR-07, which is not a requirement",
  ]);
});

test("a spec link must name a heading SPEC.md has; other links a file that exists", () => {
  const bad = UR01.replace("#91-lab-console", "#92-api");
  assert.deepEqual(check(doc(bad)).problems, [
    "UR-01: source 9.1 links to #92-api, which SPEC.md has no heading for",
  ]);
  const extra = `${UR01}\nSee [the plan](../../PLAN.md) and \`[not](a-link)\`.\n`;
  assert.deepEqual(check(doc(extra)).problems, ["link to ../../PLAN.md: no such file"]);
});

test("numbers are unique and in order", () => {
  const two = `${UR01}\n${UR01}`;
  assert.ok(check(doc(two)).problems.includes("UR-01: appears twice"));
});

test("GitHub's anchors for the spec's headings", () => {
  assert.equal(slug("9.1 Lab console"), "91-lab-console");
  assert.equal(slug("4. Users and core scenarios"), "4-users-and-core-scenarios");
  assert.equal(slug("8.5 The Ethereum seal (normative)"), "85-the-ethereum-seal-normative");
  assert.equal(
    slug("3.3 What a successful verification proves, and what it does not"),
    "33-what-a-successful-verification-proves-and-what-it-does-not",
  );
});

test("the repository's requirements are all traced, with nothing broken", () => {
  const { requirements, problems } = checkRepository();
  assert.deepEqual(problems, []);
  assert.ok(requirements.length >= 45);
});

test("the qualification procedure's table is the run's steps, word for word", () => {
  const steps = [
    { id: "Q1", title: "Sign-in", checks: "Signs in.", requirements: ["UR-28"] },
    { id: "Q2", title: "Intake", checks: "Records a sample.", requirements: ["UR-01", "UR-02"] },
  ];
  const table =
    "| Q1 | Sign-in | Signs in. | UR-28 |\n| Q2 | Intake | Records a sample. | UR-01, UR-02 |\n";
  assert.deepEqual(checkQualificationDoc(`# Steps\n\n${table}`, steps), []);
  assert.equal(checkQualificationDoc(table.replace("UR-01, UR-02", "UR-01"), steps).length, 1);
  assert.equal(checkQualificationDoc(table.split("\n")[0] as string, steps).length, 1);
});
