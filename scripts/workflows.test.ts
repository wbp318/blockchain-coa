// The GitHub workflows' supply-chain rules (plan P10.3; spec 10.1, T18).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const dir = new URL("../.github/workflows/", import.meta.url);
const workflows = readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ name: f, text: readFileSync(new URL(f, dir), "utf8") }));

test("there are workflows to check", () => {
  assert.ok(workflows.length >= 3);
});

test("T18: every action is pinned to a full commit SHA, with the release it is, never a movable tag", () => {
  for (const w of workflows) {
    for (const line of w.text.split("\n").filter((l) => /^\s*-?\s*uses:/.test(l))) {
      assert.match(
        line,
        /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+\s*$/,
        `${w.name}: ${line.trim()}`,
      );
    }
  }
});

test("every workflow states its token's permissions, read-only unless a job needs more", () => {
  for (const w of workflows) {
    assert.match(w.text, /^permissions:\n {2}contents: read$/m, w.name);
    assert.doesNotMatch(w.text, /: write-all|contents: write/, w.name);
  }
});

test("no workflow runs on pull_request_target, which hands a fork's code the repository's secrets", () => {
  for (const w of workflows) assert.doesNotMatch(w.text, /pull_request_target/, w.name);
});
