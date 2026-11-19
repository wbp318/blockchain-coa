import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  ssr: {
    resolve: { conditions: ["source", ...defaultServerConditions.filter((c) => c !== "module")] },
  },
  test: {
    name: "@vcoa/soak",
    testTimeout: 120_000,
    hookTimeout: 180_000,
    ...results("@vcoa/soak"),
  },
});
