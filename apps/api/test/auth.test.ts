import { users } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  base32Decode,
  base32Encode,
  hashPassword,
  hotp,
  totpAt,
  verifyPassword,
  verifyTotp,
} from "../src/index.ts";
import { Client, makeEnv, PASSWORD, secondFactor, signedIn } from "./helpers.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("TOTP (RFC 6238) and base32 (RFC 4648)", () => {
  // RFC 6238 Appendix B, 8 digits; checked independently with Python's hmac.
  test.each<[number, string, string, string]>([
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ])("T=%d", (t, sha1, sha256, sha512) => {
    expect(totpAt(utf8("12345678901234567890"), t, 8, "sha1")).toBe(sha1);
    expect(totpAt(utf8("12345678901234567890123456789012"), t, 8, "sha256")).toBe(sha256);
    expect(totpAt(utf8(`${"1234567890".repeat(6)}1234`), t, 8, "sha512")).toBe(sha512);
  });

  test("RFC 4226 HOTP values, 6 digits", () => {
    const expected = [
      "755224",
      "287082",
      "359152",
      "969429",
      "338314",
      "254676",
      "287922",
      "162583",
      "399871",
      "520489",
    ];
    for (const [counter, code] of expected.entries()) {
      expect(hotp(utf8("12345678901234567890"), counter)).toBe(code);
    }
  });

  test("base32", () => {
    expect(base32Encode(utf8("foobar"))).toBe("MZXW6YTBOI");
    expect(new TextDecoder().decode(base32Decode("MZXW6YTBOI======"))).toBe("foobar");
  });

  test("verify allows one step of drift and refuses a step already used", () => {
    const secret = utf8("12345678901234567890");
    const now = 1_800_000_000;
    const code = totpAt(secret, now);
    const step = verifyTotp(secret, code, now);
    expect(step).toBe(Math.floor(now / 30));
    expect(verifyTotp(secret, totpAt(secret, now - 30), now)).toBe((step as number) - 1);
    expect(verifyTotp(secret, totpAt(secret, now - 90), now)).toBeUndefined();
    expect(verifyTotp(secret, code, now, step)).toBeUndefined();
    expect(verifyTotp(secret, "12345", now)).toBeUndefined();
  });
});

describe("passwords", () => {
  test("hash and verify; wrong or tampered fails; short refused", async () => {
    const h = await hashPassword(PASSWORD);
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword(PASSWORD, h)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, h)).toBe(false);
    expect(await verifyPassword(PASSWORD, `${h.slice(0, -2)}AA`)).toBe(false);
    expect(await verifyPassword(PASSWORD, "md5$x")).toBe(false);
    await expect(hashPassword("short")).rejects.toThrow();
  });
});

describe("sign-in", () => {
  test("password, then enrol a second factor, then confirm it", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const me = await admin.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ kind: "user", email: "admin@lab.example", roles: ["admin"] });
    // The console names the organization, and its profile decides what the forms ask for.
    expect(me.json.org).toEqual({
      id: env.orgId,
      slug: "demo-lab",
      name: "Demo Lab",
      profile: "generic",
    });
  });

  test("enrolment gives the secret, its otpauth link, and the link as a QR code to scan", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    await admin.post("/api/v1/users", {
      email: "new@lab.example",
      name: "New",
      password: PASSWORD,
      roles: ["receiver"],
    });
    const c = new Client(env);
    await c.post("/api/v1/auth/login", {
      organization: "demo-lab",
      email: "new@lab.example",
      password: PASSWORD,
    });
    const enrol = (await c.post("/api/v1/auth/totp/enrol")).json;
    expect(enrol.uri).toMatch(/^otpauth:\/\/totp\//);
    expect(enrol.uri).toContain(`secret=${enrol.secret}`);
    expect(enrol.qrSvg).toMatch(/^<svg[^>]*>/);
  });

  test("the TOTP secret is kept in the secret store; the database holds only its reference", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    const [row] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(users).where(eq(users.email, "admin@lab.example")),
    );
    const stored = row?.totpSecret ?? "";
    expect(stored).toMatch(/^memory:totp-[a-z0-9]+-[0-9a-f]{16}$/);
    expect(stored).not.toContain(c.secret);
    expect(await env.secrets.get(stored)).toEqual(base32Decode(c.secret));
  });

  test("a secret kept in the row before still works, and moves into the store when used", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "admin@lab.example", ["admin"]);
    // As a row written before this change: the base32 secret itself.
    await env.db.withOrg(env.orgId, (tx) =>
      tx.update(users).set({ totpSecret: c.secret }).where(eq(users.email, "admin@lab.example")),
    );
    await secondFactor(env, c);
    const [row] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(users).where(eq(users.email, "admin@lab.example")),
    );
    expect(row?.totpSecret).toMatch(/^memory:totp-/);
    expect(await env.secrets.get(row?.totpSecret ?? "")).toEqual(base32Decode(c.secret));
    // And it goes on working from the store.
    await secondFactor(env, c);
  });

  test("a wrong password, unknown user, or unknown organization gives the same 401", async () => {
    const env = await makeEnv();
    await signedIn(env, "a@lab.example", ["admin"]);
    const c = new Client(env);
    for (const body of [
      { organization: env.slug, email: "a@lab.example", password: "wrong password!!" },
      { organization: env.slug, email: "nobody@lab.example", password: PASSWORD },
      { organization: "no-such-lab", email: "a@lab.example", password: PASSWORD },
    ]) {
      const r = await c.post("/api/v1/auth/login", body);
      expect(r.status).toBe(401);
      expect(r.json.detail).toBe("wrong organization, email, or password");
      expect(r.headers.get("content-type")).toMatch(/application\/problem\+json/);
    }
  });

  test("until the second factor, only the second-factor routes work", async () => {
    const env = await makeEnv();
    await signedIn(env, "admin@lab.example", ["admin"]);
    const c = new Client(env);
    await c.post("/api/v1/auth/login", {
      organization: env.slug,
      email: "admin@lab.example",
      password: PASSWORD,
    });
    const me = await c.get("/api/v1/auth/me");
    expect(me.status).toBe(401);
    expect(me.json.title).toBe("Second factor required");
    expect((await c.post("/api/v1/auth/second-factor", { code: "000000" })).status).toBe(401);
  });

  test("a user changes their own password: the current one and a fresh code; other sessions end", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "ann@lab.example", ["receiver"]);
    // A second session of the same user, elsewhere.
    const elsewhere = new Client(env) as Client & { secret: string };
    await elsewhere.post("/api/v1/auth/login", {
      organization: "demo-lab",
      email: "ann@lab.example",
      password: PASSWORD,
    });
    elsewhere.secret = c.secret;
    await secondFactor(env, elsewhere);
    const fresh = "ann-new-password-1";

    expect(
      (await c.post("/api/v1/auth/password", { current: "wrong-password", password: fresh }))
        .status,
    ).toBe(403);
    expect(
      (await c.post("/api/v1/auth/password", { current: PASSWORD, password: PASSWORD })).status,
    ).toBe(422);
    expect(
      (await c.post("/api/v1/auth/password", { current: PASSWORD, password: "short" })).status,
    ).toBe(400);
    // A fresh code is needed.
    env.clock.advance(301);
    expect(
      (await c.post("/api/v1/auth/password", { current: PASSWORD, password: fresh })).json.stepUp,
    ).toBe(true);
    await secondFactor(env, c);

    expect(
      (await c.post("/api/v1/auth/password", { current: PASSWORD, password: fresh })).status,
    ).toBe(200);
    // This session goes on; the other has ended.
    expect((await c.get("/api/v1/auth/me")).status).toBe(200);
    expect((await elsewhere.get("/api/v1/auth/me")).status).toBe(401);
    const login = (password: string) =>
      new Client(env).post("/api/v1/auth/login", {
        organization: "demo-lab",
        email: "ann@lab.example",
        password,
      });
    expect((await login(PASSWORD)).status).toBe(401);
    expect((await login(fresh)).status).toBe(200);
  });

  test("wrong current passwords are limited with the user's codes", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "ann@lab.example", ["receiver"]);
    for (let i = 0; i < 5; i++) {
      expect(
        (
          await c.post("/api/v1/auth/password", {
            current: `wrong-${i}`,
            password: "ann-new-password-1",
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (await c.post("/api/v1/auth/password", { current: PASSWORD, password: "ann-new-password-1" }))
        .status,
    ).toBe(429);
  });

  test("a code cannot be used twice", async () => {
    const env = await makeEnv();
    const a = await signedIn(env, "a@lab.example", ["admin"]);
    const code = totpAt(base32Decode(a.secret), env.clock.now().getTime() / 1000);
    expect((await a.post("/api/v1/auth/second-factor", { code })).status).toBe(401);
  });

  test("sign-out ends the session", async () => {
    const env = await makeEnv();
    const a = await signedIn(env, "a@lab.example", ["admin"]);
    const cookie = a.cookie;
    expect((await a.post("/api/v1/auth/logout")).status).toBe(200);
    const again = new Client(env);
    again.cookie = cookie;
    expect((await again.get("/api/v1/auth/me")).status).toBe(401);
  });

  test("a cookie-authenticated change without the CSRF header is refused", async () => {
    const env = await makeEnv();
    const a = await signedIn(env, "a@lab.example", ["admin"]);
    const r = await a.post("/api/v1/auth/logout", undefined, { "x-vcoa-csrf": "0" });
    expect(r.status).toBe(403);
  });
});

describe("roles, step-up, API keys", () => {
  test("only an admin creates users, and only with a fresh second factor", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const receiver = await signedIn(env, "rx@lab.example", ["receiver"]);
    const newUser = {
      email: "pub@lab.example",
      name: "Pub",
      password: PASSWORD,
      roles: ["publisher"],
    };
    expect((await receiver.post("/api/v1/users", newUser)).status).toBe(403);
    env.clock.advance(301);
    const stale = await admin.post("/api/v1/users", newUser);
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
    await secondFactor(env, admin);
    expect((await admin.post("/api/v1/users", newUser)).status).toBe(201);
    expect((await admin.post("/api/v1/users", newUser)).status).toBe(409);
  });

  test("an API key is shown once, works with its scopes, never as admin, and can be revoked", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const created = await admin.post("/api/v1/api-keys", {
      name: "LIMS",
      scopes: ["intake:write", "read"],
    });
    expect(created.status).toBe(201);
    expect(created.json.key).toMatch(/^vcoa_/);
    const lims = new Client(env);
    lims.bearer = created.json.key;
    expect((await lims.get("/api/v1/auth/me")).json).toMatchObject({
      kind: "apiKey",
      scopes: ["intake:write", "read"],
    });
    expect((await lims.post("/api/v1/api-keys", { name: "x", scopes: ["read"] })).status).toBe(403);
    expect((await admin.del(`/api/v1/api-keys/${created.json.id}`)).status).toBe(200);
    expect((await lims.get("/api/v1/auth/me")).status).toBe(401);
  });

  test("access is checked before the body is read", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    expect((await new Client(env).post("/api/v1/users", { nonsense: true })).status).toBe(401);
    expect((await rx.post("/api/v1/users", { nonsense: true })).status).toBe(403);
  });

  test("bad request bodies are problem details listing the issues", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const r = await admin.post("/api/v1/api-keys", { name: "", scopes: ["root"] });
    expect(r.status).toBe(400);
    expect(r.json.issues.map((i: { path: string }) => i.path).sort()).toEqual(["name", "scopes.0"]);
  });
});
