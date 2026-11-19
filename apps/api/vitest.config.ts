import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  ssr: {
    resolve: { conditions: ["source", ...defaultServerConditions.filter((c) => c !== "module")] },
  },
  // PGlite's cold start, and scrypt at production cost, are slow on CI runners.
  test: { name: "@vcoa/api", testTimeout: 30_000, ...results("@vcoa/api") },
});
