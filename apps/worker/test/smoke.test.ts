import { expect, test } from "vitest";
import { WORKER_PACKAGE } from "../src/index.ts";

test("package loads", () => {
  expect(WORKER_PACKAGE).toBe("@vcoa/worker");
});
