// The API server. Configuration from the environment; see .env.example.
import { serve } from "@hono/node-server";
import {
  openDatabase,
  requireOwnerAuthorization,
  secretStoreFromEnv,
  storageFromEnv,
} from "@vcoa/db";
import { createApp } from "./app.ts";

// Proprietary: refuses to start without the Owner's authorization (see LICENSE, NOTICE.md).
requireOwnerAuthorization();

const env = process.env;
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
});
const storage = storageFromEnv(env);
// The sealed store with SECRETS_MASTER_KEY (production); plain files otherwise (development).
const secrets = secretStoreFromEnv(env, storage);
const { app } = createApp({
  db,
  storage,
  secrets,
  config: {
    secureCookies: env["INSECURE_COOKIES"] !== "1",
    trustProxy: env["TRUST_PROXY"] === "1",
  },
});
const port = Number(env["PORT"] ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`API listening on :${port}`);
