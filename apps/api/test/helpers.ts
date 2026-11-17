// A whole API on an in-memory database, with a clock tests can move, and an HTTP client with a
// cookie jar.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chainRecords,
  createOrganization,
  type Database,
  evidenceBatches,
  evidenceLeaves,
  FileStorage,
  openDatabase,
  organizations,
  vrfKeys,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import {
  type AppConfig,
  type BatchAuthority,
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
  /** The body as text, for responses that are not JSON (an export). */
  text: string;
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
    const form = body instanceof FormData;
    const h: Record<string, string> = { ...headers };
    if (this.cookie) h["cookie"] = this.cookie;
    if (this.bearer) h["authorization"] = `Bearer ${this.bearer}`;
    if (method !== "GET" && this.cookie && !("x-vcoa-csrf" in h)) h[CSRF_HEADER] = "1";
    if (body !== undefined && !form) h["content-type"] = "application/json";
    const r = await this.env.app.request(path, {
      method,
      headers: h,
      ...(body !== undefined ? { body: form ? body : JSON.stringify(body) } : {}),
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
    return { status: r.status, json, headers: r.headers, text };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.req("POST", p, b, h);
  patch = (p: string, b?: unknown) => this.req("PATCH", p, b);
  /** The raw response, for binary bodies. */
  raw = async (p: string): Promise<Response> => {
    const h: Record<string, string> = {};
    if (this.cookie) h["cookie"] = this.cookie;
    if (this.bearer) h["authorization"] = `Bearer ${this.bearer}`;
    return this.env.app.request(p, { headers: h });
  };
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
  /** The organization's chain, registry, issuer, and hosts, for tests against a real chain. */
  org?: {
    slug?: string;
    chainId?: number;
    registry?: string;
    issuerId?: number;
    domain?: string;
    verifyBaseUrl?: string;
  };
  config?: Partial<AppConfig>;
  /** Create an active VRF key (default true). */
  vrfKey?: boolean;
  /** A shared batch authority (state mode, spec 14.1). */
  batchAuthority?: BatchAuthority;
}

export async function makeEnv(opts: EnvOptions = {}): Promise<Env> {
  const db = await openDatabase();
  const clock = new Clock();
  const slug = opts.org?.slug ?? "demo-lab";
  const orgId = await createOrganization(
    db,
    {
      slug,
      name: "Demo Lab",
      chainId: opts.org?.chainId ?? 31337,
      registry: opts.org?.registry ?? `0x${"11".repeat(20)}`,
      issuerId: opts.org?.issuerId ?? 1,
      domain: opts.org?.domain ?? "verify.demolab.example",
      verifyBaseUrl: opts.org?.verifyBaseUrl ?? "https://verify.demolab.example",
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
    ...(opts.batchAuthority ? { batchAuthority: opts.batchAuthority } : {}),
    config: { secureCookies: false, ...opts.config },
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

/** A small but real-looking PDF; `tag` makes each one's hash different. */
export function pdf(tag = "1"): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7
% COA ${tag}
1 0 obj << >> endobj
%%EOF
`);
}

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The multipart body of POST /coas or a PATCH that replaces the file. */
export function coaForm(parts: {
  draft?: unknown;
  file?: Uint8Array;
  sha256?: string;
  intakeId?: string;
  coaId?: string;
  name?: string;
}): FormData {
  const f = new FormData();
  if (parts.draft !== undefined) f.set("draft", JSON.stringify(parts.draft));
  if (parts.file !== undefined) {
    f.set(
      "file",
      new File([parts.file as Uint8Array<ArrayBuffer>], parts.name ?? "TX-2026-00123.pdf", {
        type: "application/pdf",
      }),
    );
    f.set("sha256", parts.sha256 ?? sha256(parts.file));
  }
  if (parts.intakeId !== undefined) f.set("intakeId", parts.intakeId);
  if (parts.coaId !== undefined) f.set("coaId", parts.coaId);
  return f;
}

/** A complete draft under the generic profile, for the sample in intakeBody(). */
export function coaDraft(over: Record<string, unknown> = {}) {
  return {
    report: {
      number: "R-2026-001",
      issuedAt: "2026-11-10T15:00:00Z",
      purpose: "compliance",
      result: "pass",
      approvedBy: [{ name: "Dana Ruiz", title: "Laboratory Director" }],
    },
    lab: { name: "Demo Lab", licenses: [{ jurisdiction: "US-TX", number: "DSHS-123" }] },
    sample: {
      labSampleId: "S-0001",
      name: "Hemp Gummies 25mg",
      matrix: "edible",
      tracking: { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
    },
    results: { panels: [{ code: "cannabinoids", status: "tested" }] },
    ...over,
  };
}

/** Publish an issuer metadata document for the organization, as P4.7's endpoint will. */
export async function publishIssuerMetadata(env: Env) {
  const keys = await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys));
  const doc = {
    type: "issuer",
    v: 1,
    name: "Demo Lab LLC",
    domain: "verify.demolab.example",
    verifyBaseUrl: "https://verify.demolab.example",
    licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: "DSHS-123" }],
    accreditations: [],
    registries: [
      {
        chainId: 31337,
        address: `0x${"11".repeat(20)}`,
        issuerId: 1,
        role: "records",
        fromBlock: 0,
      },
    ],
    vrfKeys: keys.map((k) => ({
      id: k.keyId,
      alg: "bls12381-basic-v1",
      publicKey: k.publicKey,
      status: k.status,
      validFrom: `${k.validFrom.toISOString().slice(0, 19)}Z`,
    })),
    disclosure: { batchHistory: "count-status" },
    contact: { email: "qa@demolab.example" },
    updatedAt: "2026-11-10T00:00:00Z",
  };
  await env.db.asSystem((tx) =>
    tx
      .update(organizations)
      .set({ settings: { issuerMetadata: doc } })
      .where(eq(organizations.id, env.orgId)),
  );
  return doc;
}

/** Receiver, publisher, and approver, signed in; an intake; and a COA taken as far as `until`. */
export async function coaFlow(env: Env, until: "draft" | "submitted" | "approved", tag = "1") {
  const rx = await signedIn(env, `rx${tag}@lab.example`, ["receiver"]);
  const pub = await signedIn(env, `pub${tag}@lab.example`, ["publisher"]);
  const ap = await signedIn(env, `ap${tag}@lab.example`, ["approver"]);
  const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;
  const file = pdf(tag);
  const created = await pub.post(
    "/api/v1/coas",
    coaForm({ draft: coaDraft(), file, intakeId: intake.intakeId }),
  );
  if (created.status !== 201) throw new Error(`create: ${JSON.stringify(created.json)}`);
  const coaId: string = created.json.coaId;
  if (until !== "draft") {
    const r = await pub.post(`/api/v1/coas/${coaId}/submit`);
    if (r.status !== 200) throw new Error(`submit: ${JSON.stringify(r.json)}`);
  }
  if (until === "approved") {
    const r = await ap.post(`/api/v1/coas/${coaId}/approve`);
    if (r.status !== 200) throw new Error(`approve: ${JSON.stringify(r.json)}`);
  }
  return { rx, pub, ap, intake, coaId, file };
}

/** An evidence manifest of three files (spec 6.4), in code-point order. */
export function manifest() {
  const h = (c: string) => c.repeat(64);
  return [
    { path: "run-42/data.raw", size: 1024, sha256: h("a") },
    { path: "run-42/method.m", size: 12, sha256: h("b") },
    { path: "run-42/sequence.csv", size: 300, sha256: h("c") },
  ];
}

/** A client holding an API key with these scopes, made by an administrator. */
export async function keyClient(env: Env, scopes: string[]): Promise<Client> {
  const admin = await signedIn(env, `admin-${scopes.join("-")}@lab.example`, ["admin"]);
  const made = await admin.post("/api/v1/api-keys", { name: "agent", scopes });
  if (made.status !== 201) throw new Error(`api key: ${JSON.stringify(made.json)}`);
  const c = new Client(env);
  c.bearer = made.json.key;
  return c;
}

/**
 * An evidence batch as the worker closes one (P9.1), without a chain: its leaves get their batch
 * and index, and when `recorded` its root is in chain_records as recorded in block 42. The root is
 * a stand-in; tests that verify proofs against a chain use the worker's (apps/worker/test).
 */
export async function evidenceBatch(env: Env, leaves: string[], recorded: boolean) {
  const root = sha256(new TextEncoder().encode(leaves.join("")));
  const now = env.clock.now();
  return env.db.withOrg(env.orgId, async (tx) => {
    const [b] = await tx
      .insert(evidenceBatches)
      .values({
        orgId: env.orgId,
        root,
        size: leaves.length,
        state: recorded ? "recorded" : "closed",
        createdAt: now,
        closedAt: now,
      })
      .returning({ id: evidenceBatches.id });
    const id = (b as { id: number }).id;
    for (const [i, h] of leaves.entries()) {
      await tx
        .update(evidenceLeaves)
        .set({ batchId: id, leafIndex: i })
        .where(eq(evidenceLeaves.leafHash, h));
    }
    if (recorded) {
      await tx.insert(chainRecords).values({
        orgId: env.orgId,
        recordHash: root,
        kind: 3,
        txHash: `0x${"ab".repeat(32)}`,
        blockNumber: 42,
        blockHash: `0x${"cd".repeat(32)}`,
        recordedAt: now,
        updatedAt: now,
      });
    }
    return { id, root };
  });
}
