// Every action the services write to the audit log has words on the dashboard and in the audit
// log's page (spec 9.6), and every word there names an action some service writes.
import { describe, expect, test } from "vitest";
import { ACTIONS } from "../src/pages/dashboard.tsx";

const sources = import.meta.glob(
  ["../../api/src/**/*.ts", "../../worker/src/**/*.ts", "../../../packages/db/src/**/*.ts"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

// `action: "a.b"`, or a choice of them on the same line (`action: fix ? "a.b" : "a.c"`).
const written = new Set(
  Object.values(sources).flatMap((text) =>
    [...text.matchAll(/\baction: ([^,\n]*)/g)].flatMap((m) =>
      [...(m[1] as string).matchAll(/"([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)"/g)].map(
        (q) => q[1] as string,
      ),
    ),
  ),
);

describe("the audit log's actions in words", () => {
  test("each action written has words, and each word an action", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(written.size).toBeGreaterThan(40);
    expect([...written].filter((a) => ACTIONS[a] === undefined).sort()).toEqual([]);
    expect(
      Object.keys(ACTIONS)
        .filter((a) => !written.has(a))
        .sort(),
    ).toEqual([]);
  });
});
