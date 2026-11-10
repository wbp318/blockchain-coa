// The API server. Configuration from the environment; see .env.example.
import { serve } from "@hono/node-server";
import { FileStorage, openDatabase, S3Storage, type Storage } from "@vcoa/db";
import { createApp } from "./app.ts";
import { FileSecretStore } from "./secrets.ts";

const env = process.env;
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
});
const storage: Storage =
  env["STORAGE_DRIVER"] === "s3"
    ? new S3Storage({
        bucket: env["S3_BUCKET"] ?? "",
        region: env["S3_REGION"] ?? "us-east-1",
        ...(env["S3_ENDPOINT"] ? { endpoint: env["S3_ENDPOINT"], forcePathStyle: true } : {}),
        serverSideEncryption: "aws:kms",
      })
    : new FileStorage(env["STORAGE_FS_ROOT"] ?? ".data/storage");
// Development only; the production secret store comes with P7.1.
const secrets = new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets");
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
