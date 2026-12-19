import { sessions } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { makeEnv, secondFactor, signedIn } from "./helpers.ts";

const HOUR = 3600;

describe("a session can be extended (spec 9.1)", () => {
  test("/me says when the session ends; extending moves it to sessionHours from now", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    const start = env.clock.now().getTime();
    const before = (await c.get("/api/v1/auth/me")).json.sessionExpiresAt as string;
    // Signed in 30 s ago (the second-factor helper moved the clock): 12 h from then.
    expect(Date.parse(before)).toBeLessThanOrEqual(start + 12 * HOUR * 1000);
    env.clock.advance(10 * HOUR);
    await secondFactor(env, c);
    const r = await c.post("/api/v1/auth/session/extend");
    expect(r.status).toBe(200);
    expect(Date.parse(r.json.expiresAt)).toBe(env.clock.now().getTime() + 12 * HOUR * 1000);
    const after = (await c.get("/api/v1/auth/me")).json.sessionExpiresAt as string;
    expect(after).toBe(r.json.expiresAt);
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));
  });

  test("never past the session's longest life (24 hours from sign-in); then it says so", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    const [row] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(sessions));
    const latest = (row?.createdAt.getTime() ?? 0) + 24 * HOUR * 1000;
    env.clock.advance(11 * HOUR);
    await secondFactor(env, c);
    const first = await c.post("/api/v1/auth/session/extend");
    expect(first.status).toBe(200);
    env.clock.advance(11 * HOUR);
    await secondFactor(env, c);
    const second = await c.post("/api/v1/auth/session/extend");
    expect(second.status).toBe(200);
    expect(Date.parse(second.json.expiresAt)).toBe(latest);
    // Nothing more to give.
    const third = await c.post("/api/v1/auth/session/extend");
    expect(third.status).toBe(409);
    expect(third.json.latest).toBe(new Date(latest).toISOString());
  });

  test("needs a fresh second factor, and a session that has ended cannot be extended", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    env.clock.advance(400);
    const stale = await c.post("/api/v1/auth/session/extend");
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
    env.clock.advance(13 * HOUR);
    expect((await c.post("/api/v1/auth/session/extend")).status).toBe(401);
  });

  test("the audit log records it", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    env.clock.advance(HOUR);
    await secondFactor(env, c);
    await c.post("/api/v1/auth/session/extend");
    expect(JSON.stringify((await c.get("/api/v1/audit?limit=20")).json)).toContain(
      "auth.session.extend",
    );
  });

  test("a session row is the only thing that changes", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    env.clock.advance(HOUR);
    await secondFactor(env, c);
    const [a] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(sessions));
    await c.post("/api/v1/auth/session/extend");
    const [b] = await env.db.withOrg(env.orgId, (tx) =>
      tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, a?.id ?? "")),
    );
    expect(b?.tokenHash).toBe(a?.tokenHash);
    expect(b?.createdAt).toEqual(a?.createdAt);
  });
});
