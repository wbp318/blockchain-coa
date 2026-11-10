import { expect, test } from "vitest";
import { AGENT_PACKAGE } from "../src/index.ts";

test("package loads", () => {
  expect(AGENT_PACKAGE).toBe("@vcoa/agent");
});
