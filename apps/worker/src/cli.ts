#!/usr/bin/env node
// Operator commands for the worker.
//   signer:create --org <slug>
//     Development only: a new signing key in SECRETS_DIR (default .data/secrets), registered as
//     the organization's active signer. Prints its address and the setSigner call the issuer
//     admin sends to authorize it. Production keys live in the key service (plan P8.1).
import { parseArgs } from "node:util";
import { prepareSetSigner } from "@vcoa/chain";
import { FileSecretStore, openDatabase, organizations } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { createDevSigner } from "./signers.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({ args: rest, options: { org: { type: "string" } } });
if (command !== "signer:create" || !values.org) {
  process.stderr.write("usage: signer:create --org <slug>\n");
  process.exit(2);
}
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
  const { address } = await createDevSigner(
    db,
    new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets"),
    org.id,
    org.chainId,
  );
  const call = prepareSetSigner({
    chainId: org.chainId,
    registry: org.registry as `0x${string}`,
    issuerId: org.issuerId,
    signer: address,
  });
  process.stdout.write(
    `${address}\nauthorize it from the issuer admin's wallet:\n${JSON.stringify(call, null, 2)}\n`,
  );
} finally {
  await db.close();
}
