import { expect, test } from "vitest";
import { DB_PACKAGE } from "../src/index.ts";

test("package loads", () => {
  expect(DB_PACKAGE).toBe("@vcoa/db");
});
