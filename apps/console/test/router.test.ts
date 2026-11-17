import { describe, expect, test } from "vitest";
import { parseRoute, sectionOf } from "../src/router.ts";

const ID = "01KA0000000000000000000000";

describe("routes", () => {
  test("every page, and anything else is missing", () => {
    expect(parseRoute("/")).toEqual({ name: "dashboard" });
    expect(parseRoute("/intakes")).toEqual({ name: "intakes" });
    expect(parseRoute("/intakes/")).toEqual({ name: "intakes" });
    expect(parseRoute("/intakes/new")).toEqual({ name: "intake-new" });
    expect(parseRoute(`/intakes/${ID}`)).toEqual({ name: "intake", id: ID });
    expect(parseRoute("/coas")).toEqual({ name: "coas" });
    expect(parseRoute("/coas/new")).toEqual({ name: "coa-new" });
    expect(parseRoute(`/coas/${ID}`)).toEqual({ name: "coa", id: ID });
    expect(parseRoute("/evidence")).toEqual({ name: "evidence" });
    expect(parseRoute(`/evidence/${"ab".repeat(32)}`)).toEqual({
      name: "evidence-leaf",
      hash: "ab".repeat(32),
    });
    expect(parseRoute(`/evidence/${"AB".repeat(32)}`)).toEqual({ name: "missing" });
    expect(parseRoute("/evidence/abc")).toEqual({ name: "missing" });
    expect(parseRoute("/audit")).toEqual({ name: "audit" });
    expect(parseRoute("/settings")).toEqual({ name: "settings", tab: "lab" });
    expect(parseRoute("/settings/users")).toEqual({ name: "settings", tab: "users" });
    expect(parseRoute("/coas/not-an-id")).toEqual({ name: "missing" });
    expect(parseRoute(`/coas/${ID}/more`)).toEqual({ name: "missing" });
    expect(parseRoute("/elsewhere")).toEqual({ name: "missing" });
    expect(parseRoute("/coas/%E0%A4%A")).toEqual({ name: "missing" });
  });

  test("the section each page belongs to", () => {
    expect(sectionOf({ name: "intake", id: ID })).toBe("intakes");
    expect(sectionOf({ name: "coa-new" })).toBe("coas");
    expect(sectionOf({ name: "evidence-leaf", hash: "ab".repeat(32) })).toBe("evidence");
    expect(sectionOf({ name: "settings", tab: "users" })).toBe("settings");
    expect(sectionOf({ name: "missing" })).toBeUndefined();
  });
});
