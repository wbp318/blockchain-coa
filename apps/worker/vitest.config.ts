import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  ssr: {
    resolve: { conditions: ["source", ...defaultServerConditions.filter((c) => c !== "module")] },
  },
  // A local Hardhat node per file; its tests share it, so they run in order.
  test: {
    name: "@vcoa/worker",
    testTimeout: 60_000,
    hookTimeout: 120_000,
    ...results("@vcoa/worker"),
  },
});
