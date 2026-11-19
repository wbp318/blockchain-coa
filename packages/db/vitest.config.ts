import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  ssr: {
    resolve: {
      // As Node resolves: without the bundler-only "module" condition, which would select the
      // AWS SDK's dist-es build (extensionless imports that Node cannot load).
      conditions: ["source", ...defaultServerConditions.filter((c) => c !== "module")],
    },
  },
  // PGlite compiles its WebAssembly on a cold start, slowly on CI runners: the hook that opens
  // the database and applies every migration gets the time too (it once took over 10 s there).
  test: { name: "@vcoa/db", testTimeout: 30_000, hookTimeout: 60_000, ...results("@vcoa/db") },
});
