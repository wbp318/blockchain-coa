// Gas snapshot (plan P2.4). Measures whole-transaction gas for the calls a lab makes, compares
// the three record calls with the targets in spec 7.6, and guards against regressions with
// gas-snapshot.json. Gas is deterministic for fixed inputs, so the snapshot must match
// exactly. After an intended change, run with GAS_SNAPSHOT=update and review the diff.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { type Hex, keccak256, toHex } from "viem";

const SNAPSHOT = new URL("../gas-snapshot.json", import.meta.url);
const ZERO = `0x${"0".repeat(64)}` as Hex;
const h = (s: string) => keccak256(toHex(s));

/** Spec 7.6 targets, whole transaction. */
const TARGETS: Record<string, number> = {
  "record: first intake of a batch": 185_000,
  "record: COA on an existing batch": 165_000,
  "record: COA that supersedes another": 225_000,
};

describe("gas snapshot", async () => {
  it("measures each call and checks spec 7.6 and the snapshot", async () => {
    const { viem, networkHelpers } = await network.create();
    const reg = await viem.deployContract("CoaRegistry");
    const pub = await viem.getPublicClient();
    const [admin, signer] = (await viem.getWalletClients()).map((w) => w.account);
    if (admin === undefined || signer === undefined) throw new Error("accounts");
    const gas: Record<string, number> = {};
    const measure = async (name: string, tx: Promise<Hex>) => {
      const receipt = await pub.waitForTransactionReceipt({ hash: await tx });
      gas[name] = Number(receipt.gasUsed);
    };
    const input = (
      kind: number,
      recordHash: Hex,
      batchRef: Hex,
      fileHash: Hex,
      supersedes: Hex,
    ) => ({
      kind,
      purpose: kind === 3 || kind === 5 ? 0 : 1,
      recordHash,
      batchRef,
      fileHash,
      supersedes,
    });

    await measure(
      "registerIssuer",
      reg.write.registerIssuer(
        [h("metadata"), "https://verify.examplelab.com/.well-known/coa-issuer.json"],
        {
          account: admin,
        },
      ),
    );
    // The signer's validFrom is the block's time when given as 0, and it is calldata of a later call:
    // a byte of it that happens to be zero costs 4 gas and any other 16, so a wall-clock time made
    // the snapshot differ between runs. A fixed time makes it the same on every run.
    await networkHelpers.time.setNextBlockTimestamp(1_800_000_000);
    await measure(
      "setSigner: new signer",
      reg.write.setSigner([1n, signer.address, 0, 0], { account: admin }),
    );
    await measure(
      "record: first intake of a batch",
      reg.write.record([1n, input(1, h("intake-1"), h("batch-1"), ZERO, ZERO)], {
        account: signer,
      }),
    );
    await measure(
      "record: second intake of a batch",
      reg.write.record([1n, input(1, h("intake-2"), h("batch-1"), ZERO, ZERO)], {
        account: signer,
      }),
    );
    await measure(
      "record: COA on an existing batch",
      reg.write.record([1n, input(2, h("coa-1"), h("batch-1"), h("file-1"), ZERO)], {
        account: signer,
      }),
    );
    await measure(
      "record: COA that supersedes another",
      reg.write.record([1n, input(2, h("coa-2"), h("batch-1"), h("file-2"), h("coa-1"))], {
        account: signer,
      }),
    );
    await measure(
      "record: COA with no batch reference",
      reg.write.record([1n, input(2, h("coa-3"), ZERO, h("file-3"), ZERO)], { account: signer }),
    );
    await measure(
      "record: evidence root",
      reg.write.record([1n, input(3, h("root-1"), ZERO, ZERO, ZERO)], { account: signer }),
    );
    await measure(
      "revoke",
      reg.write.revoke([1n, h("coa-2"), 1, h("notice")], { account: signer }),
    );
    const batch = Array.from({ length: 10 }, (_, i) =>
      input(2, h(`bulk-coa-${i}`), h(`bulk-batch-${i % 3}`), h(`bulk-file-${i}`), ZERO),
    );
    await measure("recordBatch: 10 COAs", reg.write.recordBatch([1n, batch], { account: signer }));
    const { validFrom } = await reg.read.getSigner([1n, signer.address]);
    await measure(
      "invalidateSigner",
      reg.write.invalidateSigner([1n, signer.address, validFrom], { account: admin }),
    );

    const lines = Object.entries(gas).map(([k, v]) => {
      const target = TARGETS[k];
      const vs =
        target === undefined
          ? ""
          : `  (target ${target.toLocaleString()}: ${v <= target ? "within" : "OVER"})`;
      return `      ${k.padEnd(40)} ${v.toLocaleString().padStart(9)}${vs}`;
    });
    console.log(
      `\n${lines.join("\n")}\n      recordBatch per COA: ${Math.round((gas["recordBatch: 10 COAs"] ?? 0) / 10).toLocaleString()}`,
    );

    for (const [k, target] of Object.entries(TARGETS)) {
      assert.ok(
        (gas[k] ?? Infinity) <= target,
        `${k}: ${gas[k]} exceeds the spec 7.6 target ${target}`,
      );
    }

    const text = `${JSON.stringify(gas, null, 2)}\n`;
    if (process.env["GAS_SNAPSHOT"] === "update") {
      writeFileSync(SNAPSHOT, text);
      return;
    }
    const committed = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Record<string, number>;
    assert.deepEqual(
      gas,
      committed,
      "gas changed; if intended, run with GAS_SNAPSHOT=update and review",
    );
  });
});
