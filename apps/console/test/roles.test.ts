// Roles: each role sees the sections of its work, and may do what the API allows it.
import { describe, expect, test } from "vitest";
import { can, sectionsFor } from "../src/roles.ts";

const ids = (roles: string[]) => sectionsFor(roles).map((s) => s.id);

describe("roles", () => {
  test("navigation by role", () => {
    expect(ids(["receiver"])).toEqual(["dashboard", "intakes"]);
    expect(ids(["publisher"])).toEqual(["dashboard", "intakes", "coas", "evidence"]);
    expect(ids(["approver"])).toEqual(["dashboard", "intakes", "coas", "evidence"]);
    expect(ids(["auditor"])).toEqual(["dashboard", "intakes", "coas", "evidence", "audit"]);
    expect(ids(["admin"])).toEqual(["dashboard", "audit", "settings"]);
    expect(ids(["receiver", "admin"])).toEqual(["dashboard", "intakes", "audit", "settings"]);
    expect(ids([])).toEqual(["dashboard"]);
  });

  test("what a set of roles may do", () => {
    expect(can(["receiver"], "intake:write")).toBe(true);
    expect(can(["receiver"], "coa:write")).toBe(false);
    expect(can(["publisher", "approver"], "coa:publish")).toBe(true);
    expect(can(["auditor"], "admin")).toBe(false);
    expect(can(["nonsense"], "read")).toBe(false);
  });
});
