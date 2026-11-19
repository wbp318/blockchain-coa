// Administration for the console's settings (plan P6.6): users with their roles and second-factor
// state, changing roles or disabling a user with a fresh code, and API keys listed without their
// secrets. An administrator cannot lock themselves, or the lab, out.
import { auditLog } from "@vcoa/db";
import { desc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { Client, type Env, makeEnv, PASSWORD, secondFactor, signedIn } from "./helpers.ts";

const lastAudit = async (env: Env) =>
  (
    await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1),
    )
  )[0];

describe("users", () => {
  test("listed with roles and whether a second factor is set up; administrators only", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    await admin.post("/api/v1/users", {
      email: "new@lab.example",
      name: "New Person",
      password: PASSWORD,
      roles: ["receiver", "publisher"],
    });
    const list = (await admin.get("/api/v1/users")).json.items;
    expect(list.map((u: { email: string }) => u.email)).toEqual([
      "admin@lab.example",
      "new@lab.example",
    ]);
    expect(list[1]).toMatchObject({
      name: "New Person",
      roles: ["receiver", "publisher"],
      secondFactor: false,
      disabledAt: null,
    });
    expect(list[0].secondFactor).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/password|totp/i);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    expect((await rx.get("/api/v1/users")).status).toBe(403);
  });

  test("roles changed and a user disabled, with a fresh code; the disabled user's session ends", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const id = (await pub.get("/api/v1/auth/me")).json.userId as string;

    const changed = await admin.req("PATCH", `/api/v1/users/${id}`, {
      roles: ["publisher", "approver"],
    });
    expect(changed.status).toBe(200);
    expect((await pub.get("/api/v1/auth/me")).json.roles).toEqual(["publisher", "approver"]);
    expect(await lastAudit(env)).toMatchObject({
      action: "user.update",
      subject: `user:${id}`,
      data: { roles: ["publisher", "approver"] },
    });

    // A fresh code is needed.
    env.clock.advance(301);
    const stale = await admin.req("PATCH", `/api/v1/users/${id}`, { disabled: true });
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
    env.clock.advance(-301);

    expect((await admin.req("PATCH", `/api/v1/users/${id}`, { disabled: true })).status).toBe(200);
    expect((await pub.get("/api/v1/auth/me")).status).toBe(401);
    const again = new Client(env);
    const login = await again.post("/api/v1/auth/login", {
      organization: "demo-lab",
      email: "pub@lab.example",
      password: PASSWORD,
    });
    expect(login.status).toBe(401);
    // And back.
    expect((await admin.req("PATCH", `/api/v1/users/${id}`, { disabled: false })).status).toBe(200);
    expect(
      (await admin.get("/api/v1/users")).json.items.find((u: { id: string }) => u.id === id)
        .disabledAt,
    ).toBeNull();
  });

  test("an administrator cannot remove their own admin role, nor disable themselves", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const me = (await admin.get("/api/v1/auth/me")).json.userId as string;
    const own = await admin.req("PATCH", `/api/v1/users/${me}`, { roles: ["auditor"] });
    expect(own.status).toBe(409);
    expect((await admin.req("PATCH", `/api/v1/users/${me}`, { disabled: true })).status).toBe(409);
    // Another administrator may.
    const other = await signedIn(env, "admin2@lab.example", ["admin"]);
    expect((await other.req("PATCH", `/api/v1/users/${me}`, { roles: ["auditor"] })).status).toBe(
      200,
    );
    expect((await admin.req("PATCH", "/api/v1/users/not-a-user", { disabled: true })).status).toBe(
      403,
    );
    expect(
      (
        await other.req("PATCH", "/api/v1/users/00000000-0000-4000-8000-000000000000", {
          disabled: true,
        })
      ).status,
    ).toBe(404);
    expect((await other.req("PATCH", `/api/v1/users/${me}`, { roles: [] })).status).toBe(400);
  });

  test("a forgotten password: an admin sets a new one, and the user's sessions end", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const id = (await pub.get("/api/v1/auth/me")).json.userId as string;
    const me = (await admin.get("/api/v1/auth/me")).json.userId as string;
    const fresh = "the-new-password-9";

    // Not their own (that is changed from their account), not too short, not by a non-admin.
    expect(
      (await admin.post(`/api/v1/users/${me}/reset-password`, { password: fresh })).status,
    ).toBe(409);
    expect(
      (await admin.post(`/api/v1/users/${id}/reset-password`, { password: "short" })).status,
    ).toBe(400);
    expect((await pub.post(`/api/v1/users/${id}/reset-password`, { password: fresh })).status).toBe(
      403,
    );

    expect(
      (await admin.post(`/api/v1/users/${id}/reset-password`, { password: fresh })).status,
    ).toBe(200);
    expect(await lastAudit(env)).toMatchObject({
      action: "user.password.reset",
      subject: `user:${id}`,
    });
    expect(JSON.stringify(await lastAudit(env))).not.toContain(fresh);
    expect((await pub.get("/api/v1/auth/me")).status).toBe(401);
    const sign = (password: string) =>
      new Client(env).post("/api/v1/auth/login", {
        organization: "demo-lab",
        email: "pub@lab.example",
        password,
      });
    expect((await sign(PASSWORD)).status).toBe(401);
    expect((await sign(fresh)).json.secondFactor).toBe("required");
  });

  test("a lost authenticator: an admin resets the user's second factor, and they set it up again", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const id = (await pub.get("/api/v1/auth/me")).json.userId as string;

    // Not their own: that would end the session making the change. Nor by a non-admin.
    const me = (await admin.get("/api/v1/auth/me")).json.userId as string;
    expect((await admin.post(`/api/v1/users/${me}/reset-second-factor`)).status).toBe(409);
    expect((await pub.post(`/api/v1/users/${id}/reset-second-factor`)).status).toBe(403);
    // A fresh code is needed.
    env.clock.advance(301);
    const stale = await admin.post(`/api/v1/users/${id}/reset-second-factor`);
    expect(stale.json.stepUp).toBe(true);
    env.clock.advance(-301);

    expect((await admin.post(`/api/v1/users/${id}/reset-second-factor`)).status).toBe(200);
    expect(await lastAudit(env)).toMatchObject({
      action: "user.second-factor.reset",
      subject: `user:${id}`,
    });
    // Their session has ended, and the list shows no second factor.
    expect((await pub.get("/api/v1/auth/me")).status).toBe(401);
    const listed = (await admin.get("/api/v1/users")).json.items.find(
      (u: { id: string }) => u.id === id,
    );
    expect(listed.secondFactor).toBe(false);
    // With the password they are asked to set up a new one, which then works.
    const again = new Client(env) as Client & { secret: string };
    const login = await again.post("/api/v1/auth/login", {
      organization: "demo-lab",
      email: "pub@lab.example",
      password: PASSWORD,
    });
    expect(login.json.secondFactor).toBe("enrol");
    again.secret = (await again.post("/api/v1/auth/totp/enrol")).json.secret;
    expect(again.secret).not.toBe(pub.secret);
    await secondFactor(env, again);
    expect((await again.get("/api/v1/auth/me")).json.email).toBe("pub@lab.example");
  });
});

describe("API keys", () => {
  test("listed without their secret; a revoked key shows when", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const made = (await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["intake:write"] }))
      .json;
    const list = (await admin.get("/api/v1/api-keys")).json.items;
    expect(list).toEqual([
      expect.objectContaining({
        id: made.id,
        name: "LIMS",
        scopes: ["intake:write"],
        lastUsedAt: null,
        revokedAt: null,
      }),
    ]);
    expect(JSON.stringify(list)).not.toContain(made.key);
    expect(JSON.stringify(list)).not.toMatch(/hash/i);
    await admin.del(`/api/v1/api-keys/${made.id}`);
    expect((await admin.get("/api/v1/api-keys")).json.items[0].revokedAt).not.toBeNull();
  });
});
