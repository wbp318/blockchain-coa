import { defineProject } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";

export default defineProject({
  ...shared,
  test: { name: "@vcoa/chain", ...results("@vcoa/chain") },
});
