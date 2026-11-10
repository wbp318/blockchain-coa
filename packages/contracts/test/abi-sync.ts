// packages/chain/src/abi.ts is generated from the compiled contract. It must match exactly.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coaRegistryAbi } from "../../chain/src/abi.ts";
import artifact from "../artifacts/contracts/CoaRegistry.sol/CoaRegistry.json" with {
  type: "json",
};

describe("chain package ABI", () => {
  it("matches the compiled contract (else run: pnpm --filter @vcoa/chain gen:abi)", () => {
    assert.deepEqual(coaRegistryAbi, artifact.abi);
  });
});
