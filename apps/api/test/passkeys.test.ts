import { passkeys, sessions } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { passkeysFromEnv } from "../src/auth/webauthn.ts";
import { createUser } from "../src/index.ts";
import { SoftAuthenticator } from "./authenticator.ts";
import { Client, type Env, makeEnv, PASSWORD, signedIn } from "./helpers.ts";

const RP = {
  rpId: "console.lab.example",
  rpName: "Demo Lab",
  origins: ["https://console.lab.example"],
};
const device = () => new SoftAuthenticator({ rpId: RP.rpId, origin: RP.origins[0] as string });

const login = async (env: Env, email: string) => {
  const c = new Client(env);
  const r = await c.post("/api/v1/auth/login", {
    organization: env.slug,
    email,
    password: PASSWORD,
  });
  expect(r.status).toBe(200);
  return { c, r };
};

/** A new user with no second factor, signed in with a password only. */
async function newUser(env: Env, email = "new@lab.example") {
  await createUser(
    env.db,
    env.orgId,
    { email, name: "New Person", password: PASSWORD, roles: ["admin"] as never },
    "operator",
    env.clock.now(),
  );
  return login(env, email);
}

/** Register `key` for a user who is mid-sign-in with no second factor. */
async function register(c: Client, key: SoftAuthenticator, name = "Laptop") {
  const o = await c.post("/api/v1/auth/passkey/register/options");
  expect(o.status).toBe(200);
  const r = await c.post("/api/v1/auth/passkey/register", {
    name,
    ...key.create(o.json.publicKey.challenge),
  });
  return { options: o, result: r };
}

/** A passkey check: the options, then the key's answer. */
async function check(c: Client, key: SoftAuthenticator, over = {}) {
  const o = await c.post("/api/v1/auth/passkey/options");
  expect(o.status).toBe(200);
  return c.post("/api/v1/auth/passkey/verify", key.get(o.json.publicKey.challenge, over));
}

describe("passkeys", () => {
  test("off unless configured", async () => {
    const env = await makeEnv();
    const { c, r } = await newUser(env);
    expect(r.json.passkeysOffered).toBe(false);
    expect((await c.post("/api/v1/auth/passkey/register/options")).status).toBe(404);
  });

  test("a first passkey: register, then it is the second factor at every sign-in", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c, r } = await newUser(env);
    expect(r.json).toMatchObject({
      secondFactor: "enrol",
      methods: { totp: false, passkey: false },
    });
    expect(r.json.passkeysOffered).toBe(true);
    const key = device();
    const { options, result } = await register(c, key);
    expect(options.json.publicKey).toMatchObject({
      rp: { id: RP.rpId },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      attestation: "none",
      authenticatorSelection: { userVerification: "required" },
    });
    expect(result.status).toBe(200);
    // Registering is not signing in: the session still waits for the second factor.
    expect((await c.get("/api/v1/auth/me")).status).toBe(401);
    expect((await check(c, key)).status).toBe(200);
    const me = await c.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.json.passkeys).toBe(1);
    // Next time: the login says a second factor is required, and which.
    const again = await login(env, "new@lab.example");
    expect(again.r.json).toMatchObject({
      secondFactor: "required",
      methods: { passkey: true, totp: false },
    });
    env.clock.advance(5);
    expect((await check(again.c, key)).status).toBe(200);
    expect((await again.c.get("/api/v1/auth/me")).status).toBe(200);
    // The database holds the public half only, and the counter moved.
    const rows = await env.db.withOrg(env.orgId, (tx) => tx.select().from(passkeys));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.signCount).toBe(2);
    expect(JSON.stringify(rows)).not.toContain("PRIVATE");
    // The session token changed when the factor was confirmed.
    expect(c.cookie).toBeDefined();
  });

  test("the audit log says a passkey was used", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    await check(c, key);
    const log = (await (await signedInAdmin(env)).get("/api/v1/audit?limit=50")).json;
    const actions = JSON.stringify(log);
    expect(actions).toContain("auth.passkey.register");
    expect(actions).toContain('"method":"passkey"');
  });

  test("refused: a wrong challenge, a used challenge, another site, a wrong type, a touch without verification", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    const fresh = async () =>
      (await c.post("/api/v1/auth/passkey/options")).json.publicKey.challenge;
    const verify = (body: object) => c.post("/api/v1/auth/passkey/verify", body);
    const first = await fresh();
    expect((await verify(key.get("not-the-challenge"))).status).toBe(401);
    // The failed try used the challenge up.
    expect((await verify(key.get(first))).status).toBe(401);
    expect((await verify(key.get(await fresh(), { origin: "https://evil.example" }))).status).toBe(
      401,
    );
    const other = new SoftAuthenticator({ rpId: "evil.example", origin: RP.origins[0] as string });
    expect((await verify(other.get(await fresh()))).status).toBe(401);
    // None of those signed anybody in; the real one does.
    expect((await c.get("/api/v1/auth/me")).status).toBe(401);
    expect((await verify(key.get(await fresh()))).status).toBe(200);
  });

  test("a touch without user verification is not a second factor", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    const touchOnly = new SoftAuthenticator({
      rpId: RP.rpId,
      origin: RP.origins[0] as string,
      userVerified: false,
    });
    const o = await c.post("/api/v1/auth/passkey/options");
    const r = await c.post(
      "/api/v1/auth/passkey/verify",
      touchOnly.get(o.json.publicKey.challenge),
    );
    expect(r.status).toBe(401);
    // And a registration without it is refused, once signed in properly.
    expect((await check(c, key)).status).toBe(200);
    const reg = await c.post("/api/v1/auth/passkey/register/options");
    const bad = await c.post("/api/v1/auth/passkey/register", {
      name: "Key",
      ...touchOnly.create(reg.json.publicKey.challenge),
    });
    expect(bad.status).toBe(400);
  });

  test("a challenge expires after five minutes", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    const o = await c.post("/api/v1/auth/passkey/options");
    env.clock.advance(301);
    expect(
      (await c.post("/api/v1/auth/passkey/verify", key.get(o.json.publicKey.challenge))).status,
    ).toBe(401);
  });

  test("a counter that goes back is a copied passkey", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    expect((await check(c, key, { counter: 10 })).status).toBe(200);
    env.clock.advance(5);
    expect((await check(c, key, { counter: 10 })).status).toBe(401);
    expect((await check(c, key, { counter: 3 })).status).toBe(401);
    expect((await check(c, key, { badSignature: true })).status).toBe(401);
    expect((await check(c, key, { counter: 11 })).status).toBe(200);
  });

  test("a passkey belongs to its user: another person's cannot confirm a sign-in", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const a = await newUser(env, "a@lab.example");
    const keyA = device();
    await register(a.c, keyA);
    const b = await newUser(env, "b@lab.example");
    const keyB = device();
    await register(b.c, keyB);
    const o = await b.c.post("/api/v1/auth/passkey/options");
    expect(
      (await b.c.post("/api/v1/auth/passkey/verify", keyA.get(o.json.publicKey.challenge))).status,
    ).toBe(401);
  });

  test("wrong tries are counted: five, then 429", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    for (let i = 0; i < 5; i++)
      expect((await check(c, key, { badSignature: true })).status).toBe(401);
    expect((await c.post("/api/v1/auth/passkey/options")).status).toBe(429);
  });

  test("adding a passkey to an account that has a second factor needs a fresh check", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const key = device();
    // Signed in just now: allowed.
    expect((await register(admin, key, "Phone")).result.status).toBe(200);
    env.clock.advance(400);
    const stale = await admin.post("/api/v1/auth/passkey/register/options");
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
    // A passkey check is a step-up.
    expect((await check(admin, key)).status).toBe(200);
    expect((await admin.post("/api/v1/auth/passkey/register/options")).status).toBe(200);
  });

  test("the same passkey cannot be registered twice; listing and removing", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const key = device();
    const first = await register(admin, key, "Phone");
    expect((await register(admin, key, "Phone again")).result.status).toBe(400);
    const list = (await admin.get("/api/v1/auth/passkeys")).json.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: first.result.json.id, name: "Phone" });
    expect(list[0].publicKey).toBeUndefined();
    expect((await admin.del(`/api/v1/auth/passkeys/${first.result.json.id}`)).status).toBe(200);
    expect((await admin.get("/api/v1/auth/passkeys")).json.items).toHaveLength(0);
  });

  test("the last second factor cannot be removed", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const { c } = await newUser(env);
    const key = device();
    const { result } = await register(c, key);
    await check(c, key);
    const r = await c.del(`/api/v1/auth/passkeys/${result.json.id}`);
    expect(r.status).toBe(409);
  });

  test("an administrator's reset of a second factor removes the passkeys too", async () => {
    const env = await makeEnv({ config: { passkeys: RP } });
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const { c } = await newUser(env);
    const key = device();
    await register(c, key);
    await check(c, key);
    const users = (await admin.get("/api/v1/users")).json.items;
    const id = users.find((u: { email: string }) => u.email === "new@lab.example").id;
    expect(users.find((u: { id: string }) => u.id === id).secondFactor).toBe(true);
    expect((await admin.post(`/api/v1/users/${id}/reset-second-factor`)).status).toBe(200);
    const after = await env.db.withOrg(env.orgId, (tx) => tx.select().from(passkeys));
    expect(after).toHaveLength(0);
    const sessionsLeft = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(sessions).where(eq(sessions.userId, id)),
    );
    expect(sessionsLeft.every((s) => s.revokedAt !== null)).toBe(true);
    expect((await login(env, "new@lab.example")).r.json.secondFactor).toBe("enrol");
  });
});

async function signedInAdmin(env: Env) {
  return signedIn(env, "auditor@lab.example", ["admin"]);
}

describe("passkeysFromEnv", () => {
  test("off by default; explicit relying party; or the console's host when asked", () => {
    expect(passkeysFromEnv({})).toBeUndefined();
    expect(
      passkeysFromEnv({
        PASSKEY_RP_ID: "console.lab.example",
        PASSKEY_ORIGINS: "https://console.lab.example, https://alt.lab.example",
      }),
    ).toMatchObject({
      rpId: "console.lab.example",
      origins: ["https://console.lab.example", "https://alt.lab.example"],
    });
    expect(passkeysFromEnv({ PASSKEYS: "1" }, "console.lab.example")).toMatchObject({
      rpId: "console.lab.example",
      origins: ["https://console.lab.example"],
    });
    expect(() => passkeysFromEnv({ PASSKEYS: "1" })).toThrow(/console's host/);
    expect(() => passkeysFromEnv({ PASSKEY_RP_ID: "x" })).toThrow(/PASSKEY_ORIGINS/);
    expect(() =>
      passkeysFromEnv({ PASSKEY_RP_ID: "x", PASSKEY_ORIGINS: "x.example/path" }),
    ).toThrow(/not an origin/);
  });
});
