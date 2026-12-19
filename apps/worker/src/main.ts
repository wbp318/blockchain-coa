// The worker process. Configuration from the environment:
//   DATABASE_URL or PGLITE_DIR     the database
//   CHAINS                         chain id = RPC URL, comma-separated: 31337=http://127.0.0.1:8545
//                                  After the primary, witness endpoints from other providers,
//                                  separated by |, which the worker compares with it (R2):
//                                  84532=https://one.example|https://two.example
//   FEE_CAP_GWEI                   chain id = cap, comma-separated: 8453=0.5
//   EVENTS_FROM_BLOCK              chain id = the registry's deployment block
//   KEY_SERVICE, AZURE_KEY_VAULT_URL   the key service for production signing keys (spec 10.2):
//                                  azure (default) or aws (AWS_REGION)
//   SECRETS_MASTER_KEY, SECRETS_DIR, STORAGE_*   the secret store for development signing keys,
//                                  as the API reads it (apps/api/.env.example)
//   INTERVAL_MS                    time between ticks (default 2000)
import {
  openDatabase,
  requireOwnerAuthorization,
  secretStoreFromEnv,
  storageFromEnv,
} from "@vcoa/db";
import { parseGwei } from "viem";
import { type ChainPort, ViemChainPort } from "./chain.ts";
import { keyServiceFromEnv } from "./kms-signer.ts";
import { orgSigners } from "./signers.ts";
import { AnchorWorker } from "./worker.ts";

// Proprietary: refuses to start without the Owner's authorization (see LICENSE, NOTICE.md).
requireOwnerAuthorization();

const env = process.env;
const pairs = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf("=");
      return [Number(p.slice(0, i)), p.slice(i + 1)] as const;
    });

const endpoints = pairs(env["CHAINS"]).map(([id, urls]) => [id, urls.split("|")] as const);
const chains = new Map<number, ChainPort>(
  endpoints.map(([id, urls]) => [id, new ViemChainPort(id, urls[0] as string)]),
);
const witnesses = new Map<number, ChainPort[]>(
  endpoints.map(([id, urls]) => [id, urls.slice(1).map((u) => new ViemChainPort(id, u))]),
);
if (chains.size === 0) throw new Error("CHAINS is empty: give chain id = RPC URL");
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
  ...(env["DB_MIGRATE"] === "0" ? { migrate: false } : {}),
});
const worker = new AnchorWorker({
  db,
  chains,
  witnesses,
  signerFor: orgSigners(db, secretStoreFromEnv(env, storageFromEnv(env)), keyServiceFromEnv(env)),
  config: {
    maxFeePerGas: Object.fromEntries(
      pairs(env["FEE_CAP_GWEI"]).map(([id, g]) => [id, parseGwei(g)]),
    ),
    eventsFromBlock: Object.fromEntries(
      pairs(env["EVENTS_FROM_BLOCK"]).map(([id, b]) => [id, BigInt(b)]),
    ),
  },
});

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (stopping = true));
const interval = Number(env["INTERVAL_MS"] ?? 2000);
console.log(`worker running for chains ${[...chains.keys()].join(", ")}`);
while (!stopping) {
  await worker.tick();
  await new Promise((r) => setTimeout(r, interval));
}
await db.close();
