import { describe, expect, it } from "vitest";
import { isOwnerAuthorized } from "../src/license-guard.ts";

describe("license guard", () => {
  it("refuses when no token is set", () => {
    expect(isOwnerAuthorized({})).toBe(false);
  });
  it("refuses a wrong token", () => {
    expect(isOwnerAuthorized({ VCOA_OWNER_TOKEN: "not-the-owners-token" })).toBe(false);
  });
});
