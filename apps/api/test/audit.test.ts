// The audit log (plan P4.4): hash-chained, append-only, and written by every state change.
import {
  type AuditEntry,
  alerts,
  appendAudit,
  auditLog,
  chainRecords,
  coas,
  entryHash,
  GENESIS,
  users,
  verifyAuditChain,
  vrfKeys,
} from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { base32Decode, createUser, type RouteInfo, totpAt } from "../src/index.ts";
import { SoftAuthenticator } from "./authenticator.ts";
import {
  Client,
  coaDraft,
  coaFlow,
  coaForm,
  type Env,
  intakeBody,
  keyClient,
  makeEnv,
  manifest,
  PASSWORD,
  pdf,
  publishIssuerMetadata,
  type Res,
  secondFactor,
  signedIn,
} from "./helpers.ts";

const labDetails = {
  name: "Demo Lab LLC",
  licenses: [],
  accreditations: [],
  registries: [
    { chainId: 31337, address: `0x${"11".repeat(20)}`, issuerId: 1, role: "records", fromBlock: 0 },
  ],
  contact: { email: "qa@demolab.example" },
};

const PASSKEY_RP = {
  rpId: "console.lab.example",
  rpName: "Demo Lab",
  origins: ["https://console.lab.example"],
};
const PASSKEY_DEVICE = { rpId: PASSKEY_RP.rpId, origin: PASSKEY_RP.origins[0] as string };

/** A signed-in user (who also has TOTP) with one passkey registered. */
async function withPasskey(env: Env, email: string) {
  const c = await signedIn(env, email, ["receiver"]);
  const key = new SoftAuthenticator(PASSKEY_DEVICE);
  const o = await c.post("/api/v1/auth/passkey/register/options");
  const r = await c.post("/api/v1/auth/passkey/register", {
    name: "Laptop",
    ...key.create(o.json.publicKey.challenge),
  });
  return { c, key, id: r.json.id as string };
}

const routeKey = (r: Pick<RouteInfo, "method" | "path">) => `${r.method.toUpperCase()} ${r.path}`;

const newUser = (env: Env, email: string) =>
  createUser(
    env.db,
    env.orgId,
    { email, name: email, password: PASSWORD, roles: ["auditor"] },
    "operator",
    env.clock.now(),
  );

/** A user who has given their password but no second factor yet. */
async function passwordOnly(env: Env, email: string): Promise<Client> {
  await newUser(env, email);
  const c = new Client(env);
  await c.post("/api/v1/auth/login", { organization: env.slug, email, password: PASSWORD });
  return c;
}

const entries = async (env: Awaited<ReturnType<typeof makeEnv>>): Promise<AuditEntry[]> =>
  (
    await env.db.withOrg(env.orgId, (tx) => tx.select().from(auditLog).orderBy(asc(auditLog.seq)))
  ).map(({ orgId: _o, ...e }) => e as AuditEntry);

describe("the hash chain", () => {
  test("each entry's hash is SHA-256 of its canonical form, linked to the one before", async () => {
    const env = await makeEnv({ vrfKey: false });
    await signedIn(env, "a@lab.example", ["admin"]);
    const log = await entries(env);
    expect(log.map((e) => e.action)).toEqual([
      "org.create",
      "user.create",
      "auth.login",
      "auth.totp.enrol",
      "auth.second-factor",
    ]);
    expect(log[0]?.prevHash).toBe(GENESIS);
    expect(log.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    for (const e of log) expect(e.hash).toBe(entryHash(e));
    expect(verifyAuditChain(log)).toEqual({ ok: true });
  });

  test("changing, removing, or reordering an entry is detected", async () => {
    const env = await makeEnv();
    await signedIn(env, "a@lab.example", ["admin"]);
    const log = await entries(env);
    const edited = log.map((e, i) => (i === 1 ? { ...e, actor: "user:someone-else" } : e));
    expect(verifyAuditChain(edited)).toMatchObject({ ok: false, seq: 2 });
    expect(verifyAuditChain([log[0], log[2], log[3]] as AuditEntry[])).toMatchObject({ ok: false });
    const rehashed = edited.map((e, i) => (i === 1 ? { ...e, hash: entryHash(e) } : e));
    expect(verifyAuditChain(rehashed)).toMatchObject({
      ok: false,
      seq: 3,
      reason: "previous hash does not match",
    });
  });

  test("concurrent appends never fork the chain", async () => {
    const env = await makeEnv({ vrfKey: false });
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        env.db.withOrg(env.orgId, (tx) =>
          appendAudit(
            tx,
            env.orgId,
            { actor: "test", action: "test", subject: `n:${i}` },
            env.clock.now(),
          ),
        ),
      ),
    );
    const log = await entries(env);
    // Twenty appends after org.create.
    expect(log.map((e) => e.seq)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    expect(verifyAuditChain(log)).toEqual({ ok: true });
  });

  test("the API serves the log with its chain check", async () => {
    const env = await makeEnv();
    const a = await signedIn(env, "a@lab.example", ["admin", "auditor"]);
    const r = await a.get("/api/v1/audit");
    expect(r.json.chain).toEqual({ ok: true });
    expect(r.json.entries.length).toBeGreaterThanOrEqual(4);
  });
});

describe("every state change writes an audit entry", () => {
  test("every non-GET route is registered as mutating, and every mutating route as non-GET", async () => {
    const env = await makeEnv();
    const registered = new Map(env.routes.map((r) => [routeKey(r), r]));
    const honoRoutes = env.app.routes.filter((r) => r.method !== "ALL");
    for (const r of honoRoutes) {
      const info = registered.get(`${r.method} ${r.path}`);
      expect(info, `${r.method} ${r.path} is not in the registry`).toBeDefined();
      expect(info?.mutating, `${r.method} ${r.path}`).toBe(r.method !== "GET");
    }
  });

  // One successful call per mutating route. A new mutating route fails this test until it has
  // an example here, and the example fails if the call adds nothing to the audit log.
  const EXAMPLES: Record<string, (env: Env) => Promise<() => Promise<Res>>> = {
    "POST /api/v1/auth/login": async (env) => {
      await newUser(env, "login@lab.example");
      const c = new Client(env);
      return () =>
        c.post("/api/v1/auth/login", {
          organization: env.slug,
          email: "login@lab.example",
          password: PASSWORD,
        });
    },
    "POST /api/v1/auth/totp/enrol": async (env) => {
      const c = await passwordOnly(env, "enrol@lab.example");
      return () => c.post("/api/v1/auth/totp/enrol");
    },
    "POST /api/v1/auth/second-factor": async (env) => {
      const c = await passwordOnly(env, "second@lab.example");
      const { secret } = (await c.post("/api/v1/auth/totp/enrol")).json;
      env.clock.advance(30);
      return () =>
        c.post("/api/v1/auth/second-factor", {
          code: totpAt(base32Decode(secret), env.clock.now().getTime() / 1000),
        });
    },
    "POST /api/v1/auth/logout": async (env) => {
      const c = await signedIn(env, "logout@lab.example", ["auditor"]);
      return () => c.post("/api/v1/auth/logout");
    },
    "POST /api/v1/users": async (env) => {
      const admin = await signedIn(env, "admin-users@lab.example", ["admin"]);
      return () =>
        admin.post("/api/v1/users", {
          email: "made@lab.example",
          name: "Made",
          password: PASSWORD,
          roles: ["receiver"],
        });
    },
    "POST /api/v1/evidence": async (env) => {
      const agent = await keyClient(env, ["evidence:write"]);
      return () => agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
    },
    "PUT /api/v1/lot-parties": async (env) => {
      const admin = await signedIn(env, "admin-lots@lab.example", ["admin"]);
      return () =>
        admin.req("PUT", "/api/v1/lot-parties", {
          batchRef: "ab".repeat(32),
          parties: [{ chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 2 }],
        });
    },
    "PUT /api/v1/brand-acks": async (env) => {
      const admin = await signedIn(env, "admin-brand@lab.example", ["admin"]);
      return () =>
        admin.req("PUT", "/api/v1/brand-acks", {
          coa: {
            issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 2 },
            recordHash: "ab".repeat(32),
          },
          lot: "LOT-42",
          product: "Hemp Gummies 25mg",
        });
    },
    "DELETE /api/v1/brand-acks/:recordHash": async (env) => {
      const admin = await signedIn(env, "admin-brand-del@lab.example", ["admin"]);
      await admin.req("PUT", "/api/v1/brand-acks", {
        coa: {
          issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 2 },
          recordHash: "cd".repeat(32),
        },
        lot: "LOT-7",
        product: "Tincture",
      });
      return () => admin.req("DELETE", `/api/v1/brand-acks/${"cd".repeat(32)}`);
    },
    "POST /api/v1/transparency/:period": async (env) => {
      const admin = await signedIn(env, "admin-transparency@lab.example", ["admin"]);
      // A COA the chain recorded in a finished month.
      const { coaId } = await coaFlow(env, "approved", "tr");
      const [row] = await env.db.withOrg(env.orgId, (tx) =>
        tx.select({ h: coas.recordHash }).from(coas).where(eq(coas.coaId, coaId)),
      );
      await env.db.withOrg(env.orgId, (tx) =>
        tx.insert(chainRecords).values({
          orgId: env.orgId,
          recordHash: row?.h as string,
          kind: 2,
          txHash: `0x${"ab".repeat(32)}`,
          blockNumber: 7,
          blockHash: `0x${"cd".repeat(32)}`,
          recordedAt: new Date("2026-10-15T12:00:00Z"),
          updatedAt: new Date(),
        }),
      );
      return () => admin.post("/api/v1/transparency/2026-10", {});
    },
    "PUT /api/v1/licensed-labs": async (env) => {
      const admin = await signedIn(env, "admin-regulator@lab.example", ["admin"]);
      return () =>
        admin.req("PUT", "/api/v1/licensed-labs", {
          labs: [{ chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 2 }],
        });
    },
    "POST /api/v1/api-keys": async (env) => {
      const admin = await signedIn(env, "admin-keys@lab.example", ["admin"]);
      return () => admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["read"] });
    },
    "DELETE /api/v1/api-keys/:id": async (env) => {
      const admin = await signedIn(env, "admin-revoke@lab.example", ["admin"]);
      const { id } = (await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["read"] }))
        .json;
      return () => admin.del(`/api/v1/api-keys/${id}`);
    },
    "PUT /api/v1/settings/organization": async (env) => {
      const admin = await signedIn(env, "admin-org@lab.example", ["admin"]);
      return () => admin.req("PUT", "/api/v1/settings/organization", { autoPublish: true });
    },
    "POST /api/v1/settings/admin-calls": async (env) => {
      const admin = await signedIn(env, "admin-calls@lab.example", ["admin"]);
      return () =>
        admin.post("/api/v1/settings/admin-calls", {
          action: "transfer-admin",
          to: `0x${"0b".repeat(20)}`,
        });
    },
    "PATCH /api/v1/users/:id": async (env) => {
      const admin = await signedIn(env, "admin-roles@lab.example", ["admin"]);
      const other = await signedIn(env, "roles-target@lab.example", ["receiver"]);
      const id = (await other.get("/api/v1/auth/me")).json.userId as string;
      return () => admin.patch(`/api/v1/users/${id}`, { roles: ["auditor"] });
    },
    "POST /api/v1/users/:id/reset-second-factor": async (env) => {
      const admin = await signedIn(env, "admin-reset@lab.example", ["admin"]);
      const other = await signedIn(env, "reset-target@lab.example", ["receiver"]);
      const id = (await other.get("/api/v1/auth/me")).json.userId as string;
      return () => admin.post(`/api/v1/users/${id}/reset-second-factor`);
    },
    "POST /api/v1/users/:id/reset-password": async (env) => {
      const admin = await signedIn(env, "admin-password@lab.example", ["admin"]);
      const other = await signedIn(env, "password-target@lab.example", ["receiver"]);
      const id = (await other.get("/api/v1/auth/me")).json.userId as string;
      return () =>
        admin.post(`/api/v1/users/${id}/reset-password`, { password: "a-new-password-1" });
    },
    "POST /api/v1/auth/password": async (env) => {
      const c = await signedIn(env, "own-password@lab.example", ["receiver"]);
      return () =>
        c.post("/api/v1/auth/password", { current: PASSWORD, password: "a-new-password-2" });
    },
    "POST /api/v1/audit-packages": async (env) => {
      await publishIssuerMetadata(env);
      const auditor = await signedIn(env, "auditor-package@lab.example", ["auditor"]);
      return () =>
        auditor.post("/api/v1/audit-packages", {
          from: "2026-11-10T00:00:00Z",
          to: "2026-11-11T00:00:00Z",
        });
    },
    "POST /api/v1/audit/export": async (env) => {
      const auditor = await signedIn(env, "auditor-export@lab.example", ["auditor"]);
      return () => auditor.post("/api/v1/audit/export", { format: "jsonl" });
    },
    "POST /api/v1/alerts/:id/acknowledge": async (env) => {
      const admin = await signedIn(env, "admin-alerts@lab.example", ["admin"]);
      const [row] = await env.db.withOrg(env.orgId, (tx) =>
        tx
          .insert(alerts)
          .values({
            orgId: env.orgId,
            kind: "fee-cap",
            severity: "warning",
            message: "test",
            data: {},
            createdAt: env.clock.now(),
          })
          .returning({ id: alerts.id }),
      );
      return () => admin.post(`/api/v1/alerts/${row?.id}/acknowledge`);
    },
    "POST /api/v1/intakes": async (env) => {
      const rx = await signedIn(env, "rx-create@lab.example", ["receiver"]);
      return () => rx.post("/api/v1/intakes", intakeBody());
    },
    "POST /api/v1/intakes/:intakeId/revoke": async (env) => {
      const rx = await signedIn(env, "rx-revoke@lab.example", ["receiver", "approver"]);
      const { intakeId } = (await rx.post("/api/v1/intakes", intakeBody())).json;
      return () => rx.post(`/api/v1/intakes/${intakeId}/revoke`, { reasonCode: 1, reason: "test" });
    },
    "POST /api/v1/coas/reserve": async (env) => {
      const pub = await signedIn(env, "pub-reserve@lab.example", ["publisher"]);
      return () => pub.post("/api/v1/coas/reserve");
    },
    "POST /api/v1/coas": async (env) => {
      const pub = await signedIn(env, "pub-create@lab.example", ["publisher"]);
      return () => pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: pdf("create") }));
    },
    "PATCH /api/v1/coas/:coaId": async (env) => {
      const { pub, coaId } = await coaFlow(env, "draft", "patch");
      return () => pub.patch(`/api/v1/coas/${coaId}`, { draft: coaDraft() });
    },
    "POST /api/v1/coas/:coaId/submit": async (env) => {
      const { pub, coaId } = await coaFlow(env, "draft", "submit");
      return () => pub.post(`/api/v1/coas/${coaId}/submit`);
    },
    "POST /api/v1/coas/:coaId/approve": async (env) => {
      const { ap, coaId } = await coaFlow(env, "submitted", "approve");
      return () => ap.post(`/api/v1/coas/${coaId}/approve`);
    },
    "POST /api/v1/coas/:coaId/supersede": async (env) => {
      const { ap, coaId } = await coaFlow(env, "approved", "supersede");
      return () =>
        ap.post(`/api/v1/coas/${coaId}/supersede`, { reasonCode: "other", reason: "test" });
    },
    "POST /api/v1/coas/:coaId/revoke": async (env) => {
      const { ap, coaId } = await coaFlow(env, "approved", "revoke");
      return () => ap.post(`/api/v1/coas/${coaId}/revoke`, { reasonCode: 1, reason: "test" });
    },
    "POST /api/v1/coas/:coaId/unpublish": async (env) => {
      const { ap, coaId } = await coaFlow(env, "approved", "unpublish");
      return () => ap.post(`/api/v1/coas/${coaId}/unpublish`, { reason: "test" });
    },
    "PUT /api/v1/settings/issuer-metadata": async (env) => {
      const admin = await signedIn(env, "admin-meta@lab.example", ["admin"]);
      return () => admin.req("PUT", "/api/v1/settings/issuer-metadata", labDetails);
    },
    "POST /api/v1/settings/issuer-metadata/activate": async (env) => {
      const admin = await signedIn(env, "admin-activate@lab.example", ["admin"]);
      await admin.req("PUT", "/api/v1/settings/issuer-metadata", labDetails);
      return () => admin.post("/api/v1/settings/issuer-metadata/activate");
    },
    "POST /api/v1/settings/vrf-keys/rotate": async (env) => {
      const admin = await signedIn(env, "admin-rotate@lab.example", ["admin"]);
      return () => admin.post("/api/v1/settings/vrf-keys/rotate");
    },
    "POST /api/v1/settings/vrf-keys/:keyId/lost": async (env) => {
      const admin = await signedIn(env, "admin-lost@lab.example", ["admin"]);
      // Lose a retired key, so later examples still have one in use: a waiting key (the rotate
      // example's, or this one's if that has not run) takes k1's place first.
      await admin.post("/api/v1/settings/vrf-keys/rotate");
      await env.db.withOrg(env.orgId, async (tx) => {
        await tx.update(vrfKeys).set({ status: "retired" }).where(eq(vrfKeys.status, "active"));
        await tx.update(vrfKeys).set({ status: "active" }).where(eq(vrfKeys.status, "pending"));
      });
      return () => admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" });
    },
    "POST /api/v1/auth/session/extend": async (env) => {
      const c = await signedIn(env, "extend@lab.example", ["receiver"]);
      env.clock.advance(3600);
      await secondFactor(env, c);
      return () => c.post("/api/v1/auth/session/extend");
    },
    "POST /api/v1/auth/passkey/register/options": async (env) => {
      const c = await signedIn(env, "pk-options@lab.example", ["receiver"]);
      return () => c.post("/api/v1/auth/passkey/register/options");
    },
    "POST /api/v1/auth/passkey/register": async (env) => {
      const c = await signedIn(env, "pk-register@lab.example", ["receiver"]);
      const o = await c.post("/api/v1/auth/passkey/register/options");
      const key = new SoftAuthenticator(PASSKEY_DEVICE);
      return () =>
        c.post("/api/v1/auth/passkey/register", {
          name: "Laptop",
          ...key.create(o.json.publicKey.challenge),
        });
    },
    "POST /api/v1/auth/passkey/options": async (env) => {
      const { c } = await withPasskey(env, "pk-check@lab.example");
      return () => c.post("/api/v1/auth/passkey/options");
    },
    "POST /api/v1/auth/passkey/verify": async (env) => {
      const { c, key } = await withPasskey(env, "pk-verify@lab.example");
      const o = await c.post("/api/v1/auth/passkey/options");
      return () => c.post("/api/v1/auth/passkey/verify", key.get(o.json.publicKey.challenge));
    },
    "DELETE /api/v1/auth/passkeys/:id": async (env) => {
      const { c, id } = await withPasskey(env, "pk-remove@lab.example");
      return () => c.req("DELETE", `/api/v1/auth/passkeys/${id}`);
    },
    "POST /api/v1/settings/vrf-keys/:keyId/backup": async (env) => {
      const admin = await signedIn(env, "admin-backup@lab.example", ["admin"]);
      return () =>
        admin.post("/api/v1/settings/vrf-keys/k1/backup", { passphrase: "a long passphrase" });
    },
  };

  test("every mutating route, called successfully, appends to the audit log", async () => {
    const env = await makeEnv({ config: { passkeys: PASSKEY_RP } });
    const mutating = env.routes.filter((r) => r.mutating).map(routeKey);
    expect(
      mutating.filter((k) => !(k in EXAMPLES)),
      "mutating routes with no example",
    ).toEqual([]);
    expect(
      Object.keys(EXAMPLES).filter((k) => !mutating.includes(k)),
      "examples with no route",
    ).toEqual([]);
    for (const key of mutating) {
      const call = await (EXAMPLES[key] as (env: Env) => Promise<() => Promise<Res>>)(env);
      const before = (await entries(env)).length;
      const res = await call();
      expect(res.status, `${key}: ${JSON.stringify(res.json)}`).toBeLessThan(300);
      expect((await entries(env)).length, key).toBeGreaterThan(before);
    }
    expect(verifyAuditChain(await entries(env))).toEqual({ ok: true });
    // Every route in turn, one of them a key backup's deliberately slow scrypt.
  }, 120_000);

  test("a mutating route that changes state without an audit entry is a 500", async () => {
    const env = await makeEnv();
    // Registered before the first request, while Hono still accepts routes.
    env.ctx.registry.add(
      env.app,
      {
        method: "post",
        path: "/api/v1/test/unaudited",
        summary: "test",
        access: "admin",
        mutating: true,
      },
      async (c) => {
        await env.db.withOrg(env.orgId, (tx) => tx.update(users).set({ name: "changed" }));
        return c.json({ ok: true });
      },
    );
    const admin = await signedIn(env, "a@lab.example", ["admin"]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await admin.post("/api/v1/test/unaudited");
    expect(r.status).toBe(500);
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/succeeded without an audit entry/);
    logged.mockRestore();
  });

  test("a state change that writes no audit entry fails and rolls back", async () => {
    const env = await makeEnv({ vrfKey: false });
    await expect(
      env.ctx.mutate(env.orgId, async (tx) => {
        await tx.insert(auditLog).values({
          orgId: env.orgId,
          seq: 99,
          at: "x",
          actor: "x",
          action: "x",
          subject: "x",
          data: {},
          prevHash: GENESIS,
          hash: GENESIS,
        });
      }),
    ).rejects.toThrow(/wrote no audit entry/);
    expect((await entries(env)).map((e) => e.action)).toEqual(["org.create"]);
  });

  test("a failed sign-in is recorded", async () => {
    const env = await makeEnv();
    await signedIn(env, "a@lab.example", ["admin"]);
    await new Client(env).post("/api/v1/auth/login", {
      organization: env.slug,
      email: "a@lab.example",
      password: `${PASSWORD}x`,
    });
    expect((await entries(env)).at(-1)).toMatchObject({
      action: "auth.login.failed",
      subject: "email:a@lab.example",
    });
  });
});
