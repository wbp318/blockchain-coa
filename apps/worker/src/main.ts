// The worker process. Configuration from the environment:
//   DATABASE_URL or PGLITE_DIR     the database
//   CHAINS                         chain id = RPC URL, comma-separated: 31337=http://127.0.0.1:8545
//   FEE_CAP_GWEI                   chain id = cap, comma-separated: 8453=0.5
//   EVENTS_FROM_BLOCK              chain id = the registry's deployment block
//   SECRETS_DIR                    development signing keys (default .data/secrets)
//   INTERVAL_MS                    time between ticks (default 2000)
import { FileSecretStore, openDatabase } from "@vcoa/db";
import { parseGwei } from "viem";
import { type ChainPort, ViemChainPort } from "./chain.ts";
import { secretStoreSigners } from "./signers.ts";
import { AnchorWorker } from "./worker.ts";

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

const chains = new Map<number, ChainPort>(
  pairs(env["CHAINS"]).map(([id, url]) => [id, new ViemChainPort(id, url)]),
);
if (chains.size === 0) throw new Error("CHAINS is empty: give chain id = RPC URL");
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
});
const worker = new AnchorWorker({
  db,
  chains,
  signerFor: secretStoreSigners(db, new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets")),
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
