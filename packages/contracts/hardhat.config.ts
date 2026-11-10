import hardhatNetworkHelpers from "@nomicfoundation/hardhat-network-helpers";
import hardhatNodeTestRunner from "@nomicfoundation/hardhat-node-test-runner";
import hardhatViem from "@nomicfoundation/hardhat-viem";
import hardhatViemAssertions from "@nomicfoundation/hardhat-viem-assertions";
import { configVariable, defineConfig } from "hardhat/config";
import type { HttpNetworkUserConfig } from "hardhat/types/config";

/**
 * EVM version: osaka, the newest that both target chains support (spec 7.6).
 * - Ethereum mainnet: Osaka since the Fusaka upgrade, 2025-12-03.
 * - Base: Osaka execution-layer changes (EIP-7823, 7825, 7883, 7939 CLZ, 7951) since the Azul
 *   upgrade, Base Sepolia 2026-04-20, Base mainnet 2026-05-28. Later Base upgrades (Beryl,
 *   Cobalt, Denim) list no EVM change. Checked 2026-11-10 against
 *   https://docs.base.org/upgrades/overview and
 *   https://docs.base.org/base-chain/specs/upgrades/azul/overview
 * Re-check both before any production deployment (P11.3).
 */
export const EVM_VERSION = "osaka";
export const SOLC_VERSION = "0.8.38";
export const OPTIMIZER_RUNS = 200;

/** A public network: RPC URL and deployer key come from config variables, never the repo. */
const remote = (rpcVariable: string): HttpNetworkUserConfig => ({
  type: "http",
  chainType: "l1",
  url: configVariable(rpcVariable),
  accounts: [configVariable("DEPLOYER_PRIVATE_KEY")],
});

export default defineConfig({
  plugins: [hardhatViem, hardhatViemAssertions, hardhatNetworkHelpers, hardhatNodeTestRunner],
  solidity: {
    version: SOLC_VERSION,
    settings: {
      evmVersion: EVM_VERSION,
      optimizer: { enabled: true, runs: OPTIMIZER_RUNS },
    },
  },
  networks: {
    default: { type: "edr-simulated", chainType: "l1", hardfork: EVM_VERSION },
    // Deployment targets (plan P2.6). Deploying to any of these is an owner step (Phase 8, 11).
    baseSepolia: remote("BASE_SEPOLIA_RPC_URL"),
    sepolia: remote("SEPOLIA_RPC_URL"),
    base: remote("BASE_RPC_URL"),
    mainnet: remote("MAINNET_RPC_URL"),
  },
  test: {
    solidity: {
      // CI defaults. For a long run: INVARIANT_RUNS=2000 INVARIANT_DEPTH=200 FUZZ_RUNS=20000
      fuzz: { runs: Number(process.env["FUZZ_RUNS"] ?? 1000) },
      invariant: {
        runs: Number(process.env["INVARIANT_RUNS"] ?? 64),
        depth: Number(process.env["INVARIANT_DEPTH"] ?? 60),
        failOnRevert: false,
      },
    },
  },
});
