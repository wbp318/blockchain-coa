#!/usr/bin/env node
// Operator commands for the worker.
//   signer:create --org <slug>
//     Development only: a new signing key in the secret store, registered as the organization's
//     active signer.
//   signer:register-kms --org <slug> --key-id <key>
//     Production (plans P8.1, P8.2): a key already made in the key service, registered as the
//     organization's active signer; its address comes from the key. Azure Key Vault: the key's
//     name (an EC-HSM key on P-256K); AWS KMS (KEY_SERVICE=aws): its id or ARN.
//   Each prints the address and the setSigner call the issuer admin sends to authorize it.
import { parseArgs } from "node:util";
import { prepareSetSigner } from "@vcoa/chain";
import { openDatabase, organizations, secretStoreFromEnv, storageFromEnv } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { keyServiceFromEnv } from "./kms-signer.ts";
import { createDevSigner, registerKmsSigner } from "./signers.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: { org: { type: "string" }, "key-id": { type: "string" } },
});
const known =
  (command === "signer:create" && values.org) ||
  (command === "signer:register-kms" && values.org && values["key-id"]);
if (!known) {
  process.stderr.write(
    "usage:\n  signer:create --org <slug>\n  signer:register-kms --org <slug> --key-id <key>\n",
  );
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
  const { address } =
    command === "signer:create"
      ? await createDevSigner(db, secretStoreFromEnv(env, storageFromEnv(env)), org.id, org.chainId)
      : await registerKmsSigner(
          db,
          keyServiceFromEnv(env),
          org.id,
          org.chainId,
          values["key-id"] as string,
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
