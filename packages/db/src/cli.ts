#!/usr/bin/env node
// Operator commands.
//   org:create --slug <s> --name <n> --chain <id> --registry <addr> --issuer <id>
//              --domain <d> --base-url <url> [--profile <p>]
//   org:sealer --slug <s> --chain <id> --registry <addr> --issuer <id> --from-block <n>
//              The organization seals into this chain under this issuer (spec 8.5), its first
//              seal starting at --from-block, the block its issuer was registered on the records
//              chain.
//   org:move-chain --slug <s> --chain <id> --registry <addr> --issuer <id> --old-to-block <n>
//                  [--from-block <n>]
//              Move the organization's records to another chain (spec 8.7; runbook RB-08): new
//              records go to the new registry; the old one, closed at --old-to-block, is kept for
//              changes to the records on it; a registry link (6.5) is queued on each. A lab
//              that seals gives --from-block, the block its issuer was registered on the new chain,
//              where the new registry's chain of seals starts (8.5).
//   org:unlink-chain --slug <s> --chain <id>
//              Revoke the registry link (6.5) between the organization's current registry and its
//              past one on <id>, on both registries, and stop listing the past one in the issuer
//              document the console prepares. The past chain stays in the worker's rounds (RB-08).
//   migrate     Apply every pending migration and stop. Run it with the owner's login before a
//              release whose services start with DB_MIGRATE=0 (they check the schema, not change it).
//   provision-login --role <name>
//              Make (or update) the service's own login, from the password in DB_SERVICE_PASSWORD
//              (never a flag): read and write on the tables and the `app` role, no right to change
//              the schema. Run it with the owner's login, again after each migration that adds a
//              table. The services then use that login in DATABASE_URL (docs/runbooks, RB-01).
// The database is DATABASE_URL (PostgreSQL), or PGLITE_DIR, or an in-memory PGlite.
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { openDatabase } from "./database.ts";
import {
  createOrganization,
  moveRecordsChain,
  revokeRegistryLink,
  setSealer,
} from "./organizations.ts";
import { provisionServiceLogin } from "./provision.ts";
import { organizations } from "./schema.ts";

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
    "from-block": { type: "string" },
    "old-to-block": { type: "string" },
    role: { type: "string" },
  },
});

if (
  command !== "org:create" &&
  command !== "org:sealer" &&
  command !== "org:move-chain" &&
  command !== "org:unlink-chain" &&
  command !== "migrate" &&
  command !== "provision-login"
) {
  process.stderr.write(
    "usage:\n  org:create --slug --name --chain --registry --issuer --domain --base-url [--profile]\n  org:sealer --slug --chain --registry --issuer --from-block\n  org:move-chain --slug --chain --registry --issuer --old-to-block [--from-block]\n  org:unlink-chain --slug --chain\n  migrate\n  provision-login --role <name>   (password in DB_SERVICE_PASSWORD)\n",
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
  if (command === "org:move-chain") {
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.slug, need("slug"))),
    );
    if (org === undefined) throw new Error(`no organization ${values.slug}`);
    const moved = await moveRecordsChain(
      db,
      org.id,
      {
        chainId: Number(need("chain")),
        registry: need("registry"),
        issuerId: Number(need("issuer")),
        ...(values["from-block"] === undefined ? {} : { fromBlock: Number(values["from-block"]) }),
      },
      Number(need("old-to-block")),
    );
    process.stdout.write(
      `${org.slug} now records on chain ${values.chain}; chain ${moved.from.chainId} is kept for changes to the records on it\nregistry links queued: ${moved.links.onNew} on the new registry, ${moved.links.onOld} on the old\n`,
    );
    process.exit(0);
  }
  if (command === "migrate") {
    // Opening applies what is pending; there is nothing more to do.
    process.stdout.write("the schema is up to date\n");
    process.exit(0);
  }
  if (command === "provision-login") {
    const password = process.env["DB_SERVICE_PASSWORD"];
    if (password === undefined || password === "") {
      process.stderr.write("set DB_SERVICE_PASSWORD (24 characters or more)\n");
      process.exit(2);
    }
    await provisionServiceLogin(db, need("role"), password);
    process.stdout.write(
      `${values.role} can read and write the tables and use the app role, and change nothing else; give it to the services in DATABASE_URL and start them with DB_MIGRATE=0\n`,
    );
    process.exit(0);
  }
  if (command === "org:unlink-chain") {
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.slug, need("slug"))),
    );
    if (org === undefined) throw new Error(`no organization ${values.slug}`);
    const out = await revokeRegistryLink(db, org.id, Number(need("chain")));
    process.stdout.write(
      `${org.slug}: the link to the registry on chain ${out.past.chainId} is revoked\nrevocations queued: ${out.links.onCurrent} on the current registry, ${out.links.onPast} on the past one\n`,
    );
    process.exit(0);
  }
  if (command === "org:sealer") {
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.slug, need("slug"))),
    );
    if (org === undefined) throw new Error(`no organization ${values.slug}`);
    await setSealer(db, org.id, {
      chainId: Number(need("chain")),
      registry: need("registry"),
      issuerId: Number(need("issuer")),
      fromBlock: Number(need("from-block")),
    });
    process.stdout.write(`${org.slug} seals into chain ${values.chain}\n`);
    process.exit(0);
  }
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
