import { expect, test } from "vitest";
import { CHAIN_PACKAGE, CHAIN_PROTOCOL_VERSION } from "../src/index.ts";

test("package loads and links to core", () => {
  expect(CHAIN_PACKAGE).toBe("@vcoa/chain");
  expect(CHAIN_PROTOCOL_VERSION).toBe(1);
});
