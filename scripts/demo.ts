// pnpm demo: the walking skeleton (plan P3.2, milestone M1).
//
// Starts a local chain, deploys the registry, plays a fictional lab (registers an issuer,
// authorizes a signer, records an intake and a COA, serves its issuer document and bundles),
// then runs the real coa-verify command through each change of state and checks every verdict:
//
//   the COA                         VALID
//   the same PDF, by file           VALID
//   that PDF with one byte changed  NOT_FOUND
//   the original, once superseded   VALID_SUPERSEDED
//   a retest COA, revoked           REVOKED
//   the successor, after its        INVALID   (and still listed in the batch history, as void)
//     signer's key is invalidated
//   the successor, re-attested      VALID     (with its original recording time)
//     by a new signer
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
const s1 = LocalKeySigner.random();
const s2 = LocalKeySigner.random();
for (const s of [admin, s1, s2]) {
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

// ---------------------------------------------------------------- the fictional lab

const vrf = generateVrfKey();
const issuer = { chainId, registry, issuerId: 1 };
const now = async () => Number((await pub.getBlock()).timestamp);
issuerDocument = {
  type: "issuer",
  v: 1,
  name: "Demo Testing Laboratory (fictional)",
  domain: "localhost",
  verifyBaseUrl: base,
  licenses: [{ jurisdiction: "US-TX", authority: "Example authority", number: "DEMO-0001" }],
  accreditations: [
    {
      standard: "ISO/IEC 17025:2017",
      body: "Example accreditation body",
      certificate: "DEMO-17025",
    },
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
await writer(admin).setSigner(1, s1.address);
say(`Issuer 1 registered for "${issuerDocument.name}", served at ${base}.`);

const tracking = { scheme: "lot" as const, jurisdiction: "US-TX", id: "DEMO-HEMP-01|LOT-2026-114" };
const { sigma, batchRef } = signBatchRef(vrf.secretKey, tracking);

const intake: IntakeRecord = {
  type: "intake",
  v: 1,
  nonce: generateNonce(),
  issuer,
  intakeId: generateId26(),
  receivedAt: timestampFromSeconds(await now()),
  purpose: "compliance",
  sample: { labSampleId: "S-2026-0114", matrix: "edible", name: "Demo Gummies 10 mg", tracking },
};
const intakeHash = recordHash(intake);
await writer(s1).record(1, { kind: KIND.Intake, purpose: 1, recordHash: intakeHash, batchRef });

interface Issued {
  record: CoaRecord;
  hash: string;
  file: Uint8Array;
  link: string;
  revocation?: RevocationNotice;
}

async function issueCoa(
  name: string,
  result: "pass" | "fail",
  supersedes?: Issued,
): Promise<Issued> {
  const coaId = generateId26();
  const file = makePdf([
    "Certificate of Analysis (DEMO, FICTIONAL)",
    "Demo Testing Laboratory",
    `Report ${name}${supersedes ? `, revision ${supersedes.record.report.revision + 1}` : ""}`,
    "Sample: Demo Gummies 10 mg, lot LOT-2026-114",
    "Delta-9 THC: 0.21 %   Total delta-9 THC: 0.21 %",
    `Result: ${result.toUpperCase()}`,
    `Verify: ${buildLink(base, coaId)}`,
  ]);
  const record: CoaRecord = {
    type: "coa",
    v: 1,
    nonce: generateNonce(),
    issuer,
    coaId,
    report: {
      number: name,
      revision: supersedes ? supersedes.record.report.revision + 1 : 0,
      issuedAt: timestampFromSeconds(await now()),
      purpose: supersedes === undefined && name.endsWith("R") ? "retest" : "compliance",
      result,
      jurisdiction: "US-TX",
      approvedBy: [{ name: "A. Reviewer", title: "Laboratory Director" }],
      ...(supersedes
        ? {
            supersedes: {
              recordHash: supersedes.hash,
              coaId: supersedes.record.coaId,
              reasonCode: "minor-correction" as const,
              reason: "Corrected the client's address.",
            },
          }
        : {}),
    },
    lab: {
      name: "Demo Testing Laboratory",
      licenses: [{ jurisdiction: "US-TX", number: "DEMO-0001" }],
    },
    sample: {
      labSampleId: "S-2026-0114",
      name: "Demo Gummies 10 mg",
      matrix: "edible",
      tracking,
      intake: { recordHash: intakeHash },
      receivedAt: intake.receivedAt,
    },
    file: {
      name: `${name}.pdf`,
      mediaType: "application/pdf",
      size: file.length,
      sha256: sha256Hex(file),
    },
    results: {
      panels: [
        { code: "cannabinoids", status: "tested" },
        { code: "pesticides", status: result },
      ],
    },
  };
  const hash = recordHash(record);
  return { record, hash, file, link: buildLink(base, coaId) };
}

async function publish(c: Issued, signer: LocalKeySigner) {
  const { txHash, blockNumber } = await writer(signer).record(1, {
    kind: KIND.Coa,
    purpose: c.record.report.purpose === "retest" ? 3 : 1,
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
say("Recording an intake and a COA, then verifying with coa-verify:");
const a = await issueCoa("DEMO-2026-0114", "pass");
await publish(a, s1);
const first = await step("1. The COA, from its verification link", [a.link], "VALID");
say(
  `        (issuer resolved from ${base}; batch history ${first.json.history?.length ?? 0} records)`,
);
await step(
  "2. The same PDF, checked by file",
  [join(outDir, `${a.record.report.number}.pdf`), "--base-url", base],
  "VALID",
);

const tampered = a.file.slice();
const at = new TextDecoder().decode(a.file).indexOf("0.21");
tampered[at] = "9".charCodeAt(0); // 0.21 -> 9.21
writeFileSync(join(outDir, "tampered.pdf"), tampered);
await step(
  "3. That PDF with one byte changed (0.21 % -> 9.21 %)",
  [join(outDir, "tampered.pdf"), "--base-url", base],
  "NOT_FOUND",
);

const b = await issueCoa("DEMO-2026-0114-C1", "pass", a);
await publish(b, s1);
await step("4. The original, once a corrected COA supersedes it", [a.link], "VALID_SUPERSEDED");
await step("   The corrected COA", [b.link], "VALID");

const c = await issueCoa("DEMO-2026-0114R", "fail");
await publish(c, s1);
c.revocation = {
  type: "revocation",
  v: 1,
  nonce: generateNonce(),
  issuer,
  recordHash: c.hash,
  reasonCode: 1,
  reason: "Issued against the wrong sample.",
  date: timestampFromSeconds(await now()).slice(0, 10),
};
await writer(admin).revoke(1, c.hash, 1, recordHash(c.revocation));
serve(c);
await step("5. A retest COA, revoked by the lab", [c.link], "REVOKED");

const bBefore = await coaVerify([b.link]);
const bRecordedAt = bBefore.json.status?.recordedAt ?? 0;
await writer(admin).invalidateSigner(1, s1.address, bRecordedAt);
await step("6. The corrected COA, after its signing key is invalidated", [b.link], "INVALID");
await step("   The original (the void supersession no longer counts)", [a.link], "VALID", (r) => {
  const entry = r.json.history?.find((h) => h.recordHash === b.hash);
  return entry?.status === "void"
    ? undefined
    : `the corrected COA should still be listed, as void; got ${entry?.status}`;
});

await writer(admin).setSigner(1, s2.address);
await publish(b, s2); // the identical record again: a re-attestation
await step("7. The corrected COA, re-attested by a new signer", [b.link], "VALID", (r) =>
  r.json.status?.recordedAt === bRecordedAt
    ? undefined
    : "the original recording time was not kept",
);
await step("   The original, superseded again", [a.link], "VALID_SUPERSEDED");
await step("   The retest: made by the invalidated key, so now void", [c.link], "INVALID");

// ---------------------------------------------------------------- the independent Python verifier

// The independent verifier is pinned to the same issuer and reads the same chain itself.
function pyverify(title: string, c: Issued, expected: string) {
  const py = spawnSync(
    process.platform === "win32" ? "python" : "python3",
    [
      "-m",
      "pyverify",
      "bundle",
      join(outDir, `${c.record.report.number}.bundle.json`),
      "--file",
      join(outDir, `${c.record.report.number}.pdf`),
      "--rpc",
      RPC,
      "--chain",
      String(chainId),
      "--registry",
      registry,
      "--issuer",
      "1",
    ],
    { cwd: join(root, "tools", "pyverify"), encoding: "utf8" },
  );
  const verdict = (py.stdout?.match(/^(\w+):/m) ?? [])[1];
  const ok = verdict === expected && py.status === VERDICT_CODE[expected];
  if (!ok) failures++;
  say(
    `  ${ok ? "ok  " : "FAIL"}  ${title.padEnd(58)} ${verdict ?? "(no verdict)"}${ok ? "" : `  (expected ${expected})`}`,
  );
  if (!ok) {
    const why = py.error ? String(py.error) : `${py.stdout ?? ""}${py.stderr ?? ""}`;
    const NL = String.fromCharCode(10);
    say(`        | ${why.trim().split(NL).join(`${NL}        | `)}`);
  }
}

say("");
say("The same records, checked by the independent Python verifier:");
pyverify("8. The corrected COA (re-attested)", b, "VALID");
pyverify("   The original (superseded)", a, "VALID_SUPERSEDED");
pyverify("   The retest (made by the invalidated key, so void)", c, "INVALID");

server.close();
cleanup();
say("");
say(
  `Files are in ${outDir}. ${failures === 0 ? "Every verdict was as expected" : `${failures} step(s) failed`}, in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
);
process.exit(failures === 0 ? 0 : 1);
