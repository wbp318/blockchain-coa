// Deploy CoaRegistry deterministically and write deployments/<chainId>.json.
//   pnpm --filter @vcoa/contracts deploy:local
//   hardhat run scripts/deploy.ts --network baseSepolia   (needs DEPLOY_CONFIRM=84532)
// Any chain other than the local network needs DEPLOY_CONFIRM set to its chain id, so a
// deployment cannot happen by accident. Deploying to a public chain is an owner step.
import { writeFileSync } from "node:fs";
import { network } from "hardhat";
import type { Hex } from "viem";
import artifact from "../artifacts/contracts/CoaRegistry.sol/CoaRegistry.json" with {
  type: "json",
};
import { EVM_VERSION, OPTIMIZER_RUNS, SOLC_VERSION } from "../hardhat.config.ts";
import { CHAINS, deployRegistry } from "./deploy-lib.ts";

const { viem } = await network.getOrCreate();
const publicClient = await viem.getPublicClient();
const [walletClient] = await viem.getWalletClients();
if (walletClient === undefined) throw new Error("no deployer account");
const chainId = await publicClient.getChainId();
const local = chainId === 31337;
if (!local && process.env["DEPLOY_CONFIRM"] !== String(chainId)) {
  throw new Error(
    `Refusing to deploy to ${CHAINS[chainId]?.name ?? `chain ${chainId}`}: set DEPLOY_CONFIRM=${chainId} to confirm.`,
  );
}

const record = await deployRegistry({
  publicClient,
  walletClient,
  initCode: artifact.bytecode as Hex,
  compiler: {
    version: SOLC_VERSION,
    evmVersion: EVM_VERSION,
    optimizer: { enabled: true, runs: OPTIMIZER_RUNS },
  },
  ...(local
    ? {
        installProxy: async (rawTx: Hex, fundSigner: () => Promise<void>) => {
          await fundSigner();
          const hash = await publicClient.sendRawTransaction({ serializedTransaction: rawTx });
          await publicClient.waitForTransactionReceipt({ hash });
        },
      }
    : {}),
});

const out = new URL(`../../../deployments/${chainId}.json`, import.meta.url);
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
console.log(
  `${record.chain}: CoaRegistry at ${record.address}${record.txHash ? ` (tx ${record.txHash})` : " (already deployed)"}`,
);
