// Core decodes registry logs using fixed topic constants and its own copy of each event's
// parameter list (packages/core/src/registry.ts). Both must match the compiled contract exactly,
// or replay (invariant I10) and seal verification would misread real logs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type AbiEvent, toEventSelector, toEventSignature } from "viem";
import { EVENT_SIGNATURES, EVENT_TOPICS } from "../../core/src/index.ts";
import artifact from "../artifacts/contracts/CoaRegistry.sol/CoaRegistry.json" with {
  type: "json",
};

const events = (artifact.abi as readonly { type: string }[]).filter(
  (i): i is AbiEvent => i.type === "event",
);

describe("registry events match core's constants", () => {
  it("the same set of events", () => {
    assert.deepEqual(events.map((e) => e.name).sort(), Object.keys(EVENT_TOPICS).sort());
  });

  for (const e of events) {
    it(`${e.name}: signature and topic`, () => {
      const name = e.name as keyof typeof EVENT_TOPICS;
      assert.equal(toEventSignature(e), EVENT_SIGNATURES[name]);
      assert.equal(toEventSelector(e), `0x${EVENT_TOPICS[name]}`);
    });
  }

  it("every event's first indexed parameter is the issuer id (8.5)", () => {
    for (const e of events) {
      const first = e.inputs.find((i) => i.indexed);
      assert.equal(first?.name, "issuerId", e.name);
      assert.equal(first?.type, "uint64", e.name);
    }
  });
});
