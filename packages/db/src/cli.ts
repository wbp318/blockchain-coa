#!/usr/bin/env node
// Operator commands.
//   org:create --slug <s> --name <n> --chain <id> --registry <addr> --issuer <id>
//              --domain <d> --base-url <url> [--profile <p>]
//   org:sealer --slug <s> --chain <id> --registry <addr> --issuer <id> --from-block <n>
//              The organization seals into this chain under this issuer (spec 8.5), its first
//              seal starting at --from-block, the block its issuer was registered on the records
//              chain.
// The database is DATABASE_URL (PostgreSQL), or PGLITE_DIR, or an in-memory PGlite.
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { openDatabase } from "./database.ts";
import { createOrganization, setSealer } from "./organizations.ts";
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
  },
});

if (command !== "org:create" && command !== "org:sealer") {
  process.stderr.write(
    "usage:\n  org:create --slug --name --chain --registry --issuer --domain --base-url [--profile]\n  org:sealer --slug --chain --registry --issuer --from-block\n",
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
