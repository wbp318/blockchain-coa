#!/usr/bin/env node
// Operator commands for the API. The database is DATABASE_URL, or PGLITE_DIR.
//   user:create    --org <slug> --email <e> --name <n> --roles admin[,approver...]
//                  The password comes from VCOA_PASSWORD, or a random one is printed once.
//   vrf-key:create --org <slug> --key-id <id>
//                  Development: the secret goes to SECRETS_DIR (default .data/secrets).
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { openDatabase, organizations } from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Role } from "./auth/principal.ts";
import { createVrfKey } from "./batches.ts";
import { FileSecretStore } from "./secrets.ts";
import { createUser } from "./users.ts";

const USAGE = `usage:
  user:create    --org <slug> --email <e> --name <n> --roles admin[,approver...]
  vrf-key:create --org <slug> --key-id <id>
`;

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    org: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    roles: { type: "string" },
    "key-id": { type: "string" },
  },
});
const usage = (): never => {
  process.stderr.write(USAGE);
  process.exit(2);
};
if (!values.org) usage();
if (command === "user:create" && !(values.email && values.name && values.roles)) usage();
if (command === "vrf-key:create" && !values["key-id"]) usage();
if (command !== "user:create" && command !== "vrf-key:create") usage();

const env = process.env;
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
});
try {
  const [org] = await db.asSystem((tx) =>
    tx
      .select()
      .from(organizations)
      .where(eq(organizations.slug, values.org as string)),
  );
  if (org === undefined) throw new Error(`no organization ${values.org}`);
  if (command === "user:create") {
    const generated = env["VCOA_PASSWORD"] === undefined;
    const password = env["VCOA_PASSWORD"] ?? randomBytes(18).toString("base64url");
    const id = await createUser(
      db,
      org.id,
      {
        email: values.email as string,
        name: values.name as string,
        password,
        roles: (values.roles as string).split(",") as Role[],
      },
      "operator",
    );
    process.stdout.write(`${id}\n${generated ? `password (shown once): ${password}\n` : ""}`);
  } else {
    const secrets = new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets");
    const { keyId, publicKey } = await createVrfKey(
      db,
      secrets,
      org.id,
      values["key-id"] as string,
    );
    process.stdout.write(`${keyId} ${publicKey}\n`);
  }
} finally {
  await db.close();
}
