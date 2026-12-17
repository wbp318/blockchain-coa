// pnpm demo:cotton-network: cotton lot traceability with every party its own issuer (a prototype).
//
// The first prototype (pnpm demo:cotton) runs the whole lot under one issuer. Here each party is
// an organisation of its own: a gin, a classing office, a warehouse and a mill each register as
// their own issuer, run their own verification host, and hold their own signing key. None of them
// can write under another's name. They are joined by one lot reference that a separate lot-ID
// authority hands out (spec 14.1, "state mode": a shared batch authority), so the lot's history
// reads across all four of them and no one party can change a lot's identity.
//
// It uses the protocol as it is: no protocol change. Checked with the real verifier code from
// @vcoa/core, with the lot authority as the one accepted batch authority:
//
//   the classing certificate        VALID, and the lot's history lists 5 records from 4 issuers
//   that PDF with one HVI changed   INVALID
//   a re-class, which supersedes    the first becomes VALID_SUPERSEDED, both stay listed
//   a verifier that trusts no       VALID, but the lot reference cannot be checked (a failed
//   lot authority                   batch.proof), so the cross-party history is not shown
//
// And down to the bale. The classing office makes one evidence leaf per bale (its tag, and a
// hash of the bale's own classing file, which stays private), builds a Merkle tree over the 25,
// and records the one root on-chain. The certificate lists the bales. Then, for a single bale:
//
//   a genuine bale's file + proof   the proof verifies against the certificate (evidence.inclusion)
//   that bale's file, one byte      its hash no longer matches the leaf
//   changed
//   a forged bale leaf              evidence.inclusion fails: the leaf is not one the certificate lists
//
// And who belongs to the lot. The lot authority records a Statement vouching for a list of the
// lot's parties and serves the list (spec 14.1). A verifier that fetches it names any issuer that
// recorded under the lot without being on it (batch.parties: warn); a corrected list, with the old
// one revoked, clears it.
//
// And down to the bale at every party. The gin, the warehouse and the mill each issue a report that
// lists the bales they handled, under a Merkle root of their own, as the classing office does. One
// bale's journey is its proof at each party; a bale the warehouse never listed shows as a gap.
//
// Exits non-zero if any verdict is not the expected one. Everything is local and fictional.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { LocalKeySigner, MultiEndpointReader, RegistryWriter } from "@vcoa/chain";
import {
  batchAuthorityPolicy,
  buildLink,
  bytesToHash,
  type CoaRecord,
  type EvidenceLeaf,
  type EvidenceProof,
  generateId26,
  generateNonce,
  generateVrfKey,
  getProfile,
  hashToBytes,
  type IntakeRecord,
  type IssuerMetadata,
  type IssuerRef,
  KIND,
  lotParties,
  lotPartiesHash,
  MerkleTree,
  purposeCode,
  recordHash,
  sha256Hex,
  signBatchRef,
  timestampFromSeconds,
  utf8Encode,
  type VerificationResult,
  validateDraft,
  verify,
} from "@vcoa/core";
import {
  createPublicClient,
  createWalletClient,
  type Hex,
  http,
  type PublicClient,
  parseEther,
} from "viem";
import {
  type JourneyRow,
  type Env as PageEnv,
  readJourney,
  verifyJourney,
} from "../apps/verifier/src/verify.ts";
import { deployRegistry } from "../packages/contracts/scripts/deploy-lib.ts";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const contractsDir = join(root, "packages", "contracts");
const outDir = join(root, "demo-output");
const started = Date.now();
const say = (s = "") => process.stdout.write(`${s}\n`);
const children: ChildProcess[] = [];
const cleanup = () => {
  for (const c of children) c.kill();
};
process.on("exit", cleanup);

// ---------------------------------------------------------------- a minimal, valid PDF

function makePdf(lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const text = lines
    .map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 72 ${740 - i * 20} Td (${esc(l)}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return utf8Encode(pdf);
}

// ---------------------------------------------------------------- local chain

const hardhat = join(contractsDir, "node_modules", "hardhat", "dist", "src", "cli.js");
say("Building the registry contract...");
const build = spawnSync(process.execPath, [hardhat, "build", "--quiet"], {
  cwd: contractsDir,
  encoding: "utf8",
});
if (build.status !== 0) {
  say(build.stdout + build.stderr);
  process.exit(1);
}
const artifact = JSON.parse(
  readFileSync(
    join(contractsDir, "artifacts", "contracts", "CoaRegistry.sol", "CoaRegistry.json"),
    "utf8",
  ),
) as { bytecode: Hex; abi: unknown };

const RPC_PORT = 18545;
const RPC = `http://127.0.0.1:${RPC_PORT}`;
say("Starting a local chain...");
const node = spawn(process.execPath, [hardhat, "node", "--port", String(RPC_PORT)], {
  cwd: contractsDir,
  stdio: "ignore",
});
children.push(node);
const pub = createPublicClient({ transport: http(RPC) }) as PublicClient;
for (let i = 0; ; i++) {
  try {
    await pub.getBlockNumber();
    break;
  } catch {
    if (i > 120) throw new Error("the local chain did not start");
    await new Promise((r) => setTimeout(r, 250));
  }
}
const chainId = await pub.getChainId();
const [funder] = (await createWalletClient({ transport: http(RPC) }).getAddresses()) as Hex[];
if (funder === undefined) throw new Error("no unlocked account");
const chain = {
  id: chainId,
  name: "local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
};
const funderWallet = createWalletClient({ account: funder, chain, transport: http(RPC) });

// ---------------------------------------------------------------- deploy

const deployment = await deployRegistry({
  publicClient: pub,
  walletClient: funderWallet,
  initCode: artifact.bytecode,
  compiler: { version: "0.8.38", evmVersion: "osaka", optimizer: { enabled: true, runs: 200 } },
  installProxy: async (rawTx, fundSigner) => {
    await fundSigner();
    await pub.waitForTransactionReceipt({
      hash: await pub.sendRawTransaction({ serializedTransaction: rawTx }),
    });
  },
});
const registry = deployment.address.toLowerCase();
say(`Registry deployed at ${deployment.address} (the same address on every chain).`);

// ---------------------------------------------------------------- five organisations

const writer = (signer: LocalKeySigner) =>
  new RegistryWriter({ publicClient: pub, transport: http(RPC), chain, registry, signer });
const now = async () => Number((await pub.getBlock()).timestamp);

interface Org {
  key: string;
  name: string;
  issuerId: number;
  ref: IssuerRef;
  admin: LocalKeySigner; // registers the issuer, authorizes the signer
  signer: LocalKeySigner; // signs the records
  base: string;
  server: Server;
  doc?: IssuerMetadata;
  bundles: Map<string, unknown>;
  byRecord: Map<string, unknown>;
  /** Bale proofs the host serves, by `<COAID>/<leaf>` (the verifier's bale page reads them). */
  proofs: Map<string, unknown>;
}

// One lot authority (issuer 1) and four parties (issuers 2 to 5), registered in this order on a
// fresh registry, so the ids are known before the metadata is written.
const spec = [
  { key: "authority", name: "Demo Lot Authority (fictional)" },
  { key: "gin", name: "Demo Gin (fictional)" },
  { key: "classer", name: "Demo Classing Office (fictional)" },
  { key: "warehouse", name: "Demo Warehouse (fictional)" },
  { key: "mill", name: "Demo Mill (fictional)" },
];
// The lot authority's lists of a lot's parties, by the lot's reference (step 8).
const partyLists = new Map<string, unknown>();
const evidenceUrl = /^\/public\/v1\/coas\/([^/]+)\/evidence\/([0-9a-f]{64})$/;
const orgs: Record<string, Org> = {};
for (const [i, s] of spec.entries()) {
  const org: Org = {
    ...s,
    issuerId: i + 1,
    ref: { chainId, registry, issuerId: i + 1 },
    admin: LocalKeySigner.random(),
    signer: LocalKeySigner.random(),
    base: "",
    server: createServer(),
    bundles: new Map(),
    byRecord: new Map(),
    proofs: new Map(),
  };
  for (const k of [org.admin, org.signer]) {
    await pub.waitForTransactionReceipt({
      hash: await funderWallet.sendTransaction({
        account: funder,
        chain,
        to: k.address,
        value: parseEther("10"),
      }),
    });
  }
  // Each party's own verification host: its metadata, and the records it has published.
  org.server.on("request", (req, res) => {
    const url = req.url ?? "";
    let body: unknown;
    if (url === "/.well-known/coa-issuer.json") body = org.doc;
    else if (url.startsWith("/public/v1/lots/") && url.endsWith("/parties"))
      body = partyLists.get(url.slice(16, -8));
    else if (evidenceUrl.test(url))
      body = org.proofs.get(
        (evidenceUrl.exec(url) as RegExpExecArray)
          .slice(1, 3)
          .join("/")
          .replace(/^[^/]+/, (m) => m.toUpperCase()),
      );
    else if (url.startsWith("/public/v1/coas/by-record/")) body = org.byRecord.get(url.slice(26));
    else if (url.startsWith("/public/v1/coas/"))
      body = org.bundles.get(url.slice(16).toUpperCase());
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((r) => org.server.listen(0, "127.0.0.1", r));
  org.base = `http://localhost:${(org.server.address() as AddressInfo).port}`;
  orgs[s.key] = org;
}
const authority = orgs["authority"] as Org;
const gin = orgs["gin"] as Org;
const classer = orgs["classer"] as Org;
const warehouse = orgs["warehouse"] as Org;
const mill = orgs["mill"] as Org;

// The lot authority holds the only VRF key. A party asks it for a lot's reference; a party never
// makes a reference of its own, so no party can give a lot a different identity.
const vrf = generateVrfKey();
const fromBlock = Number(await pub.getBlockNumber());
for (const o of Object.values(orgs)) {
  const validFrom = timestampFromSeconds(await now());
  o.doc = {
    type: "issuer",
    v: 1,
    name: o.name,
    domain: "localhost",
    verifyBaseUrl: o.base,
    licenses: [],
    accreditations: [],
    registries: [{ chainId, address: registry, issuerId: o.issuerId, role: "records", fromBlock }],
    vrfKeys:
      o === authority
        ? [
            {
              id: "lot-k1",
              alg: "bls12381-basic-v1",
              publicKey: vrf.publicKey,
              status: "active",
              validFrom,
            },
          ]
        : [],
    disclosure: { batchHistory: "count-status" },
    contact: { email: "demo@example.com" },
    updatedAt: validFrom,
  };
  await writer(o.admin).registerIssuer(recordHash(o.doc), `${o.base}/.well-known/coa-issuer.json`);
  if (o !== authority) await writer(o.admin).setSigner(o.issuerId, o.signer.address);
}
say("Registered five issuers, each with its own host and keys:");
for (const o of Object.values(orgs)) say(`  issuer ${o.issuerId}  ${o.name.padEnd(36)} ${o.base}`);

// One lot, one reference, from the authority. The lot id is producer|lot.
const tracking = { scheme: "lot" as const, jurisdiction: "US-MS", id: "DEMOGIN01|LOT-2026-0042" };
const { sigma, batchRef } = signBatchRef(vrf.secretKey, tracking);
const LOT_NAME = "Upland cotton, lot LOT-2026-0042 (25 bales)";
say(`The lot authority issues the lot's reference: ${batchRef.slice(0, 18)}...`);

/** A custody step: the party records a receipt for the lot under its own issuer. */
async function custody(org: Org, stage: string, bales = 25) {
  const record: IntakeRecord = {
    type: "intake",
    v: 1,
    nonce: generateNonce(),
    issuer: org.ref,
    ext: { cotton: { stage, party: org.name, bales, crop: 2026 } },
    intakeId: generateId26(),
    receivedAt: timestampFromSeconds(await now()),
    purpose: "other",
    sample: {
      labSampleId: `LOT-2026-0042-${stage.toUpperCase()}`,
      matrix: "cotton-lint",
      name: LOT_NAME,
      tracking,
      containerCount: bales,
      condition: "accepted",
    },
  };
  const hash = recordHash(record);
  await writer(org.signer).record(org.issuerId, {
    kind: KIND.Intake,
    purpose: purposeCode(record.purpose),
    recordHash: hash,
    batchRef,
  });
  say(`  recorded by issuer ${org.issuerId}: ${stage.padEnd(10)} ${org.name}`);
  return { record, hash };
}

interface Issued {
  record: CoaRecord;
  hash: string;
  file: Uint8Array;
  link: string;
  bundle?: unknown;
}

interface Hvi {
  micronaire: string;
  length: string;
  strength: string;
  uniformity: string;
  color: string;
  leaf: string;
}
const HVI: Hvi = {
  micronaire: "4.2",
  length: "1.17",
  strength: "31.5",
  uniformity: "82.0",
  color: "31-3",
  leaf: "3",
};

/** The classing office's certificate: HVI values for the lot, as a PDF and a record. */
async function issueClassing(
  name: string,
  hvi: Hvi,
  intakeHash: string,
  supersedes?: Issued,
  evidence?: { leaf: string; kind: "bale-record"; label: string }[],
): Promise<Issued> {
  const coaId = generateId26();
  const link = buildLink(classer.base, coaId);
  const file = makePdf([
    "HVI Classing Certificate (DEMO, FICTIONAL)",
    classer.name,
    `Report ${name}${supersedes ? `, revision ${supersedes.record.report.revision + 1}` : ""}`,
    `Lot: ${LOT_NAME}`,
    `Micronaire: ${hvi.micronaire}   Length: ${hvi.length} in   Strength: ${hvi.strength} g/tex`,
    `Uniformity: ${hvi.uniformity} %   Color: ${hvi.color}   Leaf: ${hvi.leaf}`,
    `Verify: ${link}`,
  ]);
  const analyte = (n: string, key: string, value: string, unit?: string) => ({
    name: n,
    key,
    qualifier: "eq" as const,
    value,
    ...(unit ? { unit } : {}),
  });
  const record: CoaRecord = {
    type: "coa",
    v: 1,
    nonce: generateNonce(),
    issuer: classer.ref,
    ext: { cotton: { stage: "classing", party: classer.name, bales: 25, crop: 2026 } },
    coaId,
    ...(evidence ? { evidence } : {}),
    report: {
      number: name,
      revision: supersedes ? supersedes.record.report.revision + 1 : 0,
      issuedAt: timestampFromSeconds(await now()),
      purpose: "other",
      result: "none",
      jurisdiction: "US-MS",
      profile: "cotton-classing",
      approvedBy: [{ name: "A. Classer", title: "Classing Supervisor" }],
      ...(supersedes
        ? {
            supersedes: {
              recordHash: supersedes.hash,
              coaId: supersedes.record.coaId,
              reasonCode: "result-correction" as const,
              reason: "Re-class after a sample re-pull.",
            },
          }
        : {}),
    },
    lab: { name: classer.name, licenses: [] },
    sample: {
      labSampleId: "LOT-2026-0042",
      name: LOT_NAME,
      matrix: "cotton-lint",
      tracking,
      // When the classing office received the sample: the date its own intake recorded.
      receivedAt: classingReceipt.record.receivedAt,
      intake: { recordHash: intakeHash },
    },
    file: {
      name: `${name}.pdf`,
      mediaType: "application/pdf",
      size: file.length,
      sha256: sha256Hex(file),
    },
    results: {
      panels: [
        {
          code: "hvi",
          status: "tested",
          method: { technique: "HVI" },
          analytes: [
            analyte("Micronaire", "micronaire", hvi.micronaire),
            analyte("Staple length", "length", hvi.length, "in"),
            analyte("Strength", "strength", hvi.strength, "g/tex"),
            analyte("Uniformity", "uniformity", hvi.uniformity, "%"),
            analyte("Color grade", "color", "31"),
            analyte("Leaf grade", "leaf", hvi.leaf),
          ],
        },
      ],
    },
  };
  return { record, hash: recordHash(record), file, link };
}

async function publish(c: Issued, org: Org = classer) {
  const { txHash, blockNumber } = await writer(org.signer).record(org.issuerId, {
    kind: KIND.Coa,
    purpose: purposeCode(c.record.report.purpose),
    recordHash: c.hash,
    batchRef,
    fileHash: c.record.file.sha256,
    supersedes: c.record.report.supersedes?.recordHash,
  });
  // The bundle names its own issuer, and carries the lot authority's proof for the reference.
  const bundle = {
    type: "coa-bundle",
    v: 1,
    record: c.record,
    recordHash: c.hash,
    anchor: {
      chainId,
      registry,
      issuerId: org.issuerId,
      txHash,
      blockNumber: Number(blockNumber),
      recordedAt: timestampFromSeconds(await now()),
    },
    batch: { proofs: [{ authority: authority.ref, keyId: "lot-k1", sigma }] },
    issuerMetadata: org.doc,
  };
  c.bundle = bundle;
  org.bundles.set(c.record.coaId, bundle);
  org.byRecord.set(c.hash, bundle);
  writeFileSync(join(outDir, `${c.record.report.number}.pdf`), c.file);
}

// ---------------------------------------------------------------- the verifier

const chainReader = new MultiEndpointReader({
  // cacheTime 0: viem caches the block number for a few seconds, and a stale one predates the records.
  endpoints: {
    [chainId]: [createPublicClient({ transport: http(RPC), cacheTime: 0 }) as PublicClient],
  },
  allowSingleEndpoint: true,
});
const verifyDeps = {
  chain: chainReader,
  now: () => Math.floor(Date.now() / 1000),
  fetchDocument: async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  },
  // The lot authority's own metadata, accepted only if it is the document on record on-chain.
  authorityMetadata: async (a: IssuerRef) => {
    if (a.issuerId !== authority.issuerId) return undefined;
    const snap = await chainReader.snapshot(chainId, registry as Hex);
    const info = await snap.getIssuer(a.issuerId);
    const doc = (await (
      await fetch(`${authority.base}/.well-known/coa-issuer.json`)
    ).json()) as IssuerMetadata;
    return info !== undefined && recordHash(doc) === info.metadataHash ? doc : undefined;
  },
};
// A verifier that accepts exactly one batch authority: the lot authority. It trusts the classing
// office's issuer for the certificate itself, and reads the lot's history across every issuer.
const trust = (policy: boolean) => ({
  issuer: classer.ref,
  resolvedFromDomain: false,
  allowDevelopmentHosts: true,
  ...(policy ? { policy: batchAuthorityPolicy([authority.ref]), batchAcrossIssuers: true } : {}),
});
const linkInput = (c: Issued, file?: Uint8Array, evidenceProofs?: EvidenceProof[]) => ({
  mode: "link" as const,
  id: c.record.coaId,
  baseUrl: classer.base,
  bundle: c.bundle,
  ...(file ? { file } : {}),
  ...(evidenceProofs ? { evidenceProofs } : {}),
});

const VERDICT_CODE = ["VALID", "VALID_SUPERSEDED", "REVOKED", "INVALID", "NOT_FOUND"];
let failures = 0;
function show(
  title: string,
  r: VerificationResult,
  expected: string,
  also?: (r: VerificationResult) => string | undefined,
) {
  const extra = also?.(r);
  const ok = r.verdict === expected && VERDICT_CODE.includes(expected) && extra === undefined;
  if (!ok) failures++;
  say(
    `  ${ok ? "ok  " : "FAIL"}  ${title.padEnd(58)} ${r.verdict}${ok ? "" : `  (expected ${expected})`}`,
  );
  if (extra) say(`        ${extra}`);
  if (r.error) say(`        error: ${r.error}`);
  if (!ok)
    say(
      JSON.stringify(
        r.core.concat(r.extended).filter((c) => c.outcome === "fail"),
        null,
        2,
      )
        .split("\n")
        .map((l) => `        | ${l}`)
        .join("\n"),
    );
}
const owners = (r: VerificationResult) =>
  (r.history ?? []).map((h) => (h as { issuerId?: number }).issuerId);

// ---------------------------------------------------------------- the story

mkdirSync(outDir, { recursive: true });
say("");
say("One lot, from gin to mill, each step by its own issuer:");
const ginReceipt = await custody(gin, "gin");
const classingReceipt = await custody(classer, "sample"); // the classing office receives the sample

// The bales. Each has a tag and its own classing file (private to the classing office); the leaf
// commits to the file's hash, not its contents.
const BALES = 25;
const baleTag = (i: number) => `DEMOGIN01-0042-${String(i + 1).padStart(3, "0")}`;
const baleFile = (i: number) =>
  utf8Encode(
    JSON.stringify({
      tag: baleTag(i),
      weightLb: 480 + ((i * 7) % 21),
      micronaire: (3.9 + ((i * 3) % 9) / 10).toFixed(1),
      length: (1.12 + (i % 6) / 100).toFixed(2),
      strength: (29.5 + (i % 7) * 0.5).toFixed(1),
    }),
  );
const baleLeaf = async (i: number, file = baleFile(i)): Promise<EvidenceLeaf> => ({
  type: "evidence",
  v: 1,
  nonce: generateNonce(),
  issuer: classer.ref,
  ext: { cotton: { bale: baleTag(i) } },
  kind: "bale-record",
  createdAt: timestampFromSeconds(await now()),
  source: { instrument: "Demo HVI line (fictional)" },
  labSampleIds: [baleTag(i)],
  manifest: [{ path: `bales/${baleTag(i)}.json`, size: file.length, sha256: sha256Hex(file) }],
});
const leaves: EvidenceLeaf[] = [];
for (let i = 0; i < BALES; i++) leaves.push(await baleLeaf(i));
const leafHashes = leaves.map((l) => recordHash(l));
const tree = new MerkleTree(leafHashes.map(hashToBytes));
const baleRoot = bytesToHash(tree.root);
// The one on-chain record for all 25 bales, recorded before the certificate that lists them.
await writer(classer.signer).record(classer.issuerId, {
  kind: KIND.EvidenceRoot,
  purpose: 0,
  recordHash: baleRoot,
});
say(
  `  recorded by issuer ${classer.issuerId}: one Merkle root over ${BALES} bales (${baleRoot.slice(0, 12)}...)`,
);
const baleProof = (
  i: number,
  leaf = leaves[i] as EvidenceLeaf,
  leafHash = leafHashes[i] as string,
): EvidenceProof => ({
  leaf,
  leafHash,
  root: baleRoot,
  index: i,
  size: BALES,
  path: tree.proof(i).map(bytesToHash),
});

const a = await issueClassing(
  "DEMO-NET-HVI-0042",
  HVI,
  classingReceipt.hash,
  undefined,
  leaves.map((_, i) => ({
    leaf: leafHashes[i] as string,
    kind: "bale-record" as const,
    label: baleTag(i),
  })),
);
await publish(a);
// The classing office's host serves each bale's proof, as the lab API does (the bale pages read it).
for (let i = 0; i < BALES; i++) {
  classer.proofs.set(`${a.record.coaId}/${leafHashes[i]}`, {
    type: "bale-proof",
    v: 1,
    coaId: a.record.coaId,
    proof: baleProof(i),
  });
}
say(`  recorded by issuer ${classer.issuerId}: classing    ${classer.name} (HVI certificate)`);
const warehouseReceipt = await custody(warehouse, "warehouse");
const millReceipt = await custody(mill, "mill");

say("");
say("Verifying with the core verifier (the lot authority is the one accepted batch authority):");
const first = await verify(linkInput(a), trust(true), verifyDeps);
show("1. The classing certificate, from its verification link", first, "VALID", (r) => {
  const ids = new Set(owners(r));
  return (r.history?.length ?? 0) === 5 && ids.size === 4
    ? undefined
    : `the lot's history should list 5 records from 4 issuers; it lists ${r.history?.length ?? 0} from ${ids.size}`;
});
say(
  `        (history: ${(first.history ?? []).map((h) => `issuer ${(h as { issuerId?: number }).issuerId}`).join(", ")})`,
);

// The certificate against the cotton profile (spec 9.9): tracking, matrix, HVI keys and units.
const profileCheck = validateDraft(getProfile("cotton-classing"), a.record);
const profileOk = profileCheck.errors.length === 0 && profileCheck.warnings.length === 0;
if (!profileOk) failures++;
say(
  `  ${profileOk ? "ok  " : "FAIL"}  The certificate against the cotton-classing profile      ${profileCheck.errors.length} errors, ${profileCheck.warnings.length} warnings`,
);
for (const i of [...profileCheck.errors, ...profileCheck.warnings])
  say(`        ${i.path}: ${i.message}`);

const tampered = a.file.slice();
const at = new TextDecoder().decode(a.file).indexOf("Micronaire: 4.2");
tampered["Micronaire: ".length + at] = "3".charCodeAt(0); // 4.2 -> 3.2
writeFileSync(join(outDir, "tampered-network.pdf"), tampered);
show(
  "2. That PDF with one HVI value changed (micronaire 4.2 -> 3.2)",
  await verify(linkInput(a, tampered), trust(true), verifyDeps),
  "INVALID",
);

show(
  "3. The same certificate, for a verifier that trusts no lot authority",
  await verify(linkInput(a), trust(false), verifyDeps),
  "VALID",
  (r) => {
    const proof = r.extended.find((c) => c.id === "batch.proof");
    return proof?.outcome === "fail" && r.history === undefined
      ? undefined
      : "without the lot authority the reference must not be checkable, and no history shown";
  },
);

// One bale, from the mill's side: it is handed the bale's file and its proof.
const outcomeOf = (r: VerificationResult, id: string) =>
  r.extended.find((c) => c.id === id)?.outcome;
function expectCheck(title: string, r: VerificationResult, id: string, expected: string) {
  const got = outcomeOf(r, id);
  const ok = r.verdict === "VALID" && got === expected;
  if (!ok) failures++;
  say(
    `  ${ok ? "ok  " : "FAIL"}  ${title.padEnd(58)} ${id}: ${got}${ok ? "" : `  (expected ${expected}, verdict ${r.verdict})`}`,
  );
}
const BALE = 6; // bale 7 of 25
// The files a reader would drop on the verifier's "Check one bale" page (/bale): the bale's proof,
// and the bale's own file.
writeFileSync(
  join(outDir, `${baleTag(BALE)}.proof.json`),
  `${JSON.stringify({ type: "bale-proof", v: 1, coaId: a.record.coaId, proof: baleProof(BALE) }, null, 2)}\n`,
);
writeFileSync(join(outDir, `${baleTag(BALE)}.json`), baleFile(BALE));
const baleBytes = baleFile(BALE);
const fileMatchesLeaf = (file: Uint8Array, leaf: EvidenceLeaf) =>
  sha256Hex(file) === leaf.manifest[0]?.sha256;
say(
  `  Bale ${baleTag(BALE)}: the file matches its leaf: ${fileMatchesLeaf(baleBytes, leaves[BALE] as EvidenceLeaf)}`,
);
expectCheck(
  "4. That bale's proof against the certificate",
  await verify(linkInput(a, undefined, [baleProof(BALE)]), trust(true), verifyDeps),
  "evidence.inclusion",
  "pass",
);
const changedBale = baleBytes.slice();
changedBale[changedBale.length - 3] = (changedBale[changedBale.length - 3] as number) ^ 1;
const changedMatches = fileMatchesLeaf(changedBale, leaves[BALE] as EvidenceLeaf);
if (changedMatches) failures++;
say(
  `  ${changedMatches ? "FAIL" : "ok  "}  5. That bale's file with one byte changed                      hash matches the leaf: ${changedMatches}`,
);
const forged = await baleLeaf(BALE, changedBale); // the bale as the forger claims it
expectCheck(
  "6. A forged leaf for that bale, with a path to the real root",
  await verify(
    linkInput(a, undefined, [baleProof(BALE, forged, recordHash(forged))]),
    trust(true),
    verifyDeps,
  ),
  "evidence.inclusion",
  "fail",
);

const b = await issueClassing(
  "DEMO-NET-HVI-0042-R1",
  { ...HVI, micronaire: "4.4" },
  classingReceipt.hash,
  a,
);
await publish(b);
show(
  "7. The first class, once a re-class supersedes it",
  await verify(linkInput(a), trust(true), verifyDeps),
  "VALID_SUPERSEDED",
  (r) =>
    r.history?.some((h) => h.recordHash === a.hash)
      ? undefined
      : "the superseded class must stay listed in the lot's history",
);
show("   The re-class", await verify(linkInput(b), trust(true), verifyDeps), "VALID");

// 8. Who belongs to the lot. The lot authority records a Statement vouching for a list of the
// lot's parties, under the lot's reference, and serves the list. It first leaves the mill off.
await writer(authority.admin).setSigner(authority.issuerId, authority.signer.address);
const vouch = async (parties: Org[]) => {
  const doc = lotParties(
    authority.ref,
    batchRef,
    parties.map((p) => p.ref),
  );
  const hash = lotPartiesHash(doc);
  await writer(authority.signer).record(authority.issuerId, {
    kind: KIND.Statement,
    purpose: 0,
    recordHash: hash,
    batchRef,
  });
  partyLists.set(batchRef, doc);
  return hash;
};
const withLists = {
  ...verifyDeps,
  lotParties: async (_authority: IssuerRef, ref: string) => {
    const r = await fetch(`${authority.base}/public/v1/lots/${ref}/parties`);
    return r.ok ? ((await r.json()) as unknown) : undefined;
  },
};
const firstList = await vouch([gin, classer, warehouse]);
const unlisted = await verify(linkInput(b), trust(true), withLists);
expectCheck("8a. The lot authority's list leaves the mill off", unlisted, "batch.parties", "warn");
say(`        (${unlisted.extended.find((c) => c.id === "batch.parties")?.detail})`);
// A corrected list, and the old one revoked: the old one is no longer believed, the new one is.
await vouch([gin, classer, warehouse, mill]);
await writer(authority.signer).revoke(authority.issuerId, firstList as Hex, 1);
expectCheck(
  "8b. A corrected list names the mill; the old list is revoked",
  await verify(linkInput(b), trust(true), withLists),
  "batch.parties",
  "pass",
);

// 9. Down to the bale at every party. The gin, the warehouse and the mill each issue a report that
// lists the bales it handled, one evidence leaf per bale (the tag, and a hash of that party's own
// file for the bale), one Merkle root on-chain under its own issuer, as the classing office did. A
// bale's journey is its proof at each party. The warehouse never received bale 13, and the mill
// received what the warehouse sent.
say("");
say("Down to the bale at every party:");
const MISSING = 12; // bale 13: left the gin and the classing office, never recorded at the warehouse
const everyBale = Array.from({ length: BALES }, (_, i) => i);
const stageFile = (stage: string, i: number) =>
  utf8Encode(
    JSON.stringify({
      tag: baleTag(i),
      stage,
      weightLb: 480 + ((i * 7) % 21) - (stage === "mill" ? 1 : 0),
    }),
  );
interface Stage {
  org: Org;
  certificate: Issued;
  has(i: number): boolean;
  proof(i: number): EvidenceProof | undefined;
}
async function stageReport(
  org: Org,
  stage: string,
  title: string,
  bales: number[],
  receipt: { hash: string },
): Promise<Stage> {
  const leafOf = async (i: number): Promise<EvidenceLeaf> => {
    const file = stageFile(stage, i);
    return {
      type: "evidence",
      v: 1,
      nonce: generateNonce(),
      issuer: org.ref,
      ext: { cotton: { bale: baleTag(i), stage } },
      kind: "bale-record",
      createdAt: timestampFromSeconds(await now()),
      source: { instrument: `${org.name} bale record` },
      labSampleIds: [baleTag(i)],
      manifest: [
        { path: `bales/${baleTag(i)}.${stage}.json`, size: file.length, sha256: sha256Hex(file) },
      ],
    };
  };
  const own: EvidenceLeaf[] = [];
  for (const i of bales) own.push(await leafOf(i));
  const hashes = own.map((l) => recordHash(l));
  const stageTree = new MerkleTree(hashes.map(hashToBytes));
  const root = bytesToHash(stageTree.root);
  await writer(org.signer).record(org.issuerId, {
    kind: KIND.EvidenceRoot,
    purpose: 0,
    recordHash: root,
  });
  const coaId = generateId26();
  const link = buildLink(org.base, coaId);
  const number = `DEMO-NET-${stage.toUpperCase()}-0042`;
  const file = makePdf([
    `${title} (DEMO, FICTIONAL)`,
    org.name,
    `Lot: ${LOT_NAME}`,
    `Bales listed: ${bales.length} of ${BALES}`,
    `Verify: ${link}`,
  ]);
  const record: CoaRecord = {
    type: "coa",
    v: 1,
    nonce: generateNonce(),
    issuer: org.ref,
    ext: { cotton: { stage, party: org.name, bales: bales.length, crop: 2026 } },
    coaId,
    evidence: bales.map((b, k) => ({
      leaf: hashes[k] as string,
      kind: "bale-record" as const,
      label: baleTag(b),
    })),
    report: {
      number,
      revision: 0,
      issuedAt: timestampFromSeconds(await now()),
      purpose: "other",
      result: "none",
      jurisdiction: "US-MS",
      approvedBy: [{ name: `A. ${stage}`, title: "Supervisor" }],
    },
    lab: { name: org.name, licenses: [] },
    sample: {
      labSampleId: "LOT-2026-0042",
      name: LOT_NAME,
      matrix: "cotton-lint",
      tracking,
      intake: { recordHash: receipt.hash },
    },
    file: {
      name: `${number}.pdf`,
      mediaType: "application/pdf",
      size: file.length,
      sha256: sha256Hex(file),
    },
    results: {
      panels: [
        {
          code: "other",
          status: "tested",
          method: { technique: "Bale count" },
          analytes: [
            {
              name: "Bales listed",
              key: "bales",
              qualifier: "eq" as const,
              value: String(bales.length),
            },
          ],
        },
      ],
    },
  };
  const certificate: Issued = { record, hash: recordHash(record), file, link };
  await publish(certificate, org);
  for (const k of bales.keys()) {
    org.proofs.set(`${coaId}/${hashes[k]}`, {
      type: "bale-proof",
      v: 1,
      coaId,
      proof: {
        leaf: own[k] as EvidenceLeaf,
        leafHash: hashes[k] as string,
        root,
        index: k,
        size: bales.length,
        path: stageTree.proof(k).map(bytesToHash),
      },
    });
  }
  say(`  ${org.name}: ${number}, ${bales.length} bales, one root (${root.slice(0, 12)}...)`);
  return {
    org,
    certificate,
    has: (i) => bales.includes(i),
    proof: (i) => {
      const k = bales.indexOf(i);
      if (k < 0) return undefined;
      return {
        leaf: own[k] as EvidenceLeaf,
        leafHash: hashes[k] as string,
        root,
        index: k,
        size: bales.length,
        path: stageTree.proof(k).map(bytesToHash),
      };
    },
  };
}
const ginStage = await stageReport(gin, "gin", "Gin bale report", everyBale, ginReceipt);
const warehouseStage = await stageReport(
  warehouse,
  "warehouse",
  "Warehouse receipt",
  everyBale.filter((i) => i !== MISSING),
  warehouseReceipt,
);
const millStage = await stageReport(
  mill,
  "mill",
  "Mill receiving report",
  everyBale.filter((i) => i !== MISSING),
  millReceipt,
);
// The classing office's certificate is the one already issued (a); it has since been replaced.
const classerStage: Stage = {
  org: classer,
  certificate: a,
  has: () => true,
  proof: (i) => baleProof(i),
};
const journey = [ginStage, classerStage, warehouseStage, millStage];
/** One bale across the parties: its proof at each, checked against that party's own certificate. */
async function followBale(i: number): Promise<string[]> {
  const states: string[] = [];
  for (const s of journey) {
    const proof = s.proof(i);
    if (proof === undefined) {
      states.push("not listed");
      continue;
    }
    const r = await verify(
      {
        mode: "link" as const,
        id: s.certificate.record.coaId,
        baseUrl: s.org.base,
        bundle: s.certificate.bundle,
        evidenceProofs: [proof],
      },
      { ...trust(true), issuer: s.org.ref },
      verifyDeps,
    );
    const proven = outcomeOf(r, "evidence.inclusion") === "pass";
    // A certificate its issuer has since replaced still lists the bale; say so.
    if (proven && r.verdict === "VALID") states.push("recorded");
    else if (proven && r.verdict === "VALID_SUPERSEDED") states.push("recorded (replaced)");
    else states.push("FAILED");
  }
  return states;
}
for (const [i, expected] of [
  [6, ["recorded", "recorded (replaced)", "recorded", "recorded"]],
  [MISSING, ["recorded", "recorded (replaced)", "not listed", "not listed"]],
] as const) {
  const got = await followBale(i);
  const ok = got.join("|") === expected.join("|");
  if (!ok) failures++;
  say(`  ${ok ? "ok  " : "FAIL"}  9. Bale ${baleTag(i)}:`);
  for (const [k, s] of journey.entries()) say(`        ${s.org.name.padEnd(36)} ${got[k]}`);
}

// 10. The verifier's own "follow a bale" code, on a journey file: each party's certificate is read
// from its own host and its issuer from its own domain, and the bale is found in each by its tag.
// A party whose certificate does not list the bale is a gap, said by the certificate itself.
say("");
say("The verifier's journey page, on a journey file (each party resolved from its own domain):");
const journeyFile = (i: number) => ({
  type: "bale-journey",
  v: 1,
  steps: journey.map((s) => ({
    base: s.org.base,
    coaId: s.certificate.record.coaId,
    tag: baleTag(i),
  })),
});
const pageEnv: PageEnv = {
  config: { rpc: { [String(chainId)]: [RPC] }, allowSingleRpc: true, allowDevelopmentHosts: true },
  base: classer.base,
  fetchBytes: async (url) => {
    const r = await fetch(url);
    return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  },
  chain: () => chainReader,
  now: () => Math.floor(Date.now() / 1000),
};
for (const [i, expected] of [
  [6, ["covered", "coveredReplaced", "covered", "covered"]],
  [MISSING, ["covered", "coveredReplaced", "notListed", "notListed"]],
] as const) {
  writeFileSync(
    join(outDir, `${baleTag(i)}.journey.json`),
    `${JSON.stringify(journeyFile(i), null, 2)}\n`,
  );
  const parsed = readJourney(utf8Encode(JSON.stringify(journeyFile(i))));
  let rows: JourneyRow[] = [];
  if (typeof parsed !== "string") await verifyJourney(parsed, pageEnv, (r) => (rows = r));
  const got = rows.map((r) => r.state);
  const ok = got.join("|") === expected.join("|");
  if (!ok) failures++;
  say(`  ${ok ? "ok  " : "FAIL"}  10. Bale ${baleTag(i)}:`);
  for (const r of rows) say(`        ${(r.party ?? r.step.base).padEnd(36)} ${r.state}`);
}

for (const o of Object.values(orgs)) o.server.close();
cleanup();
say("");
say(
  `Files are in ${outDir}. ${failures === 0 ? "Every verdict was as expected" : `${failures} step(s) failed`}, in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
);
process.exit(failures === 0 ? 0 : 1);
