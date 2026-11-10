import { defineConfig } from "vitest/config";

// Runs every workspace project's Vitest tests from the root, e.g. `pnpm vitest`.
// Each package's `test` script runs its own project; this file exists for watch mode.
export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*"],
  },
});
