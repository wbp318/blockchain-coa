#!/usr/bin/env node
// The shared batch-reference authority (spec 14.1; plan P12.2), as a process of its own. It has no
// database. Configuration from the environment:
//   AUTHORITY_ISSUER        <chain id>:<registry>:<issuer id>, the authority's own issuer
//   AUTHORITY_KEYS_SECRET   production: the keys as a sealed secret (sealed:<name>), in the store
//                           SECRETS_MASTER_KEY and the storage settings name, as the lab API's VRF
//                           keys are (spec 10.2); the master key is the operator's, in a vault
//   AUTHORITY_KEYS_FILE     development: the VRF keys as a file, { keys: [{ id, secretKey, status }] },
//                           one active, readable by this process alone; or the same JSON in
//                           AUTHORITY_KEYS
//   AUTHORITY_LABS_FILE     the labs that may ask: { labs: [{ issuer, tokenSha256 }] }
//   AUTHORITY_METADATA_FILE the issuer metadata document, served byte for byte (it must hash to
//                           the issuer's on-chain metadataHash, and carry the keys' public keys)
//   AUTHORITY_LICENSED_FILE optional: the regulator's list of licensed labs; a lab not on it is
//                           refused (403) within a minute of the list changing
//   PORT, HOST              default 8788, 127.0.0.1: put TLS in front, the token is a bearer secret
// Operator commands (the first argument; `serve` is the default):
//   key:create --out <file> --id <key id>     a new keys file with one active key; prints its
//                                             public key for the issuer metadata
//   key:show --keys <file> | --secret <ref>   the public keys, by id
//   key:create --sealed <name> --id <key id>  the same, sealed under the master key (production);
//                                             prints the reference for AUTHORITY_KEYS_SECRET
//   key:rotate --secret <ref> --to <name> --id <new key id>
//                                             a new key, active, the old one retired, sealed as a
//                                             new secret (a secret is never changed); prints the
//                                             new public key, which the issuer metadata must carry
//                                             before the service is pointed at the new reference
//   lab:add --labs <file> --issuer <chain:registry:id>
//                                             a credential for a lab: prints the token once, keeps
//                                             its hash
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { generateVrfKey } from "@vcoa/core";
import { requireOwnerAuthorization, secretStoreFromEnv, storageFromEnv } from "@vcoa/db";
import {
  createBatchAuthorityService,
  issuerArg,
  licensedFromFile,
  mintLabToken,
  newAuthorityKeys,
  openSealedKeys,
  parseKeys,
  parseLabs,
  publicKeys,
  rotateAuthorityKeys,
  sealKeys,
} from "./batch-authority-service.ts";

const env = process.env;

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/** The sealed store the environment names: the lab API's, with the master key from the operator. */
function vault() {
  const storage = storageFromEnv(env);
  if (!env["SECRETS_MASTER_KEY"])
    throw new Error(
      "sealed keys need SECRETS_MASTER_KEY (and the storage settings): see apps/api/README.md",
    );
  return secretStoreFromEnv(env, storage);
}

async function command(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      out: { type: "string" },
      id: { type: "string" },
      keys: { type: "string" },
      labs: { type: "string" },
      issuer: { type: "string" },
      sealed: { type: "string" },
      secret: { type: "string" },
      to: { type: "string" },
    },
  });
  if (argv[0] === "key:create" && values.sealed) {
    if (!values.id) throw new Error("key:create --sealed <name> --id <key id>");
    const { keys, publicKey } = newAuthorityKeys(values.id);
    const ref = await sealKeys(vault(), values.sealed, keys);
    console.log(
      `sealed as ${ref}: set AUTHORITY_KEYS_SECRET to it\npublic key (${values.id}): ${publicKey}`,
    );
  } else if (argv[0] === "key:rotate") {
    if (!values.secret || !values.to || !values.id)
      throw new Error("key:rotate --secret <ref> --to <name> --id <new key id>");
    const store = vault();
    const next = rotateAuthorityKeys(await openSealedKeys(store, values.secret), values.id);
    const ref = await sealKeys(store, values.to, next.keys);
    console.log(
      `sealed as ${ref}\nnew public key (${values.id}): ${next.publicKey}\nPut it in the issuer metadata, record the metadata on-chain, then set AUTHORITY_KEYS_SECRET to ${ref} and restart. The key until now stays, retired.`,
    );
  } else if (argv[0] === "key:create") {
    if (!values.out || !values.id)
      throw new Error("key:create --out <file> --id <key id> (or --sealed <name>)");
    const k = generateVrfKey();
    const file = {
      keys: [
        { id: values.id, secretKey: Buffer.from(k.secretKey).toString("hex"), status: "active" },
      ],
    };
    // "wx": never overwrite a keys file; a lost key cannot be made again.
    writeFileSync(values.out, `${JSON.stringify(file, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    console.log(`wrote ${values.out}\npublic key (${values.id}): ${k.publicKey}`);
  } else if (argv[0] === "key:show") {
    if (!values.keys && !values.secret) throw new Error("key:show --keys <file> | --secret <ref>");
    const keys = values.secret
      ? await openSealedKeys(vault(), values.secret)
      : parseKeys(readJson(values.keys as string));
    for (const [id, pk] of Object.entries(publicKeys(keys))) console.log(`${id}: ${pk}`);
  } else if (argv[0] === "lab:add") {
    if (!values.labs || !values.issuer)
      throw new Error("lab:add --labs <file> --issuer <chain:registry:id>");
    const issuer = issuerArg(values.issuer);
    let existing: ReturnType<typeof parseLabs> = [];
    try {
      existing = parseLabs(readJson(values.labs));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const { token, tokenSha256 } = mintLabToken();
    writeFileSync(
      values.labs,
      `${JSON.stringify({ labs: [...existing, { issuer, tokenSha256 }] }, null, 2)}\n`,
      {
        mode: 0o600,
      },
    );
    console.log(
      `credential for issuer ${issuer.issuerId} (shown once, give it to the lab):\n${token}`,
    );
  } else {
    throw new Error(`unknown command ${argv[0]}`);
  }
}

async function serveAuthority(): Promise<void> {
  // Proprietary: refuses to start without the Owner's authorization (see LICENSE, NOTICE.md).
  requireOwnerAuthorization();
  const authority = issuerArg(env["AUTHORITY_ISSUER"] ?? "");
  const sealedKeys = env["AUTHORITY_KEYS_SECRET"];
  const keys = sealedKeys
    ? await openSealedKeys(vault(), sealedKeys)
    : parseKeys(
        env["AUTHORITY_KEYS"]
          ? (JSON.parse(env["AUTHORITY_KEYS"]) as unknown)
          : readJson(env["AUTHORITY_KEYS_FILE"] ?? ""),
      );
  const licensedFile = env["AUTHORITY_LICENSED_FILE"];
  const app = createBatchAuthorityService({
    authority,
    keys,
    labs: parseLabs(readJson(env["AUTHORITY_LABS_FILE"] ?? "")),
    ...(env["AUTHORITY_METADATA_FILE"]
      ? { metadata: new Uint8Array(readFileSync(env["AUTHORITY_METADATA_FILE"])) }
      : {}),
    ...(licensedFile !== undefined
      ? { isLicensed: licensedFromFile(async () => readJson(licensedFile)) }
      : {}),
    // One structured line per request, on stdout: who asked, what came of it, never a secret.
    log: (e) => console.log(JSON.stringify({ service: "batch-authority", ...e })),
  });
  const port = Number(env["PORT"] ?? 8788);
  const hostname = env["HOST"] ?? "127.0.0.1";
  serve({ fetch: app.fetch, port, hostname });
  console.log(`batch authority listening on ${hostname}:${port}`);
}

const [first] = process.argv.slice(2);
if (first === undefined || first === "serve") await serveAuthority();
else await command(process.argv.slice(2));
