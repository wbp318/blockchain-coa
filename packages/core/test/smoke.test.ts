import { expect, test } from "vitest";
import { PROTOCOL_VERSION } from "../src/index.ts";

test("exports the protocol version", () => {
  expect(PROTOCOL_VERSION).toBe(1);
});
