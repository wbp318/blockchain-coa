import { type Database, openDatabase, rateLimits } from "@vcoa/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DatabaseRateLimiter, RateLimiter, rateLimitStoreFromEnv } from "../src/rate-limit.ts";

let db: Database;
beforeAll(async () => {
  db = await openDatabase();
}, 120_000);
afterAll(async () => {
  await db.close();
});

/** A clock the test moves. */
function clock(start = "2026-12-19T12:00:00Z") {
  let t = Date.parse(start);
  return { now: () => new Date(t), advance: (s: number) => (t += s * 1000) };
}

describe("request limits kept in the database", () => {
  test("two API instances share one count; the same answers as the in-memory limiter", async () => {
    const c = clock();
    const a = new DatabaseRateLimiter(db, "t1", 3, 60, c.now);
    const b = new DatabaseRateLimiter(db, "t1", 3, 60, c.now);
    const memory = new RateLimiter(3, 60, c.now);
    for (const who of [a, b, a]) {
      expect(await who.hit("client")).toBeUndefined();
      expect(memory.hit("client")).toBeUndefined();
    }
    // The fourth, from either instance, is refused, with the time left.
    expect(await b.hit("client")).toBe(60);
    expect(memory.hit("client")).toBe(60);
    expect(await a.blocked("client")).toBe(60);
    expect(memory.blocked("client")).toBe(60);
    c.advance(45);
    expect(await a.hit("client")).toBe(15);
    expect(memory.hit("client")).toBe(15);
    // Another key, and another limiter on the same key, are not affected.
    expect(await a.hit("other")).toBeUndefined();
    expect(await new DatabaseRateLimiter(db, "t2", 3, 60, c.now).hit("client")).toBeUndefined();
    // The window ends: counting starts again.
    c.advance(15);
    expect(await a.blocked("client")).toBeUndefined();
    expect(await b.hit("client")).toBeUndefined();
    expect(await a.blocked("client")).toBeUndefined();
  });

  test("blocked() does not count; it answers only once the allowance is used", async () => {
    const c = clock();
    const l = new DatabaseRateLimiter(db, "t3", 2, 60, c.now);
    expect(await l.blocked("k")).toBeUndefined();
    await l.hit("k");
    expect(await l.blocked("k")).toBeUndefined();
    await l.hit("k");
    expect(await l.blocked("k")).toBe(60);
    // Looking again does not push the count past the limit or move the window.
    c.advance(10);
    expect(await l.blocked("k")).toBe(50);
  });

  test("the table holds a hash, not the address or the account", async () => {
    const c = clock();
    await new DatabaseRateLimiter(db, "t4", 5, 60, c.now).hit("203.0.113.7");
    const rows = await db.asSystem((tx) => tx.select().from(rateLimits));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.key).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("203.0.113.7");
  });
});

describe("RATE_LIMIT_STORE", () => {
  test("memory by default, database on request, anything else refused", () => {
    expect(rateLimitStoreFromEnv({})).toBe("memory");
    expect(rateLimitStoreFromEnv({ RATE_LIMIT_STORE: "" })).toBe("memory");
    expect(rateLimitStoreFromEnv({ RATE_LIMIT_STORE: "memory" })).toBe("memory");
    expect(rateLimitStoreFromEnv({ RATE_LIMIT_STORE: "database" })).toBe("database");
    expect(() => rateLimitStoreFromEnv({ RATE_LIMIT_STORE: "redis" })).toThrow(/memory.*database/);
  });
});
