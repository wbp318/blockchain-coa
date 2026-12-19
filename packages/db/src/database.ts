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
  /**
   * PGlite only: the whole database as one archive, a backup a later `openDatabase` can start
   * from (`loadDataDir`). PostgreSQL is backed up by its host (spec 9.8).
   */
  dump?(): Promise<Blob>;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** postgres://... for PostgreSQL. Absent: PGlite. */
  url?: string;
  /** PGlite data directory. Absent: in memory. */
  dataDir?: string;
  /** Apply pending migrations on open. Default true. */
  migrate?: boolean;
  /** PGlite only: start from a backup made with `dump()`, as a restore does. */
  loadDataDir?: Blob;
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
  let dump: Database["dump"];
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 10 });
    drz = drizzleNodePg(pool, { schema }) as unknown as Tx;
    close = () => pool.end();
    kind = "postgres";
    if (options.migrate !== false) {
      const client = await pool.connect();
      try {
        await client.query("select pg_advisory_lock(hashtextextended('vcoa:migrations', 0))");
        await migrate(async (text) => (await client.query(text)).rows ?? []);
      } finally {
        await client.query("select pg_advisory_unlock(hashtextextended('vcoa:migrations', 0))");
        client.release();
      }
    } else {
      // Migrations are run apart (with the owner's login), so the service's own login needs no
      // right to change the schema. It must still not start against a schema that is behind.
      let applied = new Set<string>();
      try {
        applied = new Set(
          (await pool.query<{ name: string }>("select name from schema_migrations")).rows.map(
            (r) => r.name,
          ),
        );
      } catch {
        // No table yet: nothing is applied.
      }
      const pending = pendingMigrations(applied);
      if (pending.length > 0) {
        await pool.end();
        throw new Error(
          `the database is behind: ${pending.length} migration(s) not applied (${pending[0]}...). Run \`migrate\` with the owner's login first`,
        );
      }
    }
  } else {
    const client = new PGlite({
      ...(options.dataDir ? { dataDir: options.dataDir } : {}),
      ...(options.loadDataDir ? { loadDataDir: options.loadDataDir } : {}),
    });
    drz = drizzlePglite(client, { schema }) as unknown as Tx;
    close = () => client.close();
    kind = "pglite";
    dump = () => client.dumpDataDir("none");
    if (options.migrate !== false) {
      await migrate(async (text) => {
        const results = await client.exec(text);
        return (results.at(-1)?.rows ?? []) as { name: string }[];
      });
    }
  }

  return {
    kind,
    withOrg: (orgId, fn) => drz.transaction((tx) => scoped(tx as unknown as Tx, orgId, fn)),
    asSystem: (fn) => drz.transaction((tx) => fn(tx as unknown as Tx)),
    ...(dump ? { dump } : {}),
    close,
  };
}

const MIGRATIONS = new URL("../migrations/", import.meta.url);

/** Apply every migrations/*.sql not yet applied, in name order, each in its own transaction. */
/** A raw connection to run migrations on: plain SQL in, rows out. */
type MigrationConn = (text: string) => Promise<{ name: string }[]>;

/**
 * Apply every migrations/*.sql not yet applied, in name order, each in its own transaction. On
 * PostgreSQL several processes may start at once (API, worker, CI test files), so the caller
 * holds an advisory lock on one connection around this, and the applied set is read under it.
 */
/** The migration files not in `applied`, in order: what a service that does not migrate refuses. */
export const pendingMigrations = (applied: Iterable<string>): string[] => {
  const done = new Set(applied);
  return migrationFiles().filter((n) => !done.has(n));
};

const migrationFiles = (): string[] =>
  readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();

async function migrate(conn: MigrationConn): Promise<void> {
  await conn(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const applied = new Set((await conn("select name from schema_migrations")).map((r) => r.name));
  for (const name of migrationFiles()) {
    if (applied.has(name)) continue;
    const text = readFileSync(new URL(name, MIGRATIONS), "utf8");
    await conn(`begin;
${text}
insert into schema_migrations (name) values ('${name}');
commit;`);
  }
}
