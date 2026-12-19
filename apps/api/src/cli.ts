#!/usr/bin/env node
// Operator commands for the API. The database is DATABASE_URL, or PGLITE_DIR; secrets are in the
// store the environment names (SECRETS_MASTER_KEY for the sealed store, else SECRETS_DIR).
//   user:create     --org <slug> --email <e> --name <n> --roles admin[,approver...]
//                   The password comes from VCOA_PASSWORD, or a random one is printed once.
//   vrf-key:create  --org <slug> --key-id <id>
//                   The organization's first VRF key, active at once.
//   vrf-key:backup  --org <slug> --key-id <id> --out <file>
//   vrf-key:restore --org <slug> --in <file>
//                   An encrypted backup of a key (spec 10.2), and putting a key's secret back in
//                   the store from one. The passphrase comes from VCOA_BACKUP_PASSPHRASE.
//   vrf-key:rotate  --org <slug> [--key-id <id>]
//   vrf-key:lost    --org <slug> --key-id <id>
//                   Replace the key in use, or declare a key lost (spec 10.2). Each prepares the
//                   issuer document that says so and prints the call the issuer admin sends.
//   secrets:reseal  [--check]
//                   After the master key is replaced (runbook RB-09): write every sealed secret
//                   again under SECRETS_MASTER_KEY, opening those still under a key in
//                   SECRETS_PREVIOUS_MASTER_KEYS. With --check, only count. Every organization;
//                   exits 1 while a secret is under a previous key or cannot be opened.
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  appendAudit,
  openDatabase,
  organizations,
  SealedSecretStore,
  secretStoreFromEnv,
  storageFromEnv,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Role } from "./auth/principal.ts";
import { type Audit, type Prepared, prepareAfterKeyChange } from "./issuer-document.ts";
import { resealSecrets } from "./secrets-reseal.ts";
import { createUser } from "./users.ts";
import {
  backupVrfKey,
  createVrfKey,
  declareVrfKeyLost,
  lossNeedsNewKey,
  newKeyMaterial,
  restoreVrfKey,
  rotateVrfKey,
} from "./vrf-keys.ts";

const USAGE = `usage:
  user:create     --org <slug> --email <e> --name <n> --roles admin[,approver...]
  vrf-key:create  --org <slug> --key-id <id>
  vrf-key:backup  --org <slug> --key-id <id> --out <file>     (VCOA_BACKUP_PASSPHRASE)
  vrf-key:restore --org <slug> --in <file>                    (VCOA_BACKUP_PASSPHRASE)
  vrf-key:rotate  --org <slug> [--key-id <id>]
  vrf-key:lost    --org <slug> --key-id <id>
  secrets:reseal  [--check]                                   (SECRETS_PREVIOUS_MASTER_KEYS)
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
    out: { type: "string" },
    in: { type: "string" },
    check: { type: "boolean" },
  },
});
const usage = (): never => {
  process.stderr.write(USAGE);
  process.exit(2);
};
const needs: Record<string, (keyof typeof values)[]> = {
  "user:create": ["email", "name", "roles"],
  "vrf-key:create": ["key-id"],
  "vrf-key:backup": ["key-id", "out"],
  "vrf-key:restore": ["in"],
  "vrf-key:rotate": [],
  "vrf-key:lost": ["key-id"],
};
const required = needs[command ?? ""];
const orgFree = command === "secrets:reseal";
if (!orgFree && (required === undefined || !values.org || required.some((k) => !values[k])))
  usage();

const env = process.env;
const passphrase = () => {
  const p = env["VCOA_BACKUP_PASSPHRASE"];
  if (!p) throw new Error("set VCOA_BACKUP_PASSPHRASE to the backup's passphrase");
  return p;
};
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
  ...(env["DB_MIGRATE"] === "0" ? { migrate: false } : {}),
});
try {
  if (orgFree) {
    const store = secretStoreFromEnv(env, storageFromEnv(env));
    if (!(store instanceof SealedSecretStore))
      throw new Error("secrets:reseal is for the sealed store: set SECRETS_MASTER_KEY");
    const check = values.check === true;
    const report = await resealSecrets(db, store, { check, now: new Date() });
    let previous = 0;
    for (const [orgId, c] of report.orgs) {
      previous += c.previous;
      process.stdout.write(
        check
          ? `${orgId}: ${c.current} under the current key, ${c.previous} under a previous one\n`
          : `${orgId}: ${c.resealed} resealed, ${c.current} already under the current key\n`,
      );
    }
    for (const f of report.failed) process.stdout.write(`FAILED ${f.orgId} ${f.ref}: ${f.error}\n`);
    process.stdout.write(
      report.failed.length + previous === 0
        ? "Every secret is under the current master key; the previous keys can be removed.\n"
        : `${report.failed.length} could not be opened or written; ${previous} still under a previous key.\n`,
    );
    process.exitCode = report.failed.length + previous === 0 ? 0 : 1;
  } else {
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.slug, values.org as string)),
    );
    if (org === undefined) throw new Error(`no organization ${values.org}`);
    const secrets = secretStoreFromEnv(env, storageFromEnv(env));
    const now = new Date();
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
    } else if (command === "vrf-key:create") {
      const { keyId, publicKey } = await createVrfKey(
        db,
        secrets,
        org.id,
        values["key-id"] as string,
      );
      process.stdout.write(`${keyId} ${publicKey}\n`);
    } else if (command === "vrf-key:backup") {
      const keyId = values["key-id"] as string;
      const backup = await backupVrfKey(db, secrets, org.id, keyId, passphrase(), now);
      // Never overwrites a file: an older backup may be the only one.
      await writeFile(values.out as string, `${JSON.stringify(backup, null, 2)}\n`, { flag: "wx" });
      await db.withOrg(org.id, (tx) =>
        appendAudit(
          tx,
          org.id,
          {
            actor: "operator",
            action: "vrf-key.backup",
            subject: `vrf-key:${keyId}`,
            data: { publicKey: backup.publicKey },
          },
          now,
        ),
      );
      process.stdout.write(`wrote ${values.out}\n`);
    } else if (command === "vrf-key:rotate" || command === "vrf-key:lost") {
      const keyId = values["key-id"];
      const material =
        command === "vrf-key:rotate"
          ? await newKeyMaterial(db, secrets, org.id, now, keyId)
          : (await lossNeedsNewKey(db, org.id, keyId as string))
            ? await newKeyMaterial(db, secrets, org.id, now)
            : undefined;
      const { line, prepared } = await db.withOrg(org.id, async (tx) => {
        const audit: Audit = async (e) => {
          await appendAudit(tx, org.id, { actor: "operator", ...e }, now);
        };
        let line: string;
        if (command === "vrf-key:rotate") {
          const r = await rotateVrfKey(
            tx,
            org.id,
            material as NonNullable<typeof material>,
            now,
            audit,
          );
          line = `VRF key ${r.keyId} waits to replace ${r.replaces}`;
        } else {
          const r = await declareVrfKeyLost(tx, org.id, keyId as string, material, now, audit);
          line = `VRF key ${r.keyId} is lost${r.replacement ? `; ${r.replacement} is in use` : ""}`;
        }
        const prepared: Prepared | null = await prepareAfterKeyChange(tx, org.id, now, audit);
        return { line, prepared };
      });
      process.stdout.write(
        prepared === null
          ? `${line}\nthe lab's first issuer document will list it\n`
          : `${line}\nthe issuer admin sends, from their own wallet:\n${JSON.stringify(prepared.transaction, null, 2)}\n`,
      );
    } else {
      const input: unknown = JSON.parse(await readFile(values.in as string, "utf8"));
      const { keyId } = await restoreVrfKey(
        db,
        secrets,
        org.id,
        input,
        passphrase(),
        "operator",
        now,
      );
      process.stdout.write(`restored VRF key ${keyId}\n`);
    }
  }
} finally {
  await db.close();
}
