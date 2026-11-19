// Sign-in limits, response headers, and body limits (plan P10.3; spec 9.1, 9.2).

import { describe, expect, test, vi } from "vitest";
import { createUser } from "../src/index.ts";
import { Client, makeEnv, PASSWORD, secondFactor, signedIn } from "./helpers.ts";

const HOST = { host: "verify.demolab.example" };

async function withUser(config: Parameters<typeof makeEnv>[0] = {}) {
  const env = await makeEnv(config);
  await createUser(
    env.db,
    env.orgId,
    { email: "ann@lab.example", name: "Ann", password: PASSWORD, roles: ["receiver"] },
    "operator",
    env.clock.now(),
  );
  return env;
}

const login = (c: Client, slug: string, email: string, password: string, h = {}) =>
  c.post("/api/v1/auth/login", { organization: slug, email, password }, h);

describe("sign-in limits", () => {
  test("ten wrong passwords lock the account for the window, even against the right one", async () => {
    const env = await withUser();
    const c = new Client(env);
    for (let i = 0; i < 10; i++)
      expect((await login(c, env.slug, "ann@lab.example", "wrong password!")).status).toBe(401);
    const locked = await login(c, env.slug, "ann@lab.example", PASSWORD);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    // Another account is not locked by them.
    expect((await login(c, env.slug, "bob@lab.example", "wrong password!")).status).toBe(401);
    env.clock.advance(900);
    expect((await login(c, env.slug, "ann@lab.example", PASSWORD)).status).toBe(200);
  });

  test("a right password does not use up the allowance", async () => {
    const env = await withUser();
    for (let i = 0; i < 12; i++)
      expect((await login(new Client(env), env.slug, "ann@lab.example", PASSWORD)).status).toBe(
        200,
      );
  });

  test("one address trying many accounts is stopped, whatever it writes in X-Forwarded-For", async () => {
    const env = await withUser({ config: { trustProxy: true } });
    const c = new Client(env);
    // The client controls every entry but the last, which the proxy appended.
    const from = (i: number) => ({ "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` });
    for (let i = 0; i < 50; i++)
      expect(
        (await login(c, env.slug, `user${i}@lab.example`, "wrong password!", from(i))).status,
      ).toBe(401);
    expect((await login(c, env.slug, "ann@lab.example", PASSWORD, from(99))).status).toBe(429);
    // Another client, behind the same proxy, is not.
    const other = { "x-forwarded-for": "203.0.113.8" };
    expect((await login(c, env.slug, "ann@lab.example", PASSWORD, other)).status).toBe(200);
  });

  test("five wrong second-factor codes stop the user's attempts for the window", async () => {
    const env = await withUser();
    const c = new Client(env);
    expect((await login(c, env.slug, "ann@lab.example", PASSWORD)).status).toBe(200);
    await c.post("/api/v1/auth/totp/enrol");
    for (let i = 0; i < 5; i++)
      expect((await c.post("/api/v1/auth/second-factor", { code: "000000" })).status).toBe(401);
    expect((await c.post("/api/v1/auth/second-factor", { code: "000000" })).status).toBe(429);
  });

  test("an unknown organization or user costs the same scrypt as a wrong password", async () => {
    const env = await withUser();
    const c = new Client(env);
    const time = async (slug: string, email: string) => {
      const ms: number[] = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        expect((await login(c, slug, email, "wrong password!")).status).toBe(401);
        ms.push(performance.now() - t);
      }
      return ms.sort((a, b) => a - b)[1] as number;
    };
    const wrong = await time(env.slug, "ann@lab.example");
    // Without the dummy check these take a few milliseconds against scrypt's tens.
    expect(await time(env.slug, "nobody@lab.example")).toBeGreaterThan(wrong * 0.4);
    expect(await time("no-such-lab", "ann@lab.example")).toBeGreaterThan(wrong * 0.4);
  });
});

describe("sessions", () => {
  test("the second factor replaces the session token; the one from before it is dead", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "ann@lab.example", ["receiver"]);
    expect((await c.get("/api/v1/intakes")).status).toBe(200);
    const before = new Client(env);
    await createUser(
      env.db,
      env.orgId,
      { email: "bob@lab.example", name: "Bob", password: PASSWORD, roles: ["receiver"] },
      "operator",
      env.clock.now(),
    );
    expect((await login(before, env.slug, "bob@lab.example", PASSWORD)).status).toBe(200);
    const pending = before.cookie;
    const enrol = await before.post("/api/v1/auth/totp/enrol");
    const signed = Object.assign(before, { secret: enrol.json.secret as string });
    await secondFactor(env, signed);
    expect(signed.cookie).not.toBe(pending);
    expect((await signed.get("/api/v1/intakes")).status).toBe(200);
    const stale = new Client(env);
    stale.cookie = pending;
    expect((await stale.get("/api/v1/intakes")).status).toBe(401);
  });
});

describe("response headers", () => {
  test("every API answer: nosniff, no referrer; JSON cannot act as a page; /api/ is never cached", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "ann@lab.example", ["receiver"]);
    for (const r of [
      await c.get("/api/v1/intakes"),
      await c.get("/api/v1/no-such-route"),
      await new Client(env).req("GET", "/public/v1/config", undefined, HOST),
    ]) {
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
    }
    expect((await c.get("/api/v1/intakes")).headers.get("cache-control")).toBe("no-store");
  });
});

describe("request bodies", () => {
  test("1 MiB for ordinary routes; COA uploads and evidence keep the upload limit", async () => {
    const env = await makeEnv();
    const c = await signedIn(env, "ann@lab.example", ["receiver"]);
    const big = { padding: "x".repeat(1024 * 1024 + 1) };
    expect((await c.post("/api/v1/intakes", big)).status).toBe(413);
    expect((await c.post("/api/v1/auth/login", big)).status).toBe(413);
    // Past the small limit, evidence is judged on its content (here refused: a receiver may not
    // add evidence, or the body is not a leaf), never on its size.
    expect((await c.post("/api/v1/evidence", big)).status).not.toBe(413);
  });
});

describe("unexpected errors", () => {
  test("answer a plain 500, and are logged without a failed query's parameters", async () => {
    const env = await makeEnv();
    env.app.get("/api/v1/boom", () => {
      const pg = Object.assign(new Error("duplicate key"), {
        detail: "Key (email)=(ann@lab.example) already exists.",
      });
      throw new Error("Failed query: select 1\nparams: ann@lab.example,s3cret", { cause: pg });
    });
    const logged: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => {
      logged.push(...a);
    });
    try {
      const r = await new Client(env).get("/api/v1/boom");
      expect(r.status).toBe(500);
      expect(r.json.detail).toBe("something went wrong");
    } finally {
      spy.mockRestore();
    }
    expect(logged).toHaveLength(1);
    expect(typeof logged[0]).toBe("string");
    expect(logged[0]).toContain("params: [redacted]");
    expect(logged[0]).toContain("caused by Error: duplicate key");
    expect(logged[0]).not.toMatch(/ann@lab\.example|s3cret/);
  });
});
