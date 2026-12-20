// A whole lab on one computer: a Hardhat chain with the registry, the API (its public endpoints and
// issuer document), the anchor worker, and the built verifier served with its real security
// headers, all from one origin; and the built lab console on the next port, with the API behind
// it on the same origin, as when deployed. Two uses:
//   - "test": the browser tests (stack.ts). One COA for each verdict, one left unrecorded.
//   - "present": a demonstration (present.ts). The worker keeps running, and a presenter page at
//     /present shows example COAs with their QR codes, sample files, and a button that issues a
//     new COA live.
// The browser reaches the chain through /rpc on the same origin, which forwards read calls only:
// with a public tunnel in front, nobody can send transactions through it.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { serve } from "@hono/node-server";
import { LocalKeySigner, signerAccount } from "@vcoa/chain";
import {
  generateVrfKey,
  IssuerMetadataSchema,
  type IssuerRef,
  recordHash,
  validateDocument,
} from "@vcoa/core";
import {
  alerts,
  coas,
  createOrganization,
  type Database,
  evidenceBatches,
  evidenceLeaves,
  organizations,
  seals,
  setSealer,
} from "@vcoa/db";
import { AnchorWorker } from "@vcoa/worker";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createWalletClient, type Hex, http } from "viem";
import type { Role } from "../../apps/api/src/auth/roles.ts";
import { localBatchAuthority } from "../../apps/api/src/batch-authority.ts";
import { qrContent, qrSvg } from "../../apps/api/src/qr.ts";
import { createUser } from "../../apps/api/src/users.ts";
import {
  type Client,
  coaDraft,
  coaForm,
  intakeBody,
  keyClient,
  makeEnv,
  pdf,
  signedIn,
} from "../../apps/api/test/helpers.ts";
import { consoleHeaders } from "../../apps/console/tooling/headers.ts";
import type { VerifierConfig } from "../../apps/verifier/src/config-types.ts";
import { securityHeaders } from "../../apps/verifier/tooling/headers.ts";
import { buildManifest } from "../../apps/verifier/tooling/manifest.ts";
import { startChain } from "../../apps/worker/test/chain.ts";
import { coaPdf } from "./pdf.ts";

export { coaPdf };

export interface LabOptions {
  port: number;
  /** Where the lab is reached: http://localhost:<port>, or a public HTTPS address in front of it. */
  base: string;
  mode: "test" | "present";
  /** The lab console's port; default the next one. */
  consolePort?: number;
  /**
   * An organization as the operator leaves it (plan P6.10): the issuer registered on-chain by its
   * admin and an administrator who can sign in, and nothing else: no issuer document, the service's
   * signer not yet authorized, no staff, no COAs. Test mode only.
   */
  empty?: boolean;
  /**
   * State mode in miniature (plan P8.10, spec 14.1): a fictional regulator whose one VRF key makes
   * every lab's batch references, a second lab that tested one of the demo lab's lots first, and
   * a second chain, standing in for Ethereum, that the demo lab seals into (8.5). The verifier is
   * set up for that state: it shows a batch's history at every lab.
   */
  policy?: boolean;
  /** Build the verifier and the console first (default true); false when another lab just did. */
  build?: boolean;
  log?: (message: string) => void;
}

export interface Login {
  organization: string;
  email: string;
  password: string;
}

export interface Lab {
  base: string;
  /** The lab console, http://localhost:<consolePort>. */
  console: string;
  /** Present mode: a member of staff with every role; an empty lab: its administrator. */
  login?: Login;
  scenarios: Record<string, string>;
  stop(): void;
}

const verifierDir = fileURLToPath(new URL("../../apps/verifier/", import.meta.url));
const dist = join(verifierDir, "dist");
const consoleDir = fileURLToPath(new URL("../../apps/console/", import.meta.url));
const consoleDist = join(consoleDir, "dist");
const ROLE_LIST: Role[] = ["receiver", "publisher", "approver", "admin", "auditor"];
const newPassword = () => randomBytes(12).toString("base64url");
const nowIso = () => `${new Date().toISOString().slice(0, 19)}Z`;

/** The read calls a verifier makes; everything else is refused by /rpc. */
const READ_METHODS = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_chainId",
  "eth_getBlockByNumber",
  "eth_getLogs",
  "net_version",
]);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
};

const PRODUCTS = [
  "Hemp Gummies 25mg",
  "CBD Tincture 1000mg",
  "Hemp Flower, Lifter",
  "CBD Softgels 25mg",
  "Hemp Pre-Roll 1g",
];

const LAB_NAME = "Demo Testing Laboratory (fictional)";
/** Policy mode (P8.10): the second lab, the regulator, and the chain standing in for Ethereum. */
const LAB_B_NAME = "Example Lab B (fictional)";
const STATE_NAME = "the Texas Demo Regulator (fictional)";
const SEAL_CHAIN_ID = 31338;
/** A seal a minute, so a presenter can show one; the real interval is a day (9.3). */
const SEAL_SECONDS = 60;

function coaLines(
  product: string,
  lot: string,
  report: string,
  d9: string,
  lab = LAB_NAME,
  overall = "PASS",
): string[] {
  return [
    `${lab} - Certificate of Analysis`,
    `Report ${report}    Issued ${nowIso().slice(0, 10)}`,
    `Product: ${product}`,
    `Lot: ${lot}`,
    `Delta-9 THC: ${d9} %    Total THC: ${d9} %`,
    "Pesticides: PASS    Heavy metals: PASS    Microbials: PASS",
    `Overall result: ${overall}`,
    "Verify this COA: scan its QR code or drop this file into the verifier.",
  ];
}

/** Who records a sample and publishes its COA: the demo lab, or in policy mode lab B. */
interface Sender {
  orgId: string;
  slug: string;
  name: string;
  mail: string;
}

/** The organization takes its batch references from the regulator (14.1), as the operator sets it. */
const useStateAuthority = (db: Database, orgId: string) =>
  db.asSystem((tx) =>
    tx
      .update(organizations)
      .set({ settings: sql`${organizations.settings} || '{"sharedBatchAuthority": true}'::jsonb` })
      .where(eq(organizations.id, orgId)),
  );

/**
 * The regulator (14.1): an issuer whose metadata publishes the one VRF key that makes every
 * licensed lab's batch references; verifiers trust that key only through the document's on-chain
 * hash, so it is served from the demo's own host.
 */
async function startRegulator(chain: Awaited<ReturnType<typeof startChain>>, base: string) {
  const key = generateVrfKey();
  const { issuerId, admin } = await chain.issuer(LocalKeySigner.random(), false);
  const ref: IssuerRef = { chainId: chain.chainId, registry: chain.registry, issuerId };
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 19);
  const checked = validateDocument(IssuerMetadataSchema, {
    type: "issuer",
    v: 1,
    name: "Texas Demo Regulator (fictional)",
    domain: new URL(base).hostname,
    verifyBaseUrl: base,
    licenses: [],
    accreditations: [],
    registries: [
      { chainId: chain.chainId, address: chain.registry, issuerId, role: "records", fromBlock: 0 },
    ],
    vrfKeys: [
      {
        id: "state-k1",
        alg: "bls12381-basic-v1",
        publicKey: key.publicKey,
        status: "active",
        validFrom: `${day}Z`,
      },
    ],
    disclosure: { batchHistory: "count-status" },
    contact: { email: "labs@regulator.example" },
    updatedAt: nowIso(),
  });
  if (!checked.ok) throw new Error(`the regulator's document: ${checked.issues.join("; ")}`);
  const document = checked.value;
  await admin.setIssuerMetadata(issuerId, recordHash(document), `${base}/state/issuer.json`);
  return { ref, authority: localBatchAuthority(ref, "state-k1", key.secretKey), document };
}

export async function startLab(o: LabOptions): Promise<Lab> {
  const log = o.log ?? (() => {});
  const base = o.base.replace(/\/+$/, "");
  const https = base.startsWith("https://");

  if (o.build !== false) log("Building the verifier and the lab console...");
  for (const [name, dir] of o.build === false
    ? []
    : ([
        ["verifier", verifierDir],
        ["console", consoleDir],
      ] as const)) {
    const built = spawnSync(
      process.execPath,
      [join(dir, "node_modules/vite/bin/vite.js"), "build"],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
    if (built.status !== 0)
      throw new Error(`${name} build failed:\n${built.stdout}${built.stderr}`);
  }
  // The verifier's build manifest, as its build script writes it and a deployment serves it, so a
  // qualification run can check the served files against it (plan P10.6).
  if (o.build !== false) {
    writeFileSync(join(dist, "build.json"), `${JSON.stringify(buildManifest(dist), null, 2)}\n`);
  }

  log(
    o.policy
      ? "Starting two local blockchains (records, and a stand-in for Ethereum) with the registry..."
      : "Starting a local blockchain and deploying the registry...",
  );
  const [chain, sealing] = await Promise.all([
    startChain(),
    o.policy ? startChain({ chainId: SEAL_CHAIN_ID }) : undefined,
  ]);
  // The local chains treat their head as final.
  chain.port.finalized = undefined;
  if (sealing) sealing.port.finalized = undefined;

  const state = o.policy ? await startRegulator(chain, base) : undefined;

  log("Setting up the lab: issuer, VRF key, users, issuer document...");
  const signer = LocalKeySigner.random();
  // An empty lab's admin has registered the issuer but not yet authorized the service's signer.
  const { issuerId, adminSigner } = await chain.issuer(signer, !o.empty);
  const env = await makeEnv({
    org: {
      slug: o.empty ? "new-lab" : "demo-lab",
      chainId: chain.chainId,
      registry: chain.registry,
      issuerId,
      domain: new URL(base).hostname,
      verifyBaseUrl: base,
    },
    config: {
      publicRateLimit: { max: 1_000_000, windowSeconds: 60 },
      // Passkeys (spec 9.1) in the browser tests, answered by Chromium's virtual authenticator.
      ...(o.mode === "test"
        ? {
            passkeys: {
              rpId: "localhost",
              rpName: "Demo Lab",
              origins: [`http://localhost:${o.consolePort ?? o.port + 1}`],
            },
          }
        : {}),
    },
    ...(state ? { batchAuthority: state.authority } : {}),
  });
  env.clock.t = Date.now();

  // Policy mode: the demo lab takes batch references from the regulator, and seals into the
  // second chain under its own issuer there, with the same signer (8.5, 10.2).
  const sealer = sealing ? await sealing.issuer(signer) : undefined;
  if (state) await useStateAuthority(env.db, env.orgId);
  if (sealing && sealer) {
    await setSealer(
      env.db,
      env.orgId,
      {
        chainId: SEAL_CHAIN_ID,
        registry: sealing.registry,
        issuerId: sealer.issuerId,
        fromBlock: 0,
      },
      env.clock.now(),
    );
  }

  const wallet = createWalletClient({
    account: signerAccount(adminSigner),
    chain: chain.chain,
    transport: http(chain.rpc),
  });

  // The issuer document: prepared by the admin, set on-chain from the admin's own wallet (6.5).
  if (!o.empty) {
    const admin = await signedIn(env, "admin@demolab.example", ["admin"]);
    const prepared = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
      name: LAB_NAME,
      licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: "DSHS-0000" }],
      accreditations: [
        {
          standard: "ISO/IEC 17025:2017",
          body: "Example Accreditation Body",
          certificate: "0000.01",
        },
      ],
      registries: [
        {
          chainId: chain.chainId,
          address: chain.registry,
          issuerId,
          role: "records",
          fromBlock: 0,
        },
        // Its seals: verifiers accept them by default (8.5).
        ...(sealing && sealer
          ? [
              {
                chainId: SEAL_CHAIN_ID,
                address: sealing.registry,
                issuerId: sealer.issuerId,
                role: "seal",
                fromBlock: 0,
              },
            ]
          : []),
      ],
      contact: { email: "qa@demolab.example" },
    });
    if (prepared.status !== 200) throw new Error(JSON.stringify(prepared.json));
    await chain.pub.waitForTransactionReceipt({
      hash: await wallet.sendTransaction({
        to: prepared.json.transaction.to as Hex,
        data: prepared.json.transaction.data as Hex,
      }),
    });
    await admin.post("/api/v1/settings/issuer-metadata/activate");
  }

  // Policy mode: a second licensed lab, with its own issuer and signer, also using the regulator.
  const signerB = LocalKeySigner.random();
  let labB: (Sender & { issuerId: number }) | undefined;
  if (state) {
    const { issuerId: idB } = await chain.issuer(signerB);
    const slug = "example-lab-b";
    const orgId = await createOrganization(
      env.db,
      {
        slug,
        name: LAB_B_NAME,
        chainId: chain.chainId,
        registry: chain.registry,
        issuerId: idB,
        domain: "verify.labb.example",
        verifyBaseUrl: "https://verify.labb.example",
      },
      env.clock.now(),
    );
    await useStateAuthority(env.db, orgId);
    labB = { orgId, slug, name: LAB_B_NAME, mail: "labb.example", issuerId: idB };
  }
  const demo: Sender = {
    orgId: env.orgId,
    slug: env.slug,
    name: LAB_NAME,
    mail: "demolab.example",
  };

  const worker = new AnchorWorker({
    db: env.db,
    chains: new Map([
      [chain.chainId, chain.port],
      ...(sealing ? ([[SEAL_CHAIN_ID, sealing.port]] as const) : []),
    ]),
    signerFor: async (org) => (org.id === labB?.orgId ? signerB : signer),
    config: { sealIntervalSeconds: SEAL_SECONDS },
    now: env.clock.now,
    log: () => {},
  });
  const settle = async () => {
    env.clock.advance(5);
    for (let i = 0; i < 4; i++) await worker.tick();
  };
  /** Policy mode: the next seal now, recorded on the second chain, as a day would bring. */
  const sealNow = async () => {
    if (!sealing) return;
    const head = Number(await chain.pub.getBlockNumber());
    env.clock.advance(SEAL_SECONDS);
    for (let i = 0; i < 10; i++) {
      await sealing.mine();
      await settle();
      const published = await env.db.withOrg(env.orgId, (tx) =>
        tx
          .select({ toBlock: seals.toBlock })
          .from(seals)
          .where(inArray(seals.state, ["recorded", "finalized"])),
      );
      if (published.some((s) => s.toBlock >= head)) return;
    }
    throw new Error("the demo lab's seal was not recorded");
  };

  let issued = 0;
  let samples = 0;
  /** A COA taken to approval: intake, upload with today's date, submit, approve. */
  async function publish(
    tag: string,
    file: Uint8Array,
    product = PRODUCTS[0] as string,
    lot = "LOT-42",
    purpose = "compliance",
    at: Sender = demo,
    trackingId = `HEMP-9|${lot}`,
  ) {
    const rx = await signedIn(env, `rx-${tag}@${at.mail}`, ["receiver"], at);
    const pub = await signedIn(env, `pub-${tag}@${at.mail}`, ["publisher"], at);
    const ap = await signedIn(env, `ap-${tag}@${at.mail}`, ["approver"], at);
    const tracking = { scheme: "lot", jurisdiction: "US-TX", id: trackingId };
    const labSampleId = `S-${String(1000 + ++samples)}`;
    const intake = (
      await rx.post(
        "/api/v1/intakes",
        intakeBody({ receivedAt: nowIso(), purpose }, { tracking, labSampleId, name: product }),
      )
    ).json;
    const draft = coaDraft();
    draft.report.issuedAt = nowIso();
    draft.report.number = `R-${tag.toUpperCase()}`;
    draft.report.purpose = purpose;
    draft.lab.name = at.name;
    draft.sample.name = product;
    draft.sample.labSampleId = labSampleId;
    draft.sample.tracking = tracking;
    (draft.sample as Record<string, unknown>)["batch"] = { number: lot };
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({ draft, file, intakeId: intake.intakeId, name: `COA-${tag}.pdf` }),
    );
    if (created.status !== 201) throw new Error(JSON.stringify(created.json));
    const coaId: string = created.json.coaId;
    await pub.post(`/api/v1/coas/${coaId}/submit`);
    const approved = await ap.post(`/api/v1/coas/${coaId}/approve`);
    if (approved.status !== 200) throw new Error(JSON.stringify(approved.json));
    return { pub, ap, coaId, file };
  }

  const scenarios: Record<string, string> = { rpc: `${base}/rpc` };
  const examples = async () => {
    log("Issuing the example COAs and recording them on the chain...");
    const genuine = coaPdf(coaLines(PRODUCTS[0] as string, "LOT-42", "R-VALID", "0.21"));
    const valid = await publish("valid", genuine);
    const replaced = await publish(
      "old",
      coaPdf(coaLines("Hemp Gummies 2.5mg", "LOT-43", "R-OLD", "0.18")),
      "Hemp Gummies 2.5mg",
      "LOT-43",
    );
    const revoked = await publish(
      "revoked",
      coaPdf(coaLines("CBD Tincture 1000mg", "LOT-44", "R-REVOKED", "0.05")),
      "CBD Tincture 1000mg",
      "LOT-44",
    );
    const tampered = await publish(
      "tampered",
      coaPdf(coaLines("Hemp Flower, Lifter", "LOT-45", "R-ALTERED", "0.29")),
      "Hemp Flower, Lifter",
      "LOT-45",
    );
    await settle();

    // A correction: the product name was misprinted.
    const next = (
      await replaced.ap.post(`/api/v1/coas/${replaced.coaId}/supersede`, {
        reasonCode: "minor-correction",
        reason: "Product name misprinted as 2.5mg; it is 25mg",
      })
    ).json.coaId as string;
    const corrected = coaDraft();
    corrected.report.issuedAt = nowIso();
    corrected.report.number = "R-OLD-REV1";
    corrected.lab.name = LAB_NAME;
    corrected.sample.name = "Hemp Gummies 25mg";
    corrected.sample.tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-43" };
    (corrected.sample as Record<string, unknown>)["batch"] = { number: "LOT-43" };
    await replaced.pub.patch(
      `/api/v1/coas/${next}`,
      coaForm({
        draft: corrected,
        file: coaPdf(coaLines("Hemp Gummies 25mg", "LOT-43", "R-OLD-REV1", "0.18")),
        name: "COA-corrected.pdf",
      }),
    );
    await replaced.pub.post(`/api/v1/coas/${next}/submit`);
    await replaced.ap.post(`/api/v1/coas/${next}/approve`);
    // A withdrawal.
    await revoked.ap.post(`/api/v1/coas/${revoked.coaId}/revoke`, {
      reasonCode: 2,
      reason: "Sample found to be contaminated after testing",
    });
    await settle();

    // The lab's server altered after recording: what it serves no longer matches the chain.
    await env.db.asSystem((tx) =>
      tx
        .update(coas)
        .set({
          record: sql`jsonb_set(${coas.record}, '{sample,name}', '"Hemp Flower, Lifter (premium)"')`,
        })
        .where(eq(coas.coaId, tampered.coaId)),
    );

    // Edited by one character: the potency lowered from 0.21 to 0.11. Never recorded by anyone.
    const edited = new TextDecoder()
      .decode(genuine)
      .replace("Delta-9 THC: 0.21 %", "Delta-9 THC: 0.11 %");
    Object.assign(scenarios, {
      VALID: valid.coaId,
      VALID_SUPERSEDED: replaced.coaId,
      SUCCESSOR: next,
      REVOKED: revoked.coaId,
      INVALID: tampered.coaId,
      validFile: Buffer.from(genuine).toString("base64"),
      unknownFile: Buffer.from(new TextEncoder().encode(edited)).toString("base64"),
    });
    if (labB) {
      // Lab shopping, made visible (14.1): lab B tests the lot first and it fails; the client
      // takes the same lot to the demo lab, where it passes. Lab B typed the lot differently;
      // the regulator's key gives both labs one batch reference all the same.
      log("Policy mode: a lot tested at a second lab, then at the demo lab...");
      const product = "Hemp Flower, Lifter";
      await publish(
        "lab-b",
        coaPdf(coaLines(product, "LOT-77", "B-0077", "0.41", LAB_B_NAME, "FAIL")),
        product,
        "LOT-77",
        "compliance",
        labB,
        "hemp 9 | lot 77",
      );
      await settle();
      const shopped = await publish(
        "shopped",
        coaPdf(coaLines(product, "LOT-77", "R-SHOPPED", "0.27")),
        product,
        "LOT-77",
      );
      await settle();
      scenarios["STATE_MODE"] = shopped.coaId;
      await sealNow();
    }
    if (o.mode === "test") {
      // Approved but not yet recorded: no settle after this one.
      scenarios["PENDING"] = (await publish("pending", pdf("e2e-pending"))).coaId;
      scenarios["unknownFile"] = Buffer.from(pdf("e2e-never-recorded")).toString("base64");
    }
    return { genuine, edited };
  };
  const { genuine, edited } = o.empty
    ? { genuine: new Uint8Array(), edited: "" }
    : await examples();

  // Present mode: a member of staff with every role, to sign in to the console as. The first
  // sign-in enrols an authenticator app, as for any new user.
  let login: Login | undefined;
  if (o.mode === "present") {
    login = { organization: env.slug, email: "staff@demolab.example", password: newPassword() };
    await createUser(
      env.db,
      env.orgId,
      { email: login.email, name: "Demo Staff", password: login.password, roles: ROLE_LIST },
      "operator",
      env.clock.now(),
    );
  } else if (o.empty) {
    // The first administrator, created by the operator (`user:create`, spec 9.6), as for a new lab.
    login = { organization: env.slug, email: "admin@newlab.example", password: newPassword() };
    await createUser(
      env.db,
      env.orgId,
      { email: login.email, name: "Lab Administrator", password: login.password, roles: ["admin"] },
      "operator",
      env.clock.now(),
    );
  }

  const live: { coaId: string; product: string; at: string }[] = [];
  let ticking = false;
  let lastReal = Date.now();
  const timer =
    o.mode === "present"
      ? setInterval(() => {
          // The lab's clock runs ahead of real time (setup moves it for each sign-in); keep it
          // moving at the real rate, so batch windows and step-up limits behave as in life.
          const real = Date.now();
          env.clock.t += real - lastReal;
          lastReal = real;
          if (ticking) return;
          ticking = true;
          // A block every 2 seconds, as on Base, so a new record is soon behind a later block and
          // counts as final (the local chain treats its head as final).
          chain
            .mine()
            .then(() => worker.tick())
            .catch((e) => log(`worker: ${e instanceof Error ? e.message : String(e)}`))
            .finally(() => {
              ticking = false;
            });
        }, 2000)
      : undefined;

  // ---------------------------------------------------------------- the verification host

  const config: VerifierConfig = {
    rpc: {
      [String(chain.chainId)]: [`${base}/rpc`],
      ...(sealing ? { [String(SEAL_CHAIN_ID)]: [`${base}/rpc/${SEAL_CHAIN_ID}`] } : {}),
    },
    allowSingleRpc: true,
    allowDevelopmentHosts: !https,
    pin: { chainId: chain.chainId, registry: chain.registry, issuerId },
    // Policy mode: the verifier as the state would set it up (14.1).
    ...(state && labB
      ? {
          state: {
            authority: state.ref,
            name: STATE_NAME,
            metadataUrl: "/state/issuer.json",
            labs: { [String(issuerId)]: LAB_NAME, [String(labB.issuerId)]: LAB_B_NAME },
          },
        }
      : {}),
  };
  const hashes = (
    JSON.parse(readFileSync(join(dist, "csp-hashes.json"), "utf8")) as { scriptSrc: string[] }
  ).scriptSrc;
  const headers: Record<string, string> = securityHeaders(config, hashes);
  if (!https) delete headers["Strict-Transport-Security"];
  const presenterHeaders: Record<string, string> = {
    ...headers,
    "Content-Security-Policy":
      "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  };
  let apiOn = true;
  /** Policy mode: the regulator's document as served, or one with another key put in its place. */
  let stateDocument: unknown = state?.document;

  /** A file with the verifier's headers, gzipped when accepted, as any real static host serves. */
  const page = (req: Request, body: Uint8Array | string, type: string, h = headers) => {
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    const gzip = (req.headers.get("accept-encoding") ?? "").includes("gzip");
    return new Response((gzip ? gzipSync(bytes) : bytes) as Uint8Array<ArrayBuffer>, {
      headers: { ...h, "content-type": type, ...(gzip ? { "content-encoding": "gzip" } : {}) },
    });
  };

  /** Read-only JSON-RPC to a local chain, one call or a batch. */
  const rpc = async (req: Request, target: string) => {
    if (req.method !== "POST") return new Response("POST only", { status: 405 });
    let body: unknown;
    try {
      body = JSON.parse(await req.text());
    } catch {
      return new Response("not JSON", { status: 400 });
    }
    const calls = Array.isArray(body) ? body : [body];
    if (
      calls.length > 50 ||
      !calls.every((c) => READ_METHODS.has((c as { method?: string }).method ?? ""))
    ) {
      return new Response("read calls only", { status: 403 });
    }
    const r = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return new Response(await r.text(), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  };

  /** Asked on this computer: a local Host, and not forwarded by a tunnel or proxy. */
  const isLocal = (req: Request) =>
    /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.get("host") ?? "") &&
    !req.headers.has("cf-connecting-ip") &&
    !req.headers.has("x-forwarded-for");

  /** Test controls, on both hosts. */
  let userCount = 0;
  let testCoas = 0;
  /** The lab agent's key (spec 9.6), made the first time a test sends evidence. */
  let agent: Client | undefined;
  const e2e = async (req: Request, url: URL): Promise<Response> => {
    const path = url.pathname;
    if (path === "/__e2e/ready" || path === "/__e2e/scenarios") return Response.json(scenarios);
    // An empty lab's first administrator, as the operator would hand it over.
    if (path === "/__e2e/admin") return Response.json(login ?? null);
    if (path === "/__e2e/api") {
      apiOn = url.searchParams.get("on") !== "0";
      return Response.json({ apiOn });
    }
    // A new member of staff with these roles, not yet enrolled in a second factor.
    if (path === "/__e2e/user" && req.method === "POST") {
      const roles = (url.searchParams.get("roles") ?? "").split(",").filter((r) => r !== "");
      const u: Login = {
        organization: env.slug,
        email: `user${++userCount}@demolab.example`,
        password: newPassword(),
      };
      await createUser(
        env.db,
        env.orgId,
        { email: u.email, name: `User ${userCount}`, password: u.password, roles: roles as Role[] },
        "operator",
        env.clock.now(),
      );
      return Response.json(u);
    }
    // The issuer admin's own wallet sends a call the console showed (spec 6.5): in life a Safe or
    // a hardware wallet, never the service.
    if (path === "/__e2e/admin-send" && req.method === "POST") {
      const call = (await req.json()) as { to: Hex; data: Hex };
      const hash = await wallet.sendTransaction({ to: call.to, data: call.data });
      await chain.pub.waitForTransactionReceipt({ hash });
      return Response.json({ txHash: hash });
    }
    // An alert, as the worker would raise one.
    if (path === "/__e2e/alert" && req.method === "POST") {
      const message = url.searchParams.get("message") ?? "Test alert";
      await env.db.withOrg(env.orgId, (tx) =>
        tx.insert(alerts).values({
          orgId: env.orgId,
          kind: "test",
          severity: url.searchParams.get("severity") ?? "warning",
          message,
          data: {},
          createdAt: env.clock.now(),
        }),
      );
      return Response.json({ ok: true });
    }
    // A new COA, approved and recorded, for a test to change without touching the examples.
    if (path === "/__e2e/coa" && req.method === "POST") {
      const n = ++testCoas;
      const product = "Hemp Gummies 25mg";
      const lot = `LOT-T${n}`;
      const made = await publish(
        `t${n}`,
        coaPdf(coaLines(product, lot, `R-T${n}`, "0.2")),
        product,
        lot,
      );
      await settle();
      return Response.json({ coaId: made.coaId, link: `${base}/v/${made.coaId}` });
    }
    // Phase 7's batch (plan P7.5): a sample and its COA, a retest sample and its COA, and a
    // correction of the first COA. Two intakes and three COAs, one superseded, under one lot.
    if (path === "/__e2e/batch" && req.method === "POST") {
      const n = ++testCoas;
      const product = "Hemp Gummies 25mg";
      const lot = `LOT-B${n}`;
      const pdf = (report: string) => coaPdf(coaLines(product, lot, report, "0.2"));
      const first = await publish(`b${n}a`, pdf(`R-B${n}A`), product, lot);
      const retest = await publish(`b${n}b`, pdf(`R-B${n}B`), product, lot, "retest");
      await settle();
      const correction = (
        await first.ap.post(`/api/v1/coas/${first.coaId}/supersede`, {
          reasonCode: "minor-correction",
          reason: "Report number misprinted",
        })
      ).json.coaId as string;
      const draft = coaDraft();
      draft.report.issuedAt = nowIso();
      draft.report.number = `R-B${n}A-REV1`;
      draft.lab.name = LAB_NAME;
      draft.sample.name = product;
      draft.sample.tracking = { scheme: "lot", jurisdiction: "US-TX", id: `HEMP-9|${lot}` };
      (draft.sample as Record<string, unknown>)["batch"] = { number: lot };
      await first.pub.patch(
        `/api/v1/coas/${correction}`,
        coaForm({ draft, file: pdf(`R-B${n}A-REV1`), name: "COA-corrected.pdf" }),
      );
      await first.pub.post(`/api/v1/coas/${correction}/submit`);
      const approved = await first.ap.post(`/api/v1/coas/${correction}/approve`);
      if (approved.status !== 200) throw new Error(JSON.stringify(approved.json));
      await settle();
      return Response.json({
        first: first.coaId,
        retest: retest.coaId,
        correction,
        link: `${base}/v/${retest.coaId}`,
      });
    }
    // Evidence for a lab sample, as the lab agent sends it from an instrument PC (plan P9.4): a
    // run's two files. With record=1, ten minutes pass: the batch closes and its root is recorded.
    if (path === "/__e2e/evidence" && req.method === "POST") {
      if (agent === undefined) agent = await keyClient(env, ["evidence:write"]);
      const run = url.searchParams.get("run") ?? `run-${++testCoas}`;
      const r = await agent.post("/api/v1/evidence", {
        kind: url.searchParams.get("kind") ?? "raw-data",
        source: { instrument: "LC-7", host: "INST-PC-07", software: "coa-agent/e2e" },
        labSampleIds: [url.searchParams.get("sample") ?? "S-0000"],
        manifest: [
          { path: `${run}/data.raw`, size: 1_048_576, sha256: randomBytes(32).toString("hex") },
          { path: `${run}/sequence.csv`, size: 300, sha256: randomBytes(32).toString("hex") },
        ],
      });
      if (r.status !== 201) throw new Error(JSON.stringify(r.json));
      if (url.searchParams.get("record") === "1") {
        // The batch closes on the first tick; its root waits out the batch window, then goes.
        const leafHash = r.json.leafHash as string;
        const onChain = async () => {
          const [row] = await env.db.withOrg(env.orgId, (tx) =>
            tx
              .select({ state: evidenceBatches.state })
              .from(evidenceLeaves)
              .innerJoin(
                evidenceBatches,
                and(
                  eq(evidenceBatches.orgId, evidenceLeaves.orgId),
                  eq(evidenceBatches.id, evidenceLeaves.batchId),
                ),
              )
              .where(eq(evidenceLeaves.leafHash, leafHash)),
          );
          return row?.state === "recorded" || row?.state === "finalized";
        };
        env.clock.advance(600);
        for (let i = 0; i < 8 && !(await onChain()); i++) await settle();
        if (!(await onChain())) throw new Error(`evidence ${leafHash} was not recorded`);
      }
      return Response.json({ leafHash: r.json.leafHash });
    }
    // A COA draft for a lab sample, for a test to go on with in the console.
    if (path === "/__e2e/draft" && req.method === "POST") {
      const n = ++testCoas;
      const pub = await signedIn(env, `pub-d${n}@${demo.mail}`, ["publisher"]);
      const draft = coaDraft();
      draft.report.issuedAt = nowIso();
      draft.report.number = `R-D${n}`;
      draft.lab.name = LAB_NAME;
      draft.sample.labSampleId = url.searchParams.get("sample") ?? `S-D${n}`;
      const product = draft.sample.name;
      const r = await pub.post(
        "/api/v1/coas",
        coaForm({
          draft,
          file: coaPdf(coaLines(product, `LOT-D${n}`, `R-D${n}`, "0.2")),
          name: `COA-D${n}.pdf`,
        }),
      );
      if (r.status !== 201) throw new Error(JSON.stringify(r.json));
      return Response.json({ coaId: r.json.coaId, report: `R-D${n}` });
    }
    // Policy mode: the host serving the regulator's document swaps in a key of its own; the
    // chain still holds the real document's hash.
    if (path === "/__e2e/state-document" && state) {
      const tampered = url.searchParams.get("tampered") === "1";
      const keys = state.document.vrfKeys.map((k) => ({
        ...k,
        publicKey: generateVrfKey().publicKey,
      }));
      stateDocument = tampered ? { ...state.document, vrfKeys: keys } : state.document;
      return Response.json({ tampered });
    }
    // The worker records what is queued, as a minute or so of real time would.
    if (path === "/__e2e/settle" && req.method === "POST") {
      await settle();
      return Response.json({ ok: true });
    }
    // The lab's clock, which second-factor codes follow; moving it on gives the next code.
    if (path === "/__e2e/clock") {
      const advance = Number(url.searchParams.get("advance") ?? 0);
      if (req.method === "POST" && advance > 0) env.clock.advance(advance);
      return Response.json({ now: env.clock.t });
    }
    return new Response("no such control", { status: 404 });
  };

  /** A built file under `root`, or undefined. */
  const fileIn = (root: string, path: string) => {
    if (path === "/" || path.includes("..")) return undefined;
    const file = join(root, path);
    return existsSync(file) && statSync(file).isFile() ? file : undefined;
  };

  const server = serve({
    port: o.port,
    fetch: async (req) => {
      const url = new URL(req.url);
      const path = url.pathname;
      if (o.mode === "test" && path.startsWith("/__e2e/")) return e2e(req, url);
      if (o.mode === "present" && path.startsWith("/present")) {
        // The presenter's controls are for this computer only, never through a tunnel.
        if (!isLocal(req)) return new Response("not here", { status: 404 });
        if (path === "/present" || path === "/present/") {
          return page(
            req,
            presenterPage(base, scenarios, live, consoleBase, login, sealing !== undefined),
            TYPES[".html"] as string,
            presenterHeaders,
          );
        }
        if (path === "/present/style.css")
          return page(req, PRESENTER_CSS, TYPES[".css"] as string, presenterHeaders);
        const qr = /^\/present\/qr\/([0-9A-Z]{26})\.svg$/.exec(path);
        if (qr)
          return page(
            req,
            await qrSvg(qrContent(base, qr[1] as string)),
            TYPES[".svg"] as string,
            presenterHeaders,
          );
        if (path === "/present/files/genuine.pdf")
          return page(req, genuine, TYPES[".pdf"] as string, presenterHeaders);
        if (path === "/present/files/edited.pdf")
          return page(req, edited, TYPES[".pdf"] as string, presenterHeaders);
        if (path === "/present/issue" && req.method === "POST") {
          const product = PRODUCTS[issued % PRODUCTS.length] as string;
          const n = ++issued;
          const lot = `LOT-${100 + n}`;
          const made = await publish(
            `live${n}`,
            coaPdf(coaLines(product, lot, `R-LIVE-${n}`, "0.2")),
            product,
            lot,
          );
          live.unshift({ coaId: made.coaId, product, at: new Date().toLocaleTimeString() });
          return new Response(null, { status: 303, headers: { location: "/present#live" } });
        }
        return new Response("not here", { status: 404 });
      }
      if (path === "/rpc") return rpc(req, chain.rpc);
      if (sealing && path === `/rpc/${SEAL_CHAIN_ID}`) return rpc(req, sealing.rpc);
      // Policy mode: the regulator's issuer metadata, which verifiers check against the chain.
      if (state && path === "/state/issuer.json")
        return page(req, JSON.stringify(stateDocument), TYPES[".json"] as string);
      if (path.startsWith("/public/") || path.startsWith("/.well-known/")) {
        if (!apiOn) return new Response("switched off for the test", { status: 503 });
        return env.app.fetch(req);
      }
      if (path === "/verifier.json") {
        // The lab's accent colour, as its console last set it (deployments write it the same way).
        const [o] = await env.db.asSystem((tx) =>
          tx
            .select({ settings: organizations.settings })
            .from(organizations)
            .where(eq(organizations.id, env.orgId)),
        );
        const branding = (o?.settings as { branding?: unknown } | undefined)?.branding;
        return page(
          req,
          JSON.stringify({ ...config, ...(branding ? { branding } : {}) }),
          TYPES[".json"] as string,
        );
      }
      const file = fileIn(dist, path);
      if (file) {
        return page(req, readFileSync(file), TYPES[extname(file)] ?? "application/octet-stream");
      }
      return page(req, readFileSync(join(dist, "index.html")), TYPES[".html"] as string);
    },
  });

  // ---------------------------------------------------------------- the console host

  const consolePort = o.consolePort ?? o.port + 1;
  const consoleBase = `http://localhost:${consolePort}`;
  const cHeaders = consoleHeaders({ https: false });
  const consoleServer = serve({
    port: consolePort,
    fetch: async (req) => {
      const url = new URL(req.url);
      const path = url.pathname;
      if (o.mode === "test" && path.startsWith("/__e2e/")) return e2e(req, url);
      if (path.startsWith("/api/")) return env.app.fetch(req);
      const file = fileIn(consoleDist, path);
      if (file) {
        return page(
          req,
          readFileSync(file),
          TYPES[extname(file)] ?? "application/octet-stream",
          cHeaders,
        );
      }
      return page(
        req,
        readFileSync(join(consoleDist, "index.html")),
        TYPES[".html"] as string,
        cHeaders,
      );
    },
  });

  return {
    base,
    console: consoleBase,
    ...(login ? { login } : {}),
    scenarios,
    stop: () => {
      if (timer) clearInterval(timer);
      server.close();
      consoleServer.close();
      chain.stop();
      sealing?.stop();
    },
  };
}

// ---------------------------------------------------------------- the presenter page

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function card(base: string, title: string, what: string, expect: string, coaId: string) {
  const link = `${base}/v/${coaId}`;
  return `<article class="card">
  <img src="/present/qr/${coaId}.svg" alt="QR code for ${esc(title)}" width="180" height="180">
  <div>
    <h3>${esc(title)}</h3>
    <p>${esc(what)}</p>
    <p class="expect">The verifier says: <strong>${esc(expect)}</strong></p>
    <p><a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a></p>
  </div>
</article>`;
}

function presenterPage(
  base: string,
  s: Record<string, string>,
  live: { coaId: string; product: string; at: string }[],
  consoleBase: string,
  login: Login | undefined,
  policy: boolean,
) {
  const phone = base.startsWith("https://");
  const stateSection = s["STATE_MODE"]
    ? `<section>
  <h2>State mode: one batch, two labs</h2>
  <p>In this part of the demo a fictional regulator holds the one key that turns a lot number into a batch
  reference, for every licensed lab. A second fictional lab, ${esc(LAB_B_NAME)}, uses it too. Because both
  labs get the same reference for the same lot, the verifier can count every lab's samples and COAs for a batch.
  It shows counts and dates only, never another lab's results.</p>
  ${card(base, "A lot taken to a second lab", `${LAB_B_NAME} tested this lot first. The client then took the same lot to the demo lab and got this COA. Lab B typed the lot number differently; the batch is still the same.`, "Authentic and current, and the batch history shows 2 labs", s["STATE_MODE"])}
</section>`
    : "";
  const sealSection = policy
    ? `<section>
  <h2>Sealed into Ethereum</h2>
  <p>A second blockchain on this computer stands in for Ethereum. About once a minute the lab seals everything
  it has recorded into it; in real use this happens once a day. A minute or two after a COA is recorded, its
  verifier page shows a line "Sealed into Ethereum" with the time. The examples above are sealed already.</p>
</section>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Verified COA: live demo</title>
<link rel="stylesheet" href="/present/style.css">
</head>
<body>
<header>
  <h1>Verified COA: live demo</h1>
  <p>A fictional lab on a blockchain running on this computer. Every COA below was recorded by the lab's
  service the way a real one would be.
  ${phone ? `Scan any QR code with a phone camera: the demo is reachable at <strong>${esc(base)}</strong> while it runs.` : "Open a link to see what a shopper sees after scanning the QR code. For the phone view, open the browser's device toolbar (F12, then Ctrl+Shift+M)."}</p>
</header>
<main>
<section>
  <h2>Issue a COA now</h2>
  <p>The lab records the sample, uploads the COA, and approves it. The verifier shows "Recording in progress"
  for a few seconds, then "Authentic and current" once it is on the blockchain. Reload the verifier page to see it change.</p>
  <form method="post" action="/present/issue"><button type="submit">Issue a new COA</button></form>
  <div id="live">${live.map((l) => card(base, `${l.product}, issued ${l.at}`, "Issued just now from this page.", "Recording in progress, then Authentic and current", l.coaId)).join("\n")}</div>
</section>
<section>
  <h2>Examples</h2>
  ${card(base, "A genuine, current COA", "Recorded on the blockchain when it was issued. Nothing has changed since.", "Authentic and current", s["VALID"] as string)}
  ${card(base, "A COA the lab later corrected", "The product name was misprinted. The lab issued a correction that names this one.", "Authentic, but replaced, with a link to the correction", s["VALID_SUPERSEDED"] as string)}
  ${card(base, "The correction", "The corrected COA. Its batch history shows both.", "Authentic and current", s["SUCCESSOR"] as string)}
  ${card(base, "A COA the lab withdrew", "Withdrawn after testing: the sample was contaminated.", "Withdrawn by the lab, with the reason", s["REVOKED"] as string)}
  ${card(base, "A COA changed on the lab's server after it was recorded", "Someone edited the product name in the lab's database. The blockchain still holds the original.", "Does not match the lab's record", s["INVALID"] as string)}
</section>
${stateSection}
${sealSection}
<section>
  <h2>Check a PDF file</h2>
  <p>Open <a href="${esc(base)}/" target="_blank" rel="noopener">the verifier</a> and drop a file onto it. The file is checked on the device and never uploaded.</p>
  <ul>
    <li><a href="/present/files/genuine.pdf" download="genuine-coa.pdf">The genuine COA</a>: found on the blockchain, <strong>Authentic and current</strong>.</li>
    <li><a href="/present/files/edited.pdf" download="edited-coa.pdf">The same COA with one number edited</a> (Delta-9 THC 0.21 changed to 0.11): <strong>Not on record</strong>. Any edit, however small, is caught.</li>
  </ul>
</section>
<section>
  <h2>The lab's side: the console</h2>
  <p>Where lab staff record samples and publish COAs. Open <a href="${esc(consoleBase)}/" target="_blank" rel="noopener">${esc(consoleBase)}</a> and sign in with:</p>
  ${
    login
      ? `<dl class="login">
    <dt>Organization ID</dt><dd><code>${esc(login.organization)}</code></dd>
    <dt>Email</dt><dd><code>${esc(login.email)}</code></dd>
    <dt>Password</dt><dd><code>${esc(login.password)}</code></dd>
  </dl>
  <p>The first sign-in sets up a second factor: scan the QR code it shows with an authenticator app on your phone. This account has every role. Everything here is fictional and gone when the demo stops.</p>`
      : ""
  }
</section>
<section>
  <h2>Check it without this site</h2>
  <p>The verifier is open source and runs in the visitor's browser. Its <a href="${esc(base)}/independent" target="_blank" rel="noopener">independent page</a> shows how to check a COA from the command line, or with a separate verifier written in Python.</p>
</section>
</main>
</body>
</html>`;
}

const PRESENTER_CSS = `
:root { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1b1f24; background: #f6f7f9; line-height: 1.5; }
body { margin: 0; }
header { background: #0b3a75; color: #fff; padding: 1.5rem 2rem; }
header h1 { margin: 0 0 0.5rem; }
header strong { color: #ffe08a; }
main { max-width: 60rem; margin: 0 auto; padding: 1rem 2rem 3rem; }
section { margin-top: 2rem; }
.card { display: flex; gap: 1.25rem; align-items: center; background: #fff; border: 1px solid #d0d7de; border-radius: 0.5rem; padding: 1rem; margin: 0.75rem 0; }
.card img { flex: none; background: #fff; }
.card h3 { margin: 0 0 0.25rem; }
.card p { margin: 0.25rem 0; }
.expect { color: #0b4a1f; }
a { color: #0a58ca; overflow-wrap: anywhere; }
button { font: inherit; font-size: 1.1rem; padding: 0.6rem 1.2rem; border-radius: 0.375rem; border: 0; background: #0b4a1f; color: #fff; cursor: pointer; }
.login { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
.login dd { margin: 0; }
@media (max-width: 40rem) { .card { flex-direction: column; align-items: flex-start; } }
`;
