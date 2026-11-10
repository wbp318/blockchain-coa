import { expect, test } from "vitest";
import { versionText } from "../src/index.ts";

test("version text names the protocol", () => {
  expect(versionText()).toBe("coa-verify 0.0.0 (protocol v1)");
});
