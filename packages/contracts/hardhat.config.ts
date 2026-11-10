import hardhatNetworkHelpers from "@nomicfoundation/hardhat-network-helpers";
import hardhatNodeTestRunner from "@nomicfoundation/hardhat-node-test-runner";
import hardhatViem from "@nomicfoundation/hardhat-viem";
import hardhatViemAssertions from "@nomicfoundation/hardhat-viem-assertions";
import { defineConfig } from "hardhat/config";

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
const EVM_VERSION = "osaka";

export default defineConfig({
  plugins: [hardhatViem, hardhatViemAssertions, hardhatNetworkHelpers, hardhatNodeTestRunner],
  solidity: {
    version: "0.8.38",
    settings: {
      evmVersion: EVM_VERSION,
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    default: { type: "edr-simulated", chainType: "l1", hardfork: EVM_VERSION },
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
