// The whole local stack for the browser tests, as one lab's verification host: a Hardhat chain
// with the registry, the API (public endpoints, issuer document), the anchor worker, and the built
// verifier served with its real security headers. It prepares one COA for each verdict, then
// serves their ids at /__e2e/scenarios. Run with: node --conditions=source stack.ts

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { serve } from "@hono/node-server";
import { LocalKeySigner, signerAccount } from "@vcoa/chain";
import { coas } from "@vcoa/db";
import { AnchorWorker } from "@vcoa/worker";
import { eq, sql } from "drizzle-orm";
import { createWalletClient, type Hex, http } from "viem";
import {
  type Client,
  coaDraft,
  coaForm,
  intakeBody,
  makeEnv,
  pdf,
  signedIn,
} from "../../apps/api/test/helpers.ts";
import { securityHeaders } from "../../apps/verifier/tooling/headers.ts";
import { startChain } from "../../apps/worker/test/chain.ts";

const PORT = Number(process.env["E2E_PORT"] ?? 18800);
const BASE = `http://localhost:${PORT}`;
const verifierDir = fileURLToPath(new URL("../../apps/verifier/", import.meta.url));
const dist = join(verifierDir, "dist");

// The verifier, built as it ships.
const built = spawnSync(
  process.execPath,
  [join(verifierDir, "node_modules/vite/bin/vite.js"), "build"],
  {
    cwd: verifierDir,
    encoding: "utf8",
  },
);
if (built.status !== 0) throw new Error(`verifier build failed:\n${built.stdout}${built.stderr}`);

const chain = await startChain();
for (const sig of ["SIGINT", "SIGTERM", "exit"] as const) process.on(sig, () => chain.stop());
chain.port.finalized = undefined; // the local chain treats its head as final

const signer = LocalKeySigner.random();
const { issuerId, adminSigner } = await chain.issuer(signer);
const env = await makeEnv({
  org: {
    slug: "e2e-lab",
    chainId: chain.chainId,
    registry: chain.registry,
    issuerId,
    domain: "localhost",
    verifyBaseUrl: BASE,
  },
  config: { publicRateLimit: { max: 1_000_000, windowSeconds: 60 } },
});
env.clock.t = Date.now();
const nowIso = () => `${new Date().toISOString().slice(0, 19)}Z`;

// The lab publishes its issuer document: prepared by the admin, set on-chain from the admin's wallet.
const admin = await signedIn(env, "admin@e2e.example", ["admin"]);
const prepared = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
  name: "E2E Testing Laboratory (fictional)",
  licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: "DSHS-0000" }],
  accreditations: [],
  registries: [
    { chainId: chain.chainId, address: chain.registry, issuerId, role: "records", fromBlock: 0 },
  ],
  contact: { email: "qa@e2e.example" },
});
if (prepared.status !== 200) throw new Error(JSON.stringify(prepared.json));
const wallet = createWalletClient({
  account: signerAccount(adminSigner),
  chain: chain.chain,
  transport: http(chain.rpc),
});
await chain.pub.waitForTransactionReceipt({
  hash: await wallet.sendTransaction({
    to: prepared.json.transaction.to as Hex,
    data: prepared.json.transaction.data as Hex,
  }),
});
await admin.post("/api/v1/settings/issuer-metadata/activate");

const worker = new AnchorWorker({
  db: env.db,
  chains: new Map([[chain.chainId, chain.port]]),
  signerFor: async () => signer,
  now: env.clock.now,
  log: () => {},
});
const settle = async () => {
  env.clock.advance(5);
  for (let i = 0; i < 4; i++) await worker.tick();
};

/** A real, minimal one-page PDF with a line of text, so the viewer has something to draw. */
function realPdf(text: string): Uint8Array {
  const nl = String.fromCharCode(10);
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>${nl}stream${nl}${stream}${nl}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = `%PDF-1.4${nl}`;
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj${nl}${o}${nl}endobj${nl}`;
  });
  const xref = out.length;
  out += `xref${nl}0 ${objects.length + 1}${nl}0000000000 65535 f ${nl}`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n ${nl}`;
  out += `trailer${nl}<< /Size ${objects.length + 1} /Root 1 0 R >>${nl}startxref${nl}${xref}${nl}%%EOF${nl}`;
  return new TextEncoder().encode(out);
}

/** A COA taken to approval: intake, upload with today's date, submit, approve. */
async function publish(tag: string, file: Uint8Array = pdf(`e2e-${tag}`)) {
  const rx = await signedIn(env, `rx-${tag}@e2e.example`, ["receiver"]);
  const pub = await signedIn(env, `pub-${tag}@e2e.example`, ["publisher"]);
  const ap = await signedIn(env, `ap-${tag}@e2e.example`, ["approver"]);
  const intake = (await rx.post("/api/v1/intakes", intakeBody({ receivedAt: nowIso() }))).json;
  const draft = coaDraft();
  draft.report.issuedAt = nowIso();
  const created = await pub.post(
    "/api/v1/coas",
    coaForm({ draft, file, intakeId: intake.intakeId }),
  );
  if (created.status !== 201) throw new Error(JSON.stringify(created.json));
  const coaId: string = created.json.coaId;
  await pub.post(`/api/v1/coas/${coaId}/submit`);
  const approved = await ap.post(`/api/v1/coas/${coaId}/approve`);
  if (approved.status !== 200) throw new Error(JSON.stringify(approved.json));
  return { pub, ap, coaId, file };
}

const valid = await publish("valid", realPdf("Verified COA test document"));
const replaced = await publish("old");
const revoked = await publish("revoked");
const tampered = await publish("tampered");
await settle();

// A correction for one, a withdrawal for another.
const next = (
  await replaced.ap.post(`/api/v1/coas/${replaced.coaId}/supersede`, {
    reasonCode: "minor-correction",
    reason: "Name misspelt",
  })
).json.coaId as string;
const corrected = coaDraft();
corrected.report.issuedAt = nowIso();
corrected.sample.name = "Hemp Gummies 25 mg";
await (replaced.pub as Client).patch(
  `/api/v1/coas/${next}`,
  coaForm({ draft: corrected, file: pdf("e2e-corrected") }),
);
await replaced.pub.post(`/api/v1/coas/${next}/submit`);
await replaced.ap.post(`/api/v1/coas/${next}/approve`);
await revoked.ap.post(`/api/v1/coas/${revoked.coaId}/revoke`, {
  reasonCode: 2,
  reason: "Sample data invalid",
});
await settle();

// The lab's server altered after recording: what it serves no longer matches the chain.
await env.db.asSystem((tx) =>
  tx
    .update(coas)
    .set({ record: sql`jsonb_set(${coas.record}, '{sample,name}', '"Altered after recording"')` })
    .where(eq(coas.coaId, tampered.coaId)),
);

// Approved but not yet recorded: no settle after this one.
const pending = await publish("pending");

const scenarios = {
  VALID: valid.coaId,
  VALID_SUPERSEDED: replaced.coaId,
  SUCCESSOR: next,
  REVOKED: revoked.coaId,
  INVALID: tampered.coaId,
  PENDING: pending.coaId,
  validFile: Buffer.from(valid.file).toString("base64"),
  unknownFile: Buffer.from(pdf("e2e-never-recorded")).toString("base64"),
  rpc: chain.rpc,
};

// ---------------------------------------------------------------- the verification host

const config = {
  rpc: { [String(chain.chainId)]: [chain.rpc] },
  allowSingleRpc: true,
  allowDevelopmentHosts: true,
  pin: { chainId: chain.chainId, registry: chain.registry, issuerId },
};
const hashes = (
  JSON.parse(readFileSync(join(dist, "csp-hashes.json"), "utf8")) as { scriptSrc: string[] }
).scriptSrc;
const headers = securityHeaders(config, hashes);
delete (headers as Record<string, string>)["Strict-Transport-Security"]; // plain HTTP locally
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain",
};
let apiOn = true;

/** A static file with the verifier's headers, gzipped when the browser accepts it, as any real
 * static host would serve it. */
const page = (req: Request, body: Uint8Array | string, type: string) => {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const gzip = (req.headers.get("accept-encoding") ?? "").includes("gzip");
  return new Response((gzip ? gzipSync(bytes) : bytes) as Uint8Array<ArrayBuffer>, {
    headers: { ...headers, "content-type": type, ...(gzip ? { "content-encoding": "gzip" } : {}) },
  });
};

serve({
  port: PORT,
  fetch: async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/__e2e/ready" || path === "/__e2e/scenarios") return Response.json(scenarios);
    if (path === "/__e2e/api") {
      apiOn = new URL(req.url).searchParams.get("on") !== "0";
      return Response.json({ apiOn });
    }
    if (
      path.startsWith("/public/") ||
      path.startsWith("/.well-known/") ||
      path.startsWith("/api/")
    ) {
      if (!apiOn) return new Response("switched off for the test", { status: 503 });
      return env.app.fetch(req);
    }
    if (path === "/verifier.json")
      return page(req, JSON.stringify(config), TYPES[".json"] as string);
    const file = join(dist, path);
    if (path !== "/" && existsSync(file) && !path.includes("..")) {
      return page(req, readFileSync(file), TYPES[extname(file)] ?? "application/octet-stream");
    }
    return page(req, readFileSync(join(dist, "index.html")), TYPES[".html"] as string);
  },
});
console.log(`e2e stack ready at ${BASE}`);
