import { expect, test } from "vitest";
import { health } from "../src/index.ts";

test("health reports ok", () => {
  expect(health()).toEqual({ ok: true, protocol: 1 });
});
