// pnpm demo:cotton: cotton lot traceability on the Verified COA protocol (a prototype).
//
// Follows one fictional lot of upland cotton from gin to mill on a local chain. Each party
// signs its own step with its own key: the gin (lot receipt), the classing office (an HVI
// classing certificate), the warehouse (a custody receipt), and the mill (a receipt). All steps
// share one lot reference, so the lot's whole history can be read and nothing can be hidden.
//
// It uses the protocol as it is: no protocol change. Cotton fields ride in `ext`, HVI values
// are analytes in an "other" panel, and each party is a signer under one issuer (the network
// operator). Separate issuers per party, with a shared lot-ID authority, is the next step.
//
// Checked with the real coa-verify command:
//
//   the classing certificate         VALID    (and the lot's history lists every step)
//   the same PDF, by file            VALID
//   that PDF with one HVI changed    NOT_FOUND
//   a re-class, which supersedes     the first becomes VALID_SUPERSEDED, both stay listed
//   a withdrawn re-class             REVOKED
//
// Exits non-zero if any verdict is not the expected one. Everything is local and fictional.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { LocalKeySigner, RegistryWriter } from "@vcoa/chain";
import {
  buildLink,
  type CoaRecord,
  generateId26,
  generateNonce,
  generateVrfKey,
  type IntakeRecord,
  type IssuerMetadata,
  KIND,
  purposeCode,
  type RevocationNotice,
  recordHash,
  sha256Hex,
  signBatchRef,
  timestampFromSeconds,
  utf8Encode,
} from "@vcoa/core";
import {
  createPublicClient,
  createWalletClient,
  type Hex,
  http,
  type PublicClient,
  parseEther,
} from "viem";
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

// Fresh keys every run, funded from the local chain's test account. Never real keys.
const admin = LocalKeySigner.random();
const gin = LocalKeySigner.random();
const classer = LocalKeySigner.random();
const warehouse = LocalKeySigner.random();
const mill = LocalKeySigner.random();
for (const s of [admin, gin, classer, warehouse, mill]) {
  await pub.waitForTransactionReceipt({
    hash: await funderWallet.sendTransaction({
      account: funder,
      chain,
      to: s.address,
      value: parseEther("10"),
    }),
  });
}
const writer = (signer: LocalKeySigner) =>
  new RegistryWriter({ publicClient: pub, transport: http(RPC), chain, registry, signer });

// ---------------------------------------------------------------- the lab's verification host

const bundles = new Map<string, unknown>(); // coaId -> bundle
const byRecord = new Map<string, unknown>(); // recordHash -> bundle
let issuerDocument: IssuerMetadata | undefined;
const server = createServer((req, res) => {
  const url = req.url ?? "";
  let body: unknown;
  if (url === "/.well-known/coa-issuer.json") body = issuerDocument;
  else if (url.startsWith("/public/v1/coas/by-record/")) body = byRecord.get(url.slice(26));
  else if (url.startsWith("/public/v1/coas/")) body = bundles.get(url.slice(16).toUpperCase());
  if (body === undefined) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${(server.address() as AddressInfo).port}`;

// ---------------------------------------------------------------- the fictional lot network

const vrf = generateVrfKey();
const issuer = { chainId, registry, issuerId: 1 };
const now = async () => Number((await pub.getBlock()).timestamp);
issuerDocument = {
  type: "issuer",
  v: 1,
  name: "Demo Cotton Lot Network (fictional)",
  domain: "localhost",
  verifyBaseUrl: base,
  licenses: [{ jurisdiction: "US-MS", authority: "Example authority", number: "DEMO-COTTON-0001" }],
  accreditations: [
    { standard: "Example classing standard", body: "Example body", certificate: "DEMO-HVI-1" },
  ],
  registries: [
    {
      chainId,
      address: registry,
      issuerId: 1,
      role: "records",
      fromBlock: Number(await pub.getBlockNumber()),
    },
  ],
  vrfKeys: [
    {
      id: "k1",
      alg: "bls12381-basic-v1",
      publicKey: vrf.publicKey,
      status: "active",
      validFrom: timestampFromSeconds(await now()),
    },
  ],
  disclosure: { batchHistory: "count-status" },
  contact: { email: "demo@example.com" },
  updatedAt: timestampFromSeconds(await now()),
};
await writer(admin).registerIssuer(
  recordHash(issuerDocument),
  `${base}/.well-known/coa-issuer.json`,
);
for (const s of [gin, classer, warehouse, mill]) await writer(admin).setSigner(1, s.address);
say(`Issuer 1 registered for "${issuerDocument.name}", served at ${base}.`);
say("Four signers authorized: gin, classing office, warehouse, mill.");

// One lot, one reference. The lot id is producer|lot (letters, digits, and |).
const tracking = { scheme: "lot" as const, jurisdiction: "US-MS", id: "DEMOGIN01|LOT-2026-0042" };
const { sigma, batchRef } = signBatchRef(vrf.secretKey, tracking);
const LOT_NAME = "Upland cotton, lot LOT-2026-0042 (25 bales)";

/** A custody step: the party records a receipt for the lot, before or after classing. */
async function custody(stage: "gin" | "warehouse" | "mill", party: string, signer: LocalKeySigner) {
  const record: IntakeRecord = {
    type: "intake",
    v: 1,
    nonce: generateNonce(),
    issuer,
    ext: { cotton: { stage, party, bales: 25, crop: 2026 } },
    intakeId: generateId26(),
    receivedAt: timestampFromSeconds(await now()),
    purpose: "other",
    sample: {
      labSampleId: `LOT-2026-0042-${stage.toUpperCase()}`,
      matrix: "plant-material",
      name: LOT_NAME,
      tracking,
      containerCount: 25,
      condition: "accepted",
    },
  };
  const hash = recordHash(record);
  await writer(signer).record(1, {
    kind: KIND.Intake,
    purpose: purposeCode(record.purpose),
    recordHash: hash,
    batchRef,
  });
  say(`  recorded: ${stage.padEnd(9)} ${party}`);
  return { record, hash };
}

interface Issued {
  record: CoaRecord;
  hash: string;
  file: Uint8Array;
  link: string;
  revocation?: RevocationNotice;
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
): Promise<Issued> {
  const coaId = generateId26();
  const file = makePdf([
    "HVI Classing Certificate (DEMO, FICTIONAL)",
    "Demo Classing Office",
    `Report ${name}${supersedes ? `, revision ${supersedes.record.report.revision + 1}` : ""}`,
    `Lot: ${LOT_NAME}`,
    `Micronaire: ${hvi.micronaire}   Length: ${hvi.length} in   Strength: ${hvi.strength} g/tex`,
    `Uniformity: ${hvi.uniformity} %   Color: ${hvi.color}   Leaf: ${hvi.leaf}`,
    `Verify: ${buildLink(base, coaId)}`,
  ]);
  const analyte = (name: string, key: string, value: string, unit?: string) => ({
    name,
    key,
    qualifier: "eq" as const,
    value,
    ...(unit ? { unit } : {}),
  });
  const record: CoaRecord = {
    type: "coa",
    v: 1,
    nonce: generateNonce(),
    issuer,
    ext: { cotton: { stage: "classing", party: "Demo Classing Office", bales: 25, crop: 2026 } },
    coaId,
    report: {
      number: name,
      revision: supersedes ? supersedes.record.report.revision + 1 : 0,
      issuedAt: timestampFromSeconds(await now()),
      purpose: "other",
      result: "none",
      jurisdiction: "US-MS",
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
    lab: {
      name: "Demo Classing Office",
      licenses: [{ jurisdiction: "US-MS", number: "DEMO-COTTON-0001" }],
    },
    sample: {
      labSampleId: "LOT-2026-0042",
      name: LOT_NAME,
      matrix: "plant-material",
      tracking,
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
          code: "other",
          status: "tested",
          method: { technique: "HVI" },
          analytes: [
            analyte("Micronaire", "micronaire", hvi.micronaire),
            analyte("Staple length", "length", hvi.length, "in"),
            analyte("Strength", "strength", hvi.strength, "g/tex"),
            analyte("Uniformity", "uniformity", hvi.uniformity, "%"),
            analyte("Color grade", "color", "31", undefined),
            analyte("Leaf grade", "leaf", hvi.leaf),
          ],
        },
      ],
    },
  };
  return { record, hash: recordHash(record), file, link: buildLink(base, coaId) };
}

async function publish(c: Issued, signer: LocalKeySigner) {
  const { txHash, blockNumber } = await writer(signer).record(1, {
    kind: KIND.Coa,
    purpose: purposeCode(c.record.report.purpose),
    recordHash: c.hash,
    batchRef,
    fileHash: c.record.file.sha256,
    supersedes: c.record.report.supersedes?.recordHash,
  });
  serve(c, {
    txHash,
    blockNumber: Number(blockNumber),
    recordedAt: timestampFromSeconds(await now()),
  });
}

function serve(c: Issued, anchor?: { txHash: string; blockNumber: number; recordedAt: string }) {
  const bundle = {
    type: "coa-bundle",
    v: 1,
    record: c.record,
    recordHash: c.hash,
    ...(anchor ? { anchor: { chainId, registry, issuerId: 1, ...anchor } } : {}),
    batch: { proofs: [{ authority: issuer, keyId: "k1", sigma }] },
    ...(c.revocation ? { revocation: c.revocation } : {}),
    issuerMetadata: issuerDocument,
  };
  bundles.set(c.record.coaId, bundle);
  byRecord.set(c.hash, bundle);
  writeFileSync(
    join(outDir, `${c.record.report.number}.bundle.json`),
    `${JSON.stringify(bundle, null, 2)}\n`,
  );
  writeFileSync(join(outDir, `${c.record.report.number}.pdf`), c.file);
}

// ---------------------------------------------------------------- coa-verify

const cli = join(root, "packages", "cli", "src", "bin.ts");
const rpcArgs = ["--rpc", RPC, "--single-rpc", "--dev"];
interface Run {
  code: number;
  out: string;
  json: {
    verdict: string;
    status?: { recordedAt: number };
    history?: { recordHash: string; status: string }[];
  };
}
async function coaVerify(args: string[]): Promise<Run> {
  const run = (extra: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      const p = spawn(
        process.execPath,
        ["--conditions=source", cli, ...args, ...rpcArgs, ...extra],
        { cwd: root },
      );
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (out += d));
      p.on("close", (code) => resolve({ code: code ?? -1, out }));
    });
  const [text, json] = await Promise.all([run([]), run(["--json"])]);
  return { code: text.code, out: text.out, json: JSON.parse(json.out) };
}

const VERDICT_CODE: Record<string, number> = {
  VALID: 0,
  VALID_SUPERSEDED: 10,
  REVOKED: 11,
  PENDING: 12,
  INVALID: 20,
  NOT_FOUND: 21,
  ERROR: 30,
};
let failures = 0;
async function step(
  title: string,
  args: string[],
  expected: string,
  also?: (r: Run) => string | undefined,
) {
  const r = await coaVerify(args);
  const extra = also?.(r);
  const ok =
    r.json.verdict === expected && r.code === VERDICT_CODE[expected] && extra === undefined;
  if (!ok) failures++;
  say(
    `  ${ok ? "ok  " : "FAIL"}  ${title.padEnd(58)} ${r.json.verdict}${ok ? "" : `  (expected ${expected})`}`,
  );
  if (extra) say(`        ${extra}`);
  if (!ok)
    say(
      r.out
        .split("\n")
        .map((l) => `        | ${l}`)
        .join("\n"),
    );
  return r;
}

// ---------------------------------------------------------------- the story

mkdirSync(outDir, { recursive: true });
say("");
say("One lot, from gin to mill:");
const ginReceipt = await custody("gin", "Demo Gin (fictional)", gin);
const a = await issueClassing("DEMO-HVI-0042", HVI, ginReceipt.hash);
await publish(a, classer);
say("  recorded: classing   Demo Classing Office (HVI certificate)");
await custody("warehouse", "Demo Warehouse (fictional)", warehouse);
await custody("mill", "Demo Mill (fictional)", mill);

say("");
say("Verifying with coa-verify:");
const first = await step(
  "1. The classing certificate, from its verification link",
  [a.link],
  "VALID",
  (r) => {
    const n = r.json.history?.length ?? 0;
    return n >= 4 ? undefined : `the lot's history should list all 4 steps; it lists ${n}`;
  },
);
say(
  `        (the lot's history lists ${first.json.history?.length ?? 0} records: gin, classing, warehouse, mill)`,
);
await step(
  "2. The same PDF, checked by file",
  [join(outDir, `${a.record.report.number}.pdf`), "--base-url", base],
  "VALID",
);

const tampered = a.file.slice();
const at = new TextDecoder().decode(a.file).indexOf("Micronaire: 4.2");
tampered["Micronaire: ".length + at] = "3".charCodeAt(0); // 4.2 -> 3.2
writeFileSync(join(outDir, "tampered.pdf"), tampered);
await step(
  "3. That PDF with one HVI value changed (micronaire 4.2 -> 3.2)",
  [join(outDir, "tampered.pdf"), "--base-url", base],
  "NOT_FOUND",
);

const b = await issueClassing(
  "DEMO-HVI-0042-R1",
  { ...HVI, micronaire: "4.4" },
  ginReceipt.hash,
  a,
);
await publish(b, classer);
await step(
  "4. The first class, once a re-class supersedes it",
  [a.link],
  "VALID_SUPERSEDED",
  (r) => {
    const listed = r.json.history?.some((h) => h.recordHash === a.hash);
    return listed ? undefined : "the superseded class must stay listed in the lot's history";
  },
);
await step("   The re-class", [b.link], "VALID");

const c = await issueClassing("DEMO-HVI-0042-R2", { ...HVI, micronaire: "3.0" }, ginReceipt.hash);
await publish(c, classer);
c.revocation = {
  type: "revocation",
  v: 1,
  nonce: generateNonce(),
  issuer,
  recordHash: c.hash,
  reasonCode: 1,
  reason: "Issued against the wrong lot.",
  date: timestampFromSeconds(await now()).slice(0, 10),
};
await writer(admin).revoke(1, c.hash, 1, recordHash(c.revocation));
serve(c);
await step("5. A class issued against the wrong lot, withdrawn", [c.link], "REVOKED");

server.close();
cleanup();
say("");
say(
  `Files are in ${outDir}. ${failures === 0 ? "Every verdict was as expected" : `${failures} step(s) failed`}, in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
);
process.exit(failures === 0 ? 0 : 1);
