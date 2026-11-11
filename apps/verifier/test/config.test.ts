// The lab's accent colour from /verifier.json: used only when it is exactly #rrggbb, so nothing
// else from the configuration ever reaches the page's CSS.
import { describe, expect, test } from "vitest";
import { accentColor } from "../src/config.ts";

describe("accent colour", () => {
  test("exactly #rrggbb, or nothing", () => {
    expect(accentColor({ branding: { accentColor: "#0b6b2e" } })).toBe("#0b6b2e");
    expect(accentColor({ branding: { accentColor: "#0B6B2E" } })).toBe("#0B6B2E");
    expect(accentColor({})).toBeUndefined();
    for (const bad of ["red", "#0b6b2", "#0b6b2e;background:url(x)", "#gggggg", "", 42]) {
      expect(accentColor({ branding: { accentColor: bad as string } })).toBeUndefined();
    }
  });
});
