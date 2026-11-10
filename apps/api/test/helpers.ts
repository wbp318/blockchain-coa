// A whole API on an in-memory database, with a clock tests can move, and an HTTP client with a
// cookie jar.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOrganization, type Database, FileStorage, openDatabase } from "@vcoa/db";
import {
  base32Decode,
  CSRF_HEADER,
  createApp,
  createUser,
  createVrfKey,
  MemorySecretStore,
  totpAt,
} from "../src/index.ts";

export const PASSWORD = "correct horse battery staple";

export class Clock {
  t = new Date("2026-11-10T15:00:00Z").getTime();
  now = () => new Date(this.t);
  advance(seconds: number) {
    this.t += seconds * 1000;
  }
}

export interface Res {
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: test responses are untyped JSON
  json: any;
  headers: Headers;
}

export class Client {
  cookie: string | undefined;
  bearer: string | undefined;
  private readonly env: Env;
  constructor(env: Env) {
    this.env = env;
  }

  async req(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Res> {
    const h: Record<string, string> = { ...headers };
    if (this.cookie) h["cookie"] = this.cookie;
    if (this.bearer) h["authorization"] = `Bearer ${this.bearer}`;
    if (method !== "GET" && this.cookie && !("x-vcoa-csrf" in h)) h[CSRF_HEADER] = "1";
    if (body !== undefined) h["content-type"] = "application/json";
    const r = await this.env.app.request(path, {
      method,
      headers: h,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = r.headers.get("set-cookie");
    if (set) {
      const value = set.split(";")[0] as string;
      this.cookie = value.endsWith("=") ? undefined : value;
    }
    const text = await r.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    return { status: r.status, json, headers: r.headers };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.req("POST", p, b, h);
  patch = (p: string, b?: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);
}

export interface Env {
  db: Database;
  app: ReturnType<typeof createApp>["app"];
  routes: ReturnType<typeof createApp>["routes"];
  ctx: ReturnType<typeof createApp>["ctx"];
  orgId: string;
  slug: string;
  clock: Clock;
  storageRoot: string;
  secrets: MemorySecretStore;
}

export interface EnvOptions {
  profile?: string;
  /** Create an active VRF key (default true). */
  vrfKey?: boolean;
}

export async function makeEnv(opts: EnvOptions = {}): Promise<Env> {
  const db = await openDatabase();
  const clock = new Clock();
  const slug = "demo-lab";
  const orgId = await createOrganization(
    db,
    {
      slug,
      name: "Demo Lab",
      chainId: 31337,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      domain: "verify.demolab.example",
      verifyBaseUrl: "https://verify.demolab.example",
      profile: opts.profile ?? "generic",
    },
    clock.now(),
  );
  const secrets = new MemorySecretStore();
  if (opts.vrfKey ?? true) await createVrfKey(db, secrets, orgId, "k1", clock.now());
  const storageRoot = mkdtempSync(join(tmpdir(), "vcoa-api-"));
  const { app, routes, ctx } = createApp({
    db,
    storage: new FileStorage(storageRoot),
    secrets,
    config: { secureCookies: false },
    now: clock.now,
  });
  return { db, app, routes, ctx, orgId, slug, clock, storageRoot, secrets };
}

/** Create a user and sign them in fully: password, TOTP enrolment, second factor. */
export async function signedIn(
  env: Env,
  email: string,
  roles: string[],
  org: { orgId: string; slug: string } = env,
): Promise<Client & { secret: string }> {
  await createUser(
    env.db,
    org.orgId,
    { email, name: email, password: PASSWORD, roles: roles as never },
    "operator",
    env.clock.now(),
  );
  const c = new Client(env) as Client & { secret: string };
  const login = await c.post("/api/v1/auth/login", {
    organization: org.slug,
    email,
    password: PASSWORD,
  });
  if (login.status !== 200) throw new Error(`login failed: ${JSON.stringify(login.json)}`);
  const enrol = await c.post("/api/v1/auth/totp/enrol");
  c.secret = enrol.json.secret;
  await secondFactor(env, c);
  return c;
}

/** Confirm the second factor now, moving the clock one TOTP step so codes are never reused. */
export async function secondFactor(env: Env, c: Client & { secret: string }) {
  env.clock.advance(30);
  const code = totpAt(base32Decode(c.secret), env.clock.now().getTime() / 1000);
  const r = await c.post("/api/v1/auth/second-factor", { code });
  if (r.status !== 200) throw new Error(`second factor failed: ${JSON.stringify(r.json)}`);
}

/** An intake request body: the fixture sample, with overrides. */
export function intakeBody(
  over: Record<string, unknown> = {},
  sample: Record<string, unknown> = {},
) {
  return {
    receivedAt: "2026-11-10T14:00:00Z",
    purpose: "compliance",
    sample: {
      labSampleId: "S-0001",
      matrix: "edible",
      name: "Hemp Gummies 25mg",
      tracking: { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
      batch: { number: "LOT-42" },
      ...sample,
    },
    ...over,
  };
}
