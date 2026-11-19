import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  // The tests run the agent against the API's app, which loads the AWS SDK; as in the worker's
  // tests, "module" is left out so its packages resolve to the files they ship.
  ssr: {
    resolve: { conditions: ["source", ...defaultServerConditions.filter((c) => c !== "module")] },
  },
  test: { name: "@vcoa/agent", testTimeout: 60_000, ...results("@vcoa/agent") },
});
