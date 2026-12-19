// The production web process (plan P8.2): the API and both sites, each on its own host
// (gateway.ts). Configuration from the environment: everything apps/api/.env.example lists, and
//   CONSOLE_HOST                  the console's host, e.g. console.verifiedcoa.example
//   VERIFIER_RPC                  JSON: chain id to two or more RPC URLs, from independent
//                                 providers, that readers' verifiers use (spec 6.7)
//   BATCH_AUTHORITY_URL, _TOKEN, _ISSUER, _KEYS
//                                 optional: take batch references from the state's service
//   VERIFIER_EXPLORERS            JSON, optional: chain id to a block explorer's transaction prefix
//   CONSOLE_DIST, VERIFIER_DIST   the builds (default: the two apps' dist folders)
// A verification host is any organization's verifyBaseUrl host; its /verifier.json pins that
// organization's issuer, so a reader's verifier never asks the lab which issuer to trust.
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import {
  batchAuthorityFromEnv,
  createApp,
  passkeysFromEnv,
  rateLimitStoreFromEnv,
} from "@vcoa/api";
import {
  openDatabase,
  organizations,
  pastRecordsOf,
  requireOwnerAuthorization,
  secretStoreFromEnv,
  storageFromEnv,
} from "@vcoa/db";
import { createGateway, type VerifierConfig } from "./gateway.ts";

// Proprietary: refuses to start without the Owner's authorization (see LICENSE, NOTICE.md).
requireOwnerAuthorization();

const env = process.env;
const json = <T>(name: string, fallback: T): T => {
  const v = env[name];
  if (!v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    throw new Error(`${name} is not JSON`);
  }
};
const consoleHost = env["CONSOLE_HOST"];
if (!consoleHost) throw new Error("set CONSOLE_HOST");
const rpc = json<Record<string, string[]>>("VERIFIER_RPC", {});
if (Object.values(rpc).some((urls) => urls.length < 2)) {
  throw new Error("VERIFIER_RPC needs two or more endpoints per chain (spec 6.7)");
}
const explorers = json<Record<string, string>>("VERIFIER_EXPLORERS", {});
const app = (dir: string) => fileURLToPath(new URL(`../../${dir}/dist`, import.meta.url));

const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
  ...(env["DB_MIGRATE"] === "0" ? { migrate: false } : {}),
});
const storage = storageFromEnv(env);
const sharedAuthority = batchAuthorityFromEnv(env);
const passkeys = passkeysFromEnv(env, consoleHost);
const { app: api } = createApp({
  db,
  storage,
  secrets: secretStoreFromEnv(env, storage),
  // A lab in state mode takes its batch references from the state's service (14.1; P12.2).
  ...(sharedAuthority ? { batchAuthority: sharedAuthority } : {}),
  config: {
    secureCookies: env["INSECURE_COOKIES"] !== "1",
    trustProxy: env["TRUST_PROXY"] === "1",
    rateLimitStore: rateLimitStoreFromEnv(env),
    ...(passkeys ? { passkeys } : {}),
  },
});

/** Verification hosts and their configuration, read again at most once a minute. */
let hosts: { at: number; byHost: Map<string, VerifierConfig> } = { at: 0, byHost: new Map() };
async function verifierConfig(host: string): Promise<VerifierConfig | undefined> {
  if (Date.now() - hosts.at > 60_000) {
    const rows = await db.asSystem((tx) => tx.select().from(organizations));
    hosts = {
      at: Date.now(),
      byHost: new Map(
        rows.map((o) => {
          const branding = (o.settings as { branding?: VerifierConfig["branding"] }).branding;
          const config: VerifierConfig = {
            rpc,
            pin: { chainId: o.chainId, registry: o.registry, issuerId: o.issuerId },
            // A lab that moved to another chain (spec 8.7): where else a dropped file may be.
            ...(pastRecordsOf(o.settings).length > 0
              ? {
                  recordsRegistries: pastRecordsOf(o.settings).map((p) => ({
                    chainId: p.chainId,
                    registry: p.registry,
                    issuerId: p.issuerId,
                  })),
                }
              : {}),
            ...(Object.keys(explorers).length > 0 ? { explorers } : {}),
            ...(branding ? { branding } : {}),
          };
          return [new URL(o.verifyBaseUrl).host.toLowerCase(), config];
        }),
      ),
    };
  }
  return hosts.byHost.get(host);
}

const port = Number(env["PORT"] ?? 8787);
serve({
  fetch: createGateway({
    api: (req) => api.fetch(req),
    consoleHost,
    consoleDist: env["CONSOLE_DIST"] ?? app("console"),
    verifierDist: env["VERIFIER_DIST"] ?? app("verifier"),
    verifierConfig,
  }),
  port,
});
console.log(`gateway listening on :${port}: the console at ${consoleHost}`);
