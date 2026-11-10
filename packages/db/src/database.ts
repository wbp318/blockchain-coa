// One interface over PGlite (tests, local development) and PostgreSQL (production, CI), with
// organization scoping built in (spec 5.1, 9.7).
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import { schema } from "./schema.ts";

type Schema = typeof schema;
/** A Drizzle handle inside a transaction. The same type for both drivers. */
export type Tx = PgDatabase<PgQueryResultHKT, Schema>;

export interface Database {
  readonly kind: "pglite" | "postgres";
  /**
   * Run `fn` in one transaction as the role `app`, confined by row-level security to one
   * organization. Every request handler uses this.
   */
  withOrg<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Run `fn` in one transaction as the owning role, not confined. Operator tasks only. */
  asSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** postgres://... for PostgreSQL. Absent: PGlite. */
  url?: string;
  /** PGlite data directory. Absent: in memory. */
  dataDir?: string;
  /** Apply pending migrations on open. Default true. */
  migrate?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function scoped<T>(tx: Tx, orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID.test(orgId)) throw new Error(`not an organization id: ${orgId}`);
  await tx.execute(sql`set local role app`);
  await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
  return fn(tx);
}

export async function openDatabase(options: OpenOptions = {}): Promise<Database> {
  let drz: Tx;
  let close: () => Promise<void>;
  let kind: Database["kind"];
  let rawExec: (text: string) => Promise<void>;

  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 10 });
    drz = drizzleNodePg(pool, { schema }) as unknown as Tx;
    close = () => pool.end();
    kind = "postgres";
    rawExec = async (text) => {
      await pool.query(text);
    };
  } else {
    const client = options.dataDir ? new PGlite(options.dataDir) : new PGlite();
    drz = drizzlePglite(client, { schema }) as unknown as Tx;
    close = () => client.close();
    kind = "pglite";
    rawExec = async (text) => {
      await client.exec(text);
    };
  }

  if (options.migrate !== false) await migrate(rawExec, drz);

  return {
    kind,
    withOrg: (orgId, fn) => drz.transaction((tx) => scoped(tx as unknown as Tx, orgId, fn)),
    asSystem: (fn) => drz.transaction((tx) => fn(tx as unknown as Tx)),
    close,
  };
}

const MIGRATIONS = new URL("../migrations/", import.meta.url);

/** Apply every migrations/*.sql not yet applied, in name order, each in its own transaction. */
async function migrate(rawExec: (text: string) => Promise<void>, drz: Tx): Promise<void> {
  await rawExec(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const result = (await drz.execute(sql`select name from schema_migrations`)) as unknown as {
    rows: { name: string }[];
  };
  const applied = new Set(result.rows.map((r) => r.name));
  for (const name of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (applied.has(name)) continue;
    const text = readFileSync(new URL(name, MIGRATIONS), "utf8");
    await rawExec(
      `begin;\n${text}\ninsert into schema_migrations (name) values ('${name}');\ncommit;`,
    );
  }
}
