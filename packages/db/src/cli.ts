#!/usr/bin/env node
// Operator commands.
//   org:create --slug <s> --name <n> --chain <id> --registry <addr> --issuer <id>
//              --domain <d> --base-url <url> [--profile <p>]
// The database is DATABASE_URL (PostgreSQL), or PGLITE_DIR, or an in-memory PGlite.
import { parseArgs } from "node:util";
import { openDatabase } from "./database.ts";
import { createOrganization } from "./organizations.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    slug: { type: "string" },
    name: { type: "string" },
    chain: { type: "string" },
    registry: { type: "string" },
    issuer: { type: "string" },
    domain: { type: "string" },
    "base-url": { type: "string" },
    profile: { type: "string" },
  },
});

if (command !== "org:create") {
  process.stderr.write(
    "usage: org:create --slug --name --chain --registry --issuer --domain --base-url [--profile]\n",
  );
  process.exit(2);
}
const need = (k: keyof typeof values) => {
  const v = values[k];
  if (typeof v !== "string") {
    process.stderr.write(`--${k} is required\n`);
    process.exit(2);
  }
  return v;
};
const db = await openDatabase({
  ...(process.env["DATABASE_URL"] ? { url: process.env["DATABASE_URL"] } : {}),
  ...(process.env["PGLITE_DIR"] ? { dataDir: process.env["PGLITE_DIR"] } : {}),
});
try {
  const id = await createOrganization(db, {
    slug: need("slug"),
    name: need("name"),
    chainId: Number(need("chain")),
    registry: need("registry"),
    issuerId: Number(need("issuer")),
    domain: need("domain"),
    verifyBaseUrl: need("base-url"),
    ...(values.profile ? { profile: values.profile } : {}),
  });
  process.stdout.write(`${id}\n`);
} finally {
  await db.close();
}
