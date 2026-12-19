import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type AuditEntry,
  appendAudit,
  auditLog,
  chainOps,
  createOrganization,
  type Database,
  moveRecordsChain,
  openDatabase,
  organizations,
  pastRecordsOf,
  provisionServiceLogin,
  revokeRegistryLink,
  schema,
  setSealer,
  users,
  verifyAuditChain,
} from "../src/index.ts";

/** PGlite always; PostgreSQL too when DATABASE_URL is set (CI's Linux job). */
const drivers: [string, () => Promise<Database>][] = [["pglite", () => openDatabase()]];
if (process.env["DATABASE_URL"]) {
  drivers.push(["postgres", () => openDatabase({ url: process.env["DATABASE_URL"] as string })]);
}

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;

/** Drizzle wraps database errors; the database's own message is in `cause`. */
async function rejectsWith(p: Promise<unknown>, re: RegExp) {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err as Error & { cause?: Error },
  );
  expect(e, "expected a rejection").toBeDefined();
  expect(`${e?.message} ${e?.cause?.message ?? ""}`).toMatch(re);
}
const newOrg = (db: Database, slug = `lab-${randomUUID().slice(0, 8)}`) =>
  createOrganization(db, {
    slug,
    name: `Lab ${slug}`,
    chainId: 8453,
    registry: `0x${"11".repeat(20)}`,
    issuerId: 1,
    domain: "example.com",
    // One organization per verification host (migration 0005).
    verifyBaseUrl: `https://${slug}.verify.example.com/`,
  });

const newUser = (orgId: string, email: string) => ({
  id: randomUUID(),
  orgId,
  email,
  name: email,
  passwordHash: "x",
  createdAt: new Date(),
});

describe.each(drivers)("%s", (_, open) => {
  let db: Database;
  beforeAll(async () => {
    db = await open();
  });
  afterAll(async () => {
    await db.close();
  });

  test("every table in spec 9.7 exists, with org_id and row-level security", async () => {
    const tables = rows<{ relname: string; relrowsecurity: boolean }>(
      await db.asSystem((tx) =>
        tx.execute(
          sql`select relname, relrowsecurity from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace`,
        ),
      ),
    );
    const byName = new Map(tables.map((t) => [t.relname, t.relrowsecurity]));
    for (const t of [
      "organizations",
      "users",
      "memberships",
      "sessions",
      "api_keys",
      "signers",
      "vrf_keys",
      "batches",
      "intakes",
      "coas",
      "chain_ops",
      "chain_records",
      "evidence_leaves",
      "evidence_batches",
      "seals",
      "seal_leaves",
      "audit_log",
      "idempotency_keys",
      "chain_txs",
      "alerts",
      "chain_cursors",
    ]) {
      expect(byName.get(t), t).toBe(true);
    }
  });

  test("every table with org_id, now or added later, has row-level security and the org policy", async () => {
    const tables = rows<{ table_name: string }>(
      await db.asSystem((tx) =>
        tx.execute(
          sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'org_id'`,
        ),
      ),
    ).map((r) => r.table_name);
    expect(tables.length).toBeGreaterThan(15);
    const secured = new Map(
      rows<{ relname: string; relrowsecurity: boolean }>(
        await db.asSystem((tx) =>
          tx.execute(
            sql`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace`,
          ),
        ),
      ).map((r) => [r.relname, r.relrowsecurity]),
    );
    const policies = new Map(
      rows<{ tablename: string; qual: string }>(
        await db.asSystem((tx) =>
          tx.execute(
            sql`select tablename, qual from pg_policies where policyname = 'org_isolation'`,
          ),
        ),
      ).map((r) => [r.tablename, r.qual]),
    );
    for (const t of tables) {
      expect(secured.get(t), `${t}: row-level security`).toBe(true);
      expect(policies.get(t), `${t}: org_isolation policy`).toMatch(/current_org\(\)/);
    }
  });

  test("every column in the typed schema exists in the database", async () => {
    const cols = rows<{ table_name: string; column_name: string }>(
      await db.asSystem((tx) =>
        tx.execute(
          sql`select table_name, column_name from information_schema.columns where table_schema = 'public'`,
        ),
      ),
    );
    const have = new Set(cols.map((c) => `${c.table_name}.${c.column_name}`));
    for (const table of Object.values(schema)) {
      const t = table as unknown as Record<symbol, string> & Record<string, { name?: string }>;
      const tableName = (table as unknown as { [k: symbol]: string })[Symbol.for("drizzle:Name")];
      for (const col of Object.values(t)) {
        if (col && typeof col === "object" && "name" in col && typeof col.name === "string") {
          expect(have.has(`${tableName}.${col.name}`), `${tableName}.${col.name}`).toBe(true);
        }
      }
    }
  });

  // T20: row-level security: one organization neither reads nor writes another's rows.
  test("an organization sees only its own rows, and cannot write another's", async () => {
    const a = await newOrg(db);
    const b = await newOrg(db);
    await db.withOrg(a, (tx) => tx.insert(users).values(newUser(a, "a@a.example")));
    await db.withOrg(b, (tx) => tx.insert(users).values(newUser(b, "b@b.example")));

    const seenByA = await db.withOrg(a, (tx) => tx.select().from(users));
    expect(seenByA.map((u) => u.email)).toEqual(["a@a.example"]);
    const orgsSeenByA = rows<{ id: string }>(
      await db.withOrg(a, (tx) => tx.execute(sql`select id from organizations`)),
    );
    expect(orgsSeenByA.map((o) => o.id)).toEqual([a]);

    await expect(
      db.withOrg(a, (tx) => tx.insert(users).values(newUser(b, "intruder@b.example"))),
    ).rejects.toThrow();
    const seenByB = await db.withOrg(b, (tx) => tx.select().from(users));
    expect(seenByB.map((u) => u.email)).toEqual(["b@b.example"]);
  });

  test("without an organization, the app role sees nothing", async () => {
    await newOrg(db);
    const r = rows<{ n: number }>(
      await db.asSystem(async (tx) => {
        await tx.execute(sql`set local role app`);
        return tx.execute(sql`select count(*)::int as n from users`);
      }),
    );
    expect(r[0]?.n).toBe(0);
  });

  test("withOrg refuses something that is not an organization id", async () => {
    await expect(db.withOrg("x' or 1=1 --", async () => 1)).rejects.toThrow(
      /not an organization id/,
    );
  });

  test("creating an organization starts its audit chain; operator appends chain per organization", async () => {
    const a = await newOrg(db);
    const b = await newOrg(db);
    // As the owner, row-level security filters nothing, so the head must be found by org_id.
    await db.asSystem((tx) =>
      // a is the older organization: the newest entry overall is b's, not a's.
      appendAudit(tx, a, { actor: "operator", action: "test", subject: "x" }, new Date()),
    );
    for (const org of [a, b]) {
      const log = (await db.asSystem((tx) =>
        tx.select().from(auditLog).where(eq(auditLog.orgId, org)).orderBy(asc(auditLog.seq)),
      )) as (AuditEntry & { orgId: string })[];
      expect(log[0]).toMatchObject({
        action: "org.create",
        actor: "operator",
        subject: `org:${org}`,
      });
      expect(verifyAuditChain(log)).toEqual({ ok: true });
    }
  });

  test("the audit log is append-only, for the app role and for the owner", async () => {
    const a = await newOrg(db);
    await db.withOrg(a, (tx) =>
      appendAudit(tx, a, { actor: "test", action: "test", subject: "test" }, new Date()),
    );
    await expect(
      db.withOrg(a, (tx) => tx.execute(sql`update audit_log set actor = 'x'`)),
    ).rejects.toThrow();
    await expect(db.withOrg(a, (tx) => tx.execute(sql`delete from audit_log`))).rejects.toThrow();
    await rejectsWith(
      db.asSystem((tx) => tx.execute(sql`update audit_log set actor = 'x' where org_id = ${a}`)),
      /append-only/,
    );
    await rejectsWith(
      db.asSystem((tx) => tx.execute(sql`delete from audit_log where org_id = ${a}`)),
      /append-only/,
    );
  });

  test("createOrganization validates its input", async () => {
    await expect(newOrg(db, "Bad Slug")).rejects.toThrow(/slug/);
    await expect(
      createOrganization(db, {
        slug: "ok-slug-x",
        name: "x",
        chainId: 1,
        registry: "nope",
        issuerId: 1,
        domain: "d",
        verifyBaseUrl: "https://d",
      }),
    ).rejects.toThrow(/registry/);
    await expect(
      createOrganization(db, {
        slug: "ok-slug-y",
        name: "x",
        chainId: 1,
        registry: `0x${"11".repeat(20)}`,
        issuerId: 1,
        domain: "d",
        verifyBaseUrl: "https://d",
        profile: "us-ca-cannabis",
      }),
    ).rejects.toThrow();
  });

  test("moving to another chain keeps the old registry, queues a link on each, and is audited (spec 8.7)", async () => {
    const orgId = await newOrg(db);
    await db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { signerOnChain: { address: "0x01" }, retentionYears: 9 } })
        .where(eq(organizations.id, orgId)),
    );
    await setSealer(db, orgId, {
      chainId: 1,
      registry: `0x${"55".repeat(20)}`,
      issuerId: 9,
      fromBlock: 0,
    });
    const to = { chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 3 };
    // Operations are routed by chain: not the same chain, nor the seal chain.
    await expect(moveRecordsChain(db, orgId, { ...to, chainId: 8453 }, 500)).rejects.toThrow(
      /another chain/,
    );
    await expect(moveRecordsChain(db, orgId, { ...to, chainId: 1 }, 500)).rejects.toThrow(
      /seal chain/,
    );
    // A lab that seals says where the new registry's chain of seals starts.
    await expect(moveRecordsChain(db, orgId, to, 500)).rejects.toThrow(/fromBlock/);
    const moved = await moveRecordsChain(db, orgId, { ...to, fromBlock: 42 }, 500);
    const [org] = await db.asSystem((tx) =>
      tx.select().from(organizations).where(eq(organizations.id, orgId)),
    );
    expect([org?.chainId, org?.registry, org?.issuerId, org?.sealFromBlock]).toEqual([
      10,
      to.registry,
      3,
      42,
    ]);
    // The old registry's view on the chain goes; the lab's own settings stay.
    expect(org?.settings).toMatchObject({ retentionYears: 9 });
    expect(org?.settings).not.toHaveProperty("signerOnChain");
    expect(pastRecordsOf(org?.settings)).toEqual([
      { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 1, toBlock: 500, fromBlock: 0 },
    ]);
    const ops = await db.asSystem((tx) =>
      tx.select().from(chainOps).where(eq(chainOps.orgId, orgId)),
    );
    expect(ops.map((o) => [o.chainId, o.recordHash, (o.payload as { kind: number }).kind])).toEqual(
      [
        [10, moved.links.onNew, 4],
        [8453, moved.links.onOld, 4],
      ],
    );
    const [entry] = await db.asSystem((tx) =>
      tx.select().from(auditLog).where(eq(auditLog.orgId, orgId)).orderBy(sql`seq desc`).limit(1),
    );
    expect(entry?.action).toBe("org.records.move");
    // Back to a chain it has left is refused: its operations would go to the old registry.
    await expect(
      moveRecordsChain(db, orgId, { ...to, chainId: 8453, issuerId: 4 }, 900),
    ).rejects.toThrow(/already holds a past registry/);
  });

  test("a registry link is revoked on both registries, and the old chain stays for changes", async () => {
    const orgId = await newOrg(db);
    const to = { chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 3 };
    await expect(revokeRegistryLink(db, orgId, 10)).rejects.toThrow(/no past registry/);
    const moved = await moveRecordsChain(db, orgId, to, 500);
    await expect(revokeRegistryLink(db, orgId, 999)).rejects.toThrow(/no past registry/);
    const out = await revokeRegistryLink(db, orgId, 8453, new Date("2026-12-19T00:00:00Z"));
    // The revoked records are the links the move queued, one on each registry.
    expect(out.links).toEqual({ onCurrent: moved.links.onNew, onPast: moved.links.onOld });
    const [org] = await db.asSystem((tx) =>
      tx.select().from(organizations).where(eq(organizations.id, orgId)),
    );
    expect(pastRecordsOf(org?.settings)[0]?.unlinkedAt).toBe("2026-12-19T00:00:00.000Z");
    const ops = await db.asSystem((tx) =>
      tx.select().from(chainOps).where(eq(chainOps.orgId, orgId)),
    );
    expect(ops.filter((o) => o.op === "revoke").map((o) => [o.chainId, o.recordHash])).toEqual([
      [10, moved.links.onNew],
      [8453, moved.links.onOld],
    ]);
    const [entry] = await db.asSystem((tx) =>
      tx.select().from(auditLog).where(eq(auditLog.orgId, orgId)).orderBy(sql`seq desc`).limit(1),
    );
    expect(entry?.action).toBe("org.records.unlink");
    await expect(revokeRegistryLink(db, orgId, 8453)).rejects.toThrow(/already revoked/);
  });
});

describe("migrations and the operator command", () => {
  test("reopening a data directory applies nothing twice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vcoa-db-"));
    const first = await openDatabase({ dataDir: dir });
    const id = await newOrg(first);
    await first.close();
    const second = await openDatabase({ dataDir: dir });
    const orgs = rows<{ id: string }>(
      await second.asSystem((tx) => tx.execute(sql`select id from organizations`)),
    );
    expect(orgs.map((o) => o.id)).toEqual([id]);
    await second.close();
  });

  test("org:create prints the new organization's id", () => {
    const dir = mkdtempSync(join(tmpdir(), "vcoa-cli-"));
    const r = spawnSync(
      process.execPath,
      [
        "--conditions=source",
        new URL("../src/cli.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
        "org:create",
        "--slug",
        "demo-lab",
        "--name",
        "Demo Lab",
        "--chain",
        "8453",
        "--registry",
        `0x${"AB".repeat(20)}`,
        "--issuer",
        "3",
        "--domain",
        "demolab.example",
        "--base-url",
        "https://verify.demolab.example",
        "--profile",
        "us-tx-hemp",
      ],
      { encoding: "utf8", env: { ...process.env, PGLITE_DIR: dir, DATABASE_URL: "" } },
    );
    expect(r.stderr).toBe("");
    expect(r.stdout.trim()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("a PGlite backup (plan P8.8)", () => {
  test("dump() is a backup: a database opened from it has what it had then, and nothing after", async () => {
    const db = await openDatabase();
    const before = await newOrg(db, "backed-up");
    const backup = await (db.dump as NonNullable<Database["dump"]>)();
    await newOrg(db, "after-backup");
    const restored = await openDatabase({ loadDataDir: backup });
    const slugs = await restored.asSystem((tx) =>
      tx.select({ id: organizations.id, slug: organizations.slug }).from(organizations),
    );
    expect(slugs).toEqual([{ id: before, slug: "backed-up" }]);
    // Migrations already applied are not applied again.
    await restored.close();
    await db.close();
  });
});

describe("the service's own login", () => {
  test("reads and writes across organizations, and can change nothing in the schema", async () => {
    const db = await openDatabase();
    const a = await newOrg(db);
    const b = await newOrg(db);
    await provisionServiceLogin(db, "vcoa_service", "a-long-password-for-the-test-1234");
    // Again, as after a migration: nothing breaks.
    await provisionServiceLogin(db, "vcoa_service", "a-long-password-for-the-test-1234");
    await expect(provisionServiceLogin(db, "Bad Role", "x".repeat(30))).rejects.toThrow(/role/);
    await expect(provisionServiceLogin(db, "vcoa_service", "short")).rejects.toThrow(/password/);
    const as = async <T>(fn: (tx: import("../src/index.ts").Tx) => Promise<T>) =>
      db.asSystem(async (tx) => {
        await tx.execute(sql`set local role vcoa_service`);
        return fn(tx);
      });
    // Across organizations, as the worker and the sign-in lookup need.
    const orgs = rows<{ id: string }>(
      await as((tx) => tx.execute(sql`select id from organizations`)),
    );
    expect(orgs.map((o) => o.id)).toEqual(expect.arrayContaining([a, b]));
    // Not the schema: no table made, none dropped, none emptied, no role made.
    await rejectsWith(
      as((tx) => tx.execute(sql`create table sneaky (x int)`)),
      /permission denied/,
    );
    await rejectsWith(
      as((tx) => tx.execute(sql`drop table organizations`)),
      /must be owner|permission denied/,
    );
    await rejectsWith(
      as((tx) => tx.execute(sql`truncate audit_log`)),
      /permission denied/,
    );
    await rejectsWith(
      as((tx) => tx.execute(sql`create role other login`)),
      /permission denied/,
    );
    await rejectsWith(
      as((tx) => tx.execute(sql`alter table organizations disable row level security`)),
      /must be owner|permission denied/,
    );
    // The audit log stays append-only for it too.
    await rejectsWith(
      as((tx) => tx.execute(sql`delete from audit_log`)),
      /append-only|audit/i,
    );
    await db.close();
  });
});

// PostgreSQL only (CI's Linux job): a service started with DB_MIGRATE=0 checks the schema and
// does not change it.
describe.skipIf(!process.env["DATABASE_URL"])("a service that does not migrate", () => {
  test("starts on a schema that is current; refuses one that is behind", async () => {
    const url = process.env["DATABASE_URL"] as string;
    const current = await openDatabase({ url });
    await current.close();
    const checking = await openDatabase({ url, migrate: false });
    await checking.close();
    // Behind: take the newest migration's record away, as if it had not been applied.
    const owner = await openDatabase({ url });
    const last = rows<{ name: string }>(
      await owner.asSystem((tx) =>
        tx.execute(sql`select name from schema_migrations order by name desc limit 1`),
      ),
    )[0]?.name as string;
    await owner.asSystem((tx) =>
      tx.execute(sql`delete from schema_migrations where name = ${last}`),
    );
    await expect(openDatabase({ url, migrate: false })).rejects.toThrow(/behind/);
    // The owner's login puts it right.
    await (await openDatabase({ url })).close();
    await owner.close();
  });
});
