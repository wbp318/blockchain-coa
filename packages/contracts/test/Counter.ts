import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

describe("Counter", async () => {
  const { viem } = await network.create();

  it("emits Incremented and adds to count", async () => {
    const counter = await viem.deployContract("Counter");
    await viem.assertions.emitWithArgs(counter.write.inc([5n]), counter, "Incremented", [5n]);
    assert.equal(await counter.read.count(), 5n);
  });

  it("reverts with ZeroIncrement on zero", async () => {
    const counter = await viem.deployContract("Counter");
    await viem.assertions.revertWithCustomError(counter.write.inc([0n]), counter, "ZeroIncrement");
  });
});
