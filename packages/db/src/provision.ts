// The service's own database login (spec 9.8, docs/security.md "Open items"): a login that can
// read and write the tables and use the `app` role, and nothing else. It does not own the tables
// and cannot create, alter, or drop anything, so the process that serves requests cannot change
// the schema; migrations are run apart, with the owner's login (`migrate` in cli.ts). The audit
// log stays append-only for every login, by its triggers (migration 0001), and the service has no
// TRUNCATE right.
//
// It needs BYPASSRLS: operator tasks (finding a session by its token, listing organizations for
// the worker) read across organizations as the connecting login, and request handling then
// switches to `app`, which row-level security confines. A role that may not be given BYPASSRLS
// (some hosts keep that for a superuser) cannot run the service this way; the owner's login stays
// in use until the host allows it.
import { sql } from "drizzle-orm";
import type { Database } from "./database.ts";

const ROLE_RE = /^[a-z_][a-z0-9_]{2,40}$/;

/**
 * Make (or update the password of) the service login, and grant it what it needs on the tables
 * that exist now, and on the owner's later ones. Safe to run again after every migration.
 */
export async function provisionServiceLogin(
  db: Database,
  role: string,
  password: string,
): Promise<void> {
  if (!ROLE_RE.test(role)) throw new Error("role: lowercase letters, digits, and _, 3 to 41 long");
  if (password.length < 24) throw new Error("password: at least 24 characters");
  await db.asSystem(async (tx) => {
    const run = async (statement: ReturnType<typeof sql>) => {
      const built = (await tx.execute(statement)) as unknown as { rows: { s: string }[] };
      await tx.execute(sql.raw(built.rows[0]?.s as string));
    };
    const [exists] = (
      (await tx.execute(sql`select 1 as x from pg_roles where rolname = ${role}`)) as unknown as {
        rows: unknown[];
      }
    ).rows;
    await run(
      exists === undefined
        ? sql`select format('create role %I login nosuperuser nocreatedb nocreaterole noinherit bypassrls password %L', ${role}::text, ${password}::text) as s`
        : sql`select format('alter role %I login nosuperuser nocreatedb nocreaterole noinherit bypassrls password %L', ${role}::text, ${password}::text) as s`,
    );
    for (const template of [
      "grant app to %I",
      "grant usage on schema public to %I",
      "grant select, insert, update, delete on all tables in schema public to %I",
      "grant usage, select on all sequences in schema public to %I",
      // Tables a later migration makes, made by this login's owner, come with the same rights.
      "alter default privileges in schema public grant select, insert, update, delete on tables to %I",
      "alter default privileges in schema public grant usage, select on sequences to %I",
    ]) {
      await run(sql`select format(${template}::text, ${role}::text) as s`);
    }
  });
}
