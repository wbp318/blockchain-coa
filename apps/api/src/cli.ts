#!/usr/bin/env node
// Operator commands for the API.
//   user:create --org <slug> --email <e> --name <n> --roles admin[,approver...]
// The password comes from VCOA_PASSWORD, or a random one is generated and printed once.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { openDatabase, organizations } from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Role } from "./auth/principal.ts";
import { createUser } from "./users.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    org: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    roles: { type: "string" },
  },
});
if (command !== "user:create" || !values.org || !values.email || !values.name || !values.roles) {
  process.stderr.write(
    "usage: user:create --org <slug> --email <e> --name <n> --roles admin[,approver...]\n",
  );
  process.exit(2);
}
const db = await openDatabase({
  ...(process.env["DATABASE_URL"] ? { url: process.env["DATABASE_URL"] } : {}),
  ...(process.env["PGLITE_DIR"] ? { dataDir: process.env["PGLITE_DIR"] } : {}),
});
try {
  const [org] = await db.asSystem((tx) =>
    tx
      .select()
      .from(organizations)
      .where(eq(organizations.slug, values.org as string)),
  );
  if (org === undefined) throw new Error(`no organization ${values.org}`);
  const generated = process.env["VCOA_PASSWORD"] === undefined;
  const password = process.env["VCOA_PASSWORD"] ?? randomBytes(18).toString("base64url");
  const id = await createUser(
    db,
    org.id,
    { email: values.email, name: values.name, password, roles: values.roles.split(",") as Role[] },
    "operator",
  );
  process.stdout.write(`${id}\n${generated ? `password (shown once): ${password}\n` : ""}`);
} finally {
  await db.close();
}
