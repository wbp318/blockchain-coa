// The Slither check's decisions (plan P10.4), on fixed results: no Slither needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, type Result } from "./check-slither.ts";

const result = (check: string, name: string, impact = "Low"): Result => ({
  check,
  impact,
  elements: [{ type: "function", name }],
});
const ok = { check: "timestamp", element: "setSigner", reason: "block time by design" };

test("an accepted result passes; one in another function, or from another detector, does not", () => {
  assert.deepEqual(compare([result("timestamp", "setSigner")], [ok]), {
    unaccepted: [],
    stale: [],
  });
  assert.deepEqual(compare([result("timestamp", "record")], [ok]).unaccepted, [
    "Low timestamp record",
  ]);
  assert.deepEqual(compare([result("reentrancy-eth", "setSigner", "High")], [ok]).unaccepted, [
    "High reentrancy-eth setSigner",
  ]);
});

test("an acceptance nothing needs any more is reported as stale", () => {
  assert.deepEqual(compare([], [ok]).stale, ["timestamp setSigner"]);
});
