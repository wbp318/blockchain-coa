// Deterministic deployment (plan P2.6): two fresh local networks produce the same address, a
// second deployment sends nothing, and the deployed code is the compiled runtime bytecode.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { getAddress, type Hex, keccak256 } from "viem";
import artifact from "../artifacts/contracts/CoaRegistry.sol/CoaRegistry.json" with {
  type: "json",
};
import { DEPLOYER, deployRegistry, registryAddress } from "../scripts/deploy-lib.ts";

const compiler = {
  version: "0.8.38",
  evmVersion: "osaka",
  optimizer: { enabled: true, runs: 200 },
};

async function freshDeployment() {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();
  if (walletClient === undefined) throw new Error("no account");
  const deploy = () =>
    deployRegistry({
      publicClient,
      walletClient,
      initCode: artifact.bytecode as Hex,
      compiler,
      installProxy: async (rawTx, fundSigner) => {
        await fundSigner();
        const hash = await publicClient.sendRawTransaction({ serializedTransaction: rawTx });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
  return { viem, publicClient, deploy };
}

describe("deterministic deployment", async () => {
  it("installs the proxy from its presigned transaction at the canonical address", async () => {
    const { publicClient, deploy } = await freshDeployment();
    await deploy();
    const code = await publicClient.getCode({ address: DEPLOYER });
    assert.ok(code !== undefined && code.length > 2);
  });

  it("two fresh networks give the same address, and it is the CREATE2 address", async () => {
    const a = await (await freshDeployment()).deploy();
    const b = await (await freshDeployment()).deploy();
    assert.equal(a.address, b.address);
    assert.equal(getAddress(a.address), getAddress(registryAddress(artifact.bytecode as Hex)));
    assert.ok(a.txHash !== null && a.blockNumber !== null);
  });

  it("a second deployment on the same chain sends nothing", async () => {
    const { deploy } = await freshDeployment();
    const first = await deploy();
    const second = await deploy();
    assert.equal(second.address, first.address);
    assert.equal(second.txHash, null);
  });

  it("the deployed code is the compiled runtime bytecode, and the registry works", async () => {
    const { viem, deploy } = await freshDeployment();
    const record = await deploy();
    assert.equal(record.runtimeBytecodeHash, keccak256(artifact.deployedBytecode as Hex));
    assert.equal(record.initCodeHash, keccak256(artifact.bytecode as Hex));
    const reg = await viem.getContractAt("CoaRegistry", record.address);
    assert.equal(await reg.read.VERSION(), 1);
    assert.equal(await reg.read.issuerCount(), 0n);
  });
});
