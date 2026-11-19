import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  // Core's tests are CPU-bound cryptography (BLS, Merkle property tests); when every package
  // tests at once, the default 5 s limit is too tight.
  test: { name: "@vcoa/core", testTimeout: 30_000, ...results("@vcoa/core") },
});
