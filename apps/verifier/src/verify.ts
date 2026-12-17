// Verification in the browser (spec 9.4; plan P5.2). Every check in 6.7 runs here with `core`;
// the lab's server only supplies the bundle, which is checked like everything else. The verdict
// is reported as soon as the core checks finish, then the extended checks fill in beside it.
import { MultiEndpointReader } from "@vcoa/chain";
import {
  batchAuthorityPolicy,
  type ChainAccess,
  type CoaBundle,
  type CoreResult,
  type EvidenceProof,
  EvidenceProofSchema,
  type IssuerMetadata,
  IssuerMetadataSchema,
  type IssuerRef,
  normalizeId26,
  parseJsonBytes,
  type RegistrySnapshot,
  recordHash,
  sameIssuer,
  sha256Hex,
  type TrustConfig,
  type VerificationResult,
  type VerifyDeps,
  type VerifyInput,
  validateDocument,
  verifyCore,
  verifyExtended,
} from "@vcoa/core";
import { createClient, http, type PublicClient } from "viem";
import { getBlock, getBlockNumber, readContract } from "viem/actions";
import type { VerifierConfig } from "./config.ts";

export type Stage = "resolving" | "fetching" | "hashing" | "checking" | "extended" | "done";
export type Failure = "notFound" | "unpublished" | "unreachable";

export interface Progress {
  stage: Stage;
  /** The verdict and core checks, as soon as they are known. */
  core?: VerificationResult;
  /** Everything, extended checks included. */
  full?: VerificationResult;
  /** What the lab's server supplied; shown only alongside a verdict that checked it. */
  bundle?: CoaBundle;
  /** Why the lab's server could not supply a bundle. */
  failure?: Failure;
  /** A file checked on this device: its SHA-256, and its bytes, which stay here. */
  fileHash?: string;
  file?: Uint8Array;
  /** A bale's proof, when the reader came to check one bale (see verifyBale). */
  bale?: BaleInfo;
}

/** A bale proof file: the certificate it belongs to, and the bale's inclusion proof (6.4). */
export interface BaleProofFile {
  type: "bale-proof";
  v: 1;
  coaId: string;
  proof: EvidenceProof;
}

/** What a bale's proof says, and, if the reader gave the bale's own file, whether it matches. */
export interface BaleInfo {
  coaId: string;
  /** The bale's tag, from the leaf's labSampleIds. */
  tag?: string;
  leafHash: string;
  root: string;
  /** The SHA-256 each file of the bale's leaf commits to. */
  committed: string[];
  /** The SHA-256 of the file the reader gave, and whether the leaf commits to it. */
  fileHash?: string;
  fileMatches?: boolean;
}

/** Everything verification touches outside itself, so tests can replace it. */
export interface Env {
  config: VerifierConfig;
  /** The verification base URL: the lab's API, by default this page's own origin. */
  base: string;
  fetchBytes(url: string): Promise<{ status: number; bytes: Uint8Array }>;
  chain(endpoints: Record<number, string[]>, allowSingle: boolean): ChainAccess;
  now(): number;
}

export function browserEnv(config: VerifierConfig): Env {
  return {
    config,
    base: (config.apiBase ?? window.location.origin).replace(/\/+$/, ""),
    fetchBytes: (url) => {
      const early = prefetched.get(url);
      prefetched.delete(url);
      return early ?? request(url);
    },
    chain: (endpoints, allowSingle) => {
      const clients: Record<number, PublicClient[]> = {};
      for (const [id, urls] of Object.entries(endpoints)) {
        clients[Number(id)] = urls.map((url) => slimClient(url));
      }
      return new MultiEndpointReader({ endpoints: clients, allowSingleEndpoint: allowSingle });
    },
    now: () => Math.floor(Date.now() / 1000),
  };
}

/**
 * A chain client with only the three reads the registry reader makes. createPublicClient would
 * bring every public action into the page; this keeps the download small (plan P5.8). Calls made
 * together go as one batch: fewer round trips before the verdict.
 */
function slimClient(url: string): PublicClient {
  const client = createClient({ transport: http(url, { batch: true }) });
  return {
    getBlockNumber: (args?: Parameters<typeof getBlockNumber>[1]) => getBlockNumber(client, args),
    readContract: (args: Parameters<typeof readContract>[1]) => readContract(client, args),
    getBlock: (args?: Parameters<typeof getBlock>[1]) => getBlock(client, args),
  } as unknown as PublicClient;
}

/** How the verifier fetches: no cookies, no referrer, nothing cached between checks (9.4). */
async function request(url: string): Promise<{ status: number; bytes: Uint8Array }> {
  const r = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
}

const prefetched = new Map<string, Promise<{ status: number; bytes: Uint8Array }>>();

/**
 * Start fetching a URL before the page needs it (the QR landing's bundle, as soon as the script
 * runs); the first fetchBytes of that URL takes the answer.
 */
export function prefetch(url: string): void {
  const p = request(url);
  p.catch(() => {});
  prefetched.set(url, p);
}

const errorResult = (error: string): VerificationResult => ({
  verdict: "ERROR",
  core: [],
  extended: [],
  error,
});

class Stop extends Error {}

/** The core result with the extended checks added, as core's verify() combines them. */
async function complete(
  core: CoreResult,
  input: VerifyInput,
  trust: TrustConfig,
  deps: VerifyDeps,
): Promise<VerificationResult> {
  const { context: _context, ...result } = core;
  if (core.context === undefined) return result;
  const ext = await verifyExtended(core, input, trust, deps);
  return { ...result, extended: ext.extended, ...(ext.history ? { history: ext.history } : {}) };
}

/** State mode (14.1): only the jurisdiction's authority makes batch references, for every lab. */
function withState(env: Env, trust: TrustConfig): TrustConfig {
  const s = env.config.state;
  const r = env.config.regulator;
  const brands = env.config.brands ?? [];
  const withBrands = brands.length > 0 ? { ...trust, brands: brands.map((b) => b.issuer) } : trust;
  const withRegulator = r ? { ...withBrands, regulators: [r.issuer] } : withBrands;
  return s
    ? {
        ...withRegulator,
        policy: batchAuthorityPolicy([s.authority]),
        batchAcrossIssuers: true,
      }
    : withRegulator;
}

async function trustFor(env: Env): Promise<TrustConfig> {
  return withState(env, await baseTrust(env));
}

async function baseTrust(env: Env): Promise<TrustConfig> {
  const dev = env.config.allowDevelopmentHosts === true;
  if (env.config.pin) {
    return {
      issuer: env.config.pin,
      resolvedFromDomain: false,
      allowDevelopmentHosts: dev,
      // A lab that moved (8.7): a file is looked for on its linked registries too (6.5).
      ...(env.config.recordsRegistries?.length
        ? { recordsRegistries: [env.config.pin, ...env.config.recordsRegistries] }
        : {}),
    };
  }
  const url = `${env.base}/.well-known/coa-issuer.json`;
  let r: { status: number; bytes: Uint8Array };
  try {
    r = await env.fetchBytes(url);
  } catch {
    throw new Stop(`could not reach ${url}`);
  }
  if (r.status !== 200) throw new Stop(`${url}: HTTP ${r.status}`);
  let doc: unknown;
  try {
    doc = parseJsonBytes(r.bytes);
  } catch {
    throw new Stop(`${url} is not JSON`);
  }
  const v = validateDocument(IssuerMetadataSchema, doc);
  if (!v.ok) throw new Stop(`${url} is not an issuer metadata document`);
  const reg = (v.value as IssuerMetadata).registries.find(
    (x) => x.role === "records" && x.toBlock === undefined,
  );
  if (reg === undefined) throw new Stop(`${url} lists no current records registry`);
  const issuer: IssuerRef = { chainId: reg.chainId, registry: reg.address, issuerId: reg.issuerId };
  // Every records registry it lists, the current one first: core looks for a file on each that
  // is linked to the current one (6.5), as for a lab that moved (8.7).
  const records = (v.value as IssuerMetadata).registries
    .filter((x) => x.role === "records")
    .map((x) => ({ chainId: x.chainId, registry: x.address, issuerId: x.issuerId }));
  return {
    issuer,
    resolvedFromDomain: true,
    allowDevelopmentHosts: dev,
    ...(records.length > 1 ? { recordsRegistries: [issuer, ...records] } : {}),
  };
}

/** One snapshot per registry for a whole verification, so it can be started early and shared. */
function sharedSnapshots(chain: ChainAccess): ChainAccess {
  const cache = new Map<string, Promise<RegistrySnapshot>>();
  return {
    snapshot(chainId, registry) {
      const key = `${chainId}:${registry}`;
      let snap = cache.get(key);
      if (snap === undefined) {
        snap = chain.snapshot(chainId, registry);
        cache.set(key, snap);
        snap.catch(() => cache.delete(key));
      }
      return snap;
    },
  };
}

function depsFor(env: Env, chainId: number): VerifyDeps {
  const rpc = env.config.rpc[String(chainId)] ?? [];
  if (rpc.length === 0) throw new Stop(`this verifier has no RPC endpoints for chain ${chainId}`);
  // Every configured chain: the records chain, and the seal chain for seal proofs (8.5).
  const endpoints = Object.fromEntries(
    Object.entries(env.config.rpc)
      .filter(([, urls]) => urls.length > 0)
      .map(([id, urls]) => [Number(id), urls]),
  );
  const chain = sharedSnapshots(env.chain(endpoints, env.config.allowSingleRpc === true));
  return {
    chain,
    now: env.now,
    authorityMetadata: (authority) => authorityMetadata(env, chain, authority),
    lotParties: (authority, batchRef) => lotParties(env, authority, batchRef),
    licensedLabs: (regulator) => licensedLabs(env, regulator),
    transparency: (_issuer, period, hash) => transparency(env, period, hash),
    brandAck: (brand, hash) => brandAck(env, brand, hash),
    fetchDocument: async (url) => {
      const r = await env.fetchBytes(url);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r.bytes;
    },
  };
}

/**
 * The state authority's issuer metadata (14.1), used only if it hashes to the authority's
 * on-chain metadataHash: the chain, not the host that serves it, vouches for its VRF key.
 */
async function authorityMetadata(
  env: Env,
  chain: ChainAccess,
  authority: IssuerRef,
): Promise<IssuerMetadata | undefined> {
  const s = env.config.state;
  if (s === undefined || !sameIssuer(authority, s.authority)) return undefined;
  try {
    const info = await (await chain.snapshot(authority.chainId, authority.registry)).getIssuer(
      authority.issuerId,
    );
    if (info === undefined) return undefined;
    const url = s.metadataUrl ?? info.metadataURI;
    if (!url) return undefined;
    const r = await env.fetchBytes(url.startsWith("/") ? `${env.base}${url}` : url);
    if (r.status !== 200) return undefined;
    const v = validateDocument(IssuerMetadataSchema, parseJsonBytes(r.bytes));
    if (!v.ok) return undefined;
    return recordHash(v.value) === info.metadataHash ? (v.value as IssuerMetadata) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The state authority's list of a lot's parties (14.1), from this host: /public/v1/lots/<ref>/parties.
 * Core uses it only if the authority has recorded it on-chain and not revoked it, so this host
 * cannot add a party. Nothing when no state is configured, or the host has no list.
 */
async function lotParties(env: Env, authority: IssuerRef, batchRef: string): Promise<unknown> {
  const s = env.config.state;
  if (s === undefined || !sameIssuer(authority, s.authority)) return undefined;
  try {
    const r = await env.fetchBytes(`${env.base}/public/v1/lots/${batchRef}/parties`);
    return r.status === 200 ? parseJsonBytes(r.bytes) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The regulator's list of licensed labs (14.1), from the regulator's own host. Core uses it only if
 * the regulator has recorded it on-chain and not revoked it, so that host cannot add a lab. Nothing
 * when no regulator is configured, or the host has no list; a host that cannot be reached is a
 * list not fetched (core skips the check).
 */
async function licensedLabs(env: Env, regulator: IssuerRef): Promise<unknown> {
  const r = env.config.regulator;
  if (r === undefined || !sameIssuer(regulator, r.issuer)) return undefined;
  const res = await env.fetchBytes(`${r.baseUrl.replace(/\/+$/, "")}/public/v1/licensed-labs`);
  return res.status === 200 ? parseJsonBytes(res.bytes) : undefined;
}

/**
 * The lab's transparency report for the COA's month (14.3) and this COA's proof that it was counted,
 * from this host: /public/v1/transparency/<period> and .../proof/<recordHash>. Core uses the report
 * only if the lab recorded it on-chain and not revoked it, so this host cannot make one up. Nothing
 * when the host publishes none; a host that cannot be reached is a report not fetched (core skips).
 */
async function transparency(
  env: Env,
  period: string,
  recordHash: string,
): Promise<{ report?: unknown; proof?: unknown } | undefined> {
  const base = `${env.base}/public/v1/transparency/${period}`;
  const report = await env.fetchBytes(base);
  if (report.status !== 200) return undefined;
  const proof = await env.fetchBytes(`${base}/proof/${recordHash}`);
  return {
    report: parseJsonBytes(report.bytes),
    ...(proof.status === 200 ? { proof: parseJsonBytes(proof.bytes) } : {}),
  };
}

/**
 * What a brand serves of a COA (14.2), from the brand's own host. Core uses it only if the brand
 * recorded it on-chain and has not revoked it, so that host cannot make one up. Nothing when the
 * brand is not configured or has none; a brand that cannot be reached is an acknowledgment not
 * fetched (core skips).
 */
async function brandAck(env: Env, brand: IssuerRef, recordHash: string): Promise<unknown> {
  const b = env.config.brands?.find((x) => sameIssuer(x.issuer, brand));
  if (b === undefined) return undefined;
  const r = await env.fetchBytes(
    `${b.baseUrl.replace(/\/+$/, "")}/public/v1/acknowledgments/${recordHash}`,
  );
  return r.status === 200 ? parseJsonBytes(r.bytes) : undefined;
}

function asBundle(bytes: Uint8Array): CoaBundle | undefined {
  try {
    return parseJsonBytes(bytes) as CoaBundle;
  } catch {
    return undefined;
  }
}

/** A verification link: /v/{coaId} on the lab's verification host. */
export async function verifyLink(
  id: string,
  env: Env,
  on: (p: Progress) => void,
  evidenceProofs?: EvidenceProof[],
): Promise<void> {
  try {
    on({ stage: "resolving" });
    const trust = await trustFor(env);
    on({ stage: "fetching" });
    // Pin the chain's block while the bundle is on its way: neither needs the other.
    const deps = depsFor(env, trust.issuer.chainId);
    deps.chain.snapshot(trust.issuer.chainId, trust.issuer.registry).catch(() => {});
    const url = `${env.base}/public/v1/coas/${id}`;
    let r: { status: number; bytes: Uint8Array };
    try {
      r = await env.fetchBytes(url);
    } catch {
      on({ stage: "done", failure: "unreachable", core: errorResult(`could not reach ${url}`) });
      return;
    }
    if (r.status === 404 || r.status === 410) {
      const failure = r.status === 404 ? "notFound" : "unpublished";
      on({ stage: "done", failure, core: errorResult(`${url}: HTTP ${r.status}`) });
      return;
    }
    if (r.status !== 200) {
      on({ stage: "done", failure: "unreachable", core: errorResult(`${url}: HTTP ${r.status}`) });
      return;
    }
    const bundle = asBundle(r.bytes);
    const input: VerifyInput = {
      mode: "link",
      id,
      baseUrl: env.base,
      bundle,
      ...(evidenceProofs ? { evidenceProofs } : {}),
    };
    on({ stage: "checking", ...(bundle ? { bundle } : {}) });
    const core = await verifyCore(input, trust, deps);
    const { context: _c, ...shown } = core;
    on({ stage: "extended", core: shown, ...(bundle ? { bundle } : {}) });
    const full = await complete(core, input, trust, deps);
    on({ stage: "done", core: shown, full, ...(bundle ? { bundle } : {}) });
  } catch (e) {
    on({ stage: "done", core: errorResult(e instanceof Stop ? e.message : String(e)) });
  }
}

/**
 * A proof bundle the reader saved from a verification page, with the COA's file if they have it
 * (6.7 inputs; plan P7.5). Everything is checked against the chain, and nothing is fetched from
 * the lab's server, so it works with that server off, batch history included.
 */
export async function verifyBundle(
  bundleBytes: Uint8Array,
  file: Uint8Array | undefined,
  env: Env,
  report: (p: Progress) => void,
): Promise<void> {
  const on = (p: Progress) => report(file ? { ...p, file } : p);
  try {
    on({ stage: "resolving" });
    const trust = await trustFor(env);
    const deps = depsFor(env, trust.issuer.chainId);
    const bundle = asBundle(bundleBytes);
    const input: VerifyInput = { mode: "bundle", bundle, ...(file ? { file } : {}) };
    on({ stage: "checking", ...(bundle ? { bundle } : {}) });
    const core = await verifyCore(input, trust, deps);
    const { context: _c, ...shown } = core;
    on({ stage: "extended", core: shown, ...(bundle ? { bundle } : {}) });
    const full = await complete(core, input, trust, deps);
    on({ stage: "done", core: shown, full, ...(bundle ? { bundle } : {}) });
  } catch (e) {
    on({ stage: "done", core: errorResult(e instanceof Stop ? e.message : String(e)) });
  }
}

/**
 * A file the reader holds: hashed here, never uploaded (9.4). Looked up on the chain by its hash,
 * which works with the lab's API switched off; if the API answers, its bundle adds the details.
 */
export async function verifyFile(
  file: Uint8Array,
  env: Env,
  report: (p: Progress) => void,
): Promise<void> {
  // The bytes ride along in memory, for the viewer; they are never sent anywhere.
  const on = (p: Progress) => report({ ...p, file });
  try {
    on({ stage: "hashing" });
    const fileHash = sha256Hex(file);
    on({ stage: "resolving", fileHash });
    const trust = await trustFor(env);
    const deps = depsFor(env, trust.issuer.chainId);
    on({ stage: "checking", fileHash });
    const byFile = await verifyCore({ mode: "file", file }, trust, deps);
    const { context: _c, ...shown } = byFile;
    if (
      byFile.recordHash === undefined ||
      byFile.verdict === "ERROR" ||
      byFile.verdict === "NOT_FOUND"
    ) {
      on({
        stage: "done",
        fileHash,
        core: shown,
        full: await complete(byFile, { mode: "file", file }, trust, deps),
      });
      return;
    }
    on({ stage: "extended", fileHash, core: shown });
    // The bundle is looked up by the record hash the chain gave, so only the hash leaves this device.
    let bundle: CoaBundle | undefined;
    try {
      const r = await env.fetchBytes(`${env.base}/public/v1/coas/by-record/${byFile.recordHash}`);
      if (r.status === 200) bundle = asBundle(r.bytes);
    } catch {
      bundle = undefined;
    }
    if (bundle === undefined) {
      on({
        stage: "done",
        fileHash,
        core: shown,
        full: await complete(byFile, { mode: "file", file }, trust, deps),
        failure: "unreachable",
      });
      return;
    }
    const input: VerifyInput = { mode: "bundle", bundle, file };
    const core = await verifyCore(input, trust, deps);
    const { context: _c2, ...coreShown } = core;
    on({ stage: "extended", fileHash, core: coreShown, bundle });
    const full = await complete(core, input, trust, deps);
    on({ stage: "done", fileHash, core: coreShown, full, bundle });
  } catch (e) {
    on({ stage: "done", core: errorResult(e instanceof Stop ? e.message : String(e)) });
  }
}

/**
 * The COA's file from the lab's server, only if it is exactly the file on record (6.2.1
 * file.sha256): what the viewer shows is what the chain vouches for.
 */
export async function recordedFile(
  env: Env,
  bundle: CoaBundle,
): Promise<{ bytes: Uint8Array } | { problem: "noFile" | "mismatch" }> {
  try {
    const r = await env.fetchBytes(`${env.base}/public/v1/coas/${bundle.record.coaId}/file`);
    if (r.status !== 200) return { problem: "noFile" };
    if (sha256Hex(r.bytes) !== bundle.record.file.sha256) return { problem: "mismatch" };
    return { bytes: r.bytes };
  } catch {
    return { problem: "noFile" };
  }
}

/** Why a bale proof file cannot be used. */
export type BaleProblem = "unreadable";

/** The parts of a bale proof file this page can use, or why not. */
export function readBaleProof(bytes: Uint8Array): BaleProofFile | BaleProblem {
  let doc: unknown;
  try {
    doc = parseJsonBytes(bytes);
  } catch {
    return "unreadable";
  }
  const d = doc as { type?: unknown; v?: unknown; coaId?: unknown; proof?: unknown } | null;
  if (d?.type !== "bale-proof" || d.v !== 1 || typeof d.coaId !== "string") return "unreadable";
  const coaId = normalizeId26(d.coaId);
  const proof = validateDocument(EvidenceProofSchema, d.proof);
  if (coaId === undefined || !proof.ok) return "unreadable";
  return { type: "bale-proof", v: 1, coaId, proof: proof.value as EvidenceProof };
}

/**
 * One bale (spec 6.4, evidence proofs): the certificate it belongs to is checked as any
 * certificate is, with the bale's proof added, so the same page says whether the certificate is
 * genuine, whether the bale is one it lists, and whether the proof leads to a root recorded on
 * the chain. If the reader gives the bale's own file it is hashed here, never uploaded, and
 * compared with what the bale's leaf commits to.
 */
export async function verifyBale(
  proofFile: BaleProofFile,
  baleFile: Uint8Array | undefined,
  env: Env,
  report: (p: Progress) => void,
): Promise<void> {
  const { leaf, leafHash, root } = proofFile.proof;
  const committed = leaf.manifest.map((m) => m.sha256);
  const fileHash = baleFile ? sha256Hex(baleFile) : undefined;
  const tag = leaf.labSampleIds?.[0];
  const bale: BaleInfo = {
    coaId: proofFile.coaId,
    ...(tag === undefined ? {} : { tag }),
    leafHash,
    root,
    committed,
    ...(fileHash === undefined ? {} : { fileHash, fileMatches: committed.includes(fileHash) }),
  };
  await verifyLink(proofFile.coaId, env, (p) => report({ ...p, bale }), [proofFile.proof]);
}

/** A bale's proof as this host serves it, or why not. */
export type BaleFetch = BaleProofFile | "missing" | "waiting" | "unreachable" | "unreadable";

/**
 * The proof of one bale from the lab's host, as a bale tag's QR leads to it. The answer must be
 * for the COA and the bale asked for: a host cannot hand over another bale's proof as this one's.
 */
export async function fetchBaleProof(env: Env, coaId: string, leaf: string): Promise<BaleFetch> {
  let r: { status: number; bytes: Uint8Array };
  try {
    r = await env.fetchBytes(`${env.base}/public/v1/coas/${coaId}/evidence/${leaf}`);
  } catch {
    return "unreachable";
  }
  if (r.status === 404) return "missing";
  if (r.status === 409) return "waiting";
  if (r.status !== 200) return "unreachable";
  const p = readBaleProof(r.bytes);
  if (p === "unreadable" || p.coaId !== coaId || p.proof.leafHash !== leaf) return "unreadable";
  return p;
}

export type BaleVerdict = "OK" | "OK_SUPERSEDED" | "NOT_LISTED" | "FILE_MISMATCH" | "CERTIFICATE";

/**
 * What a bale check comes to, once every check is in: the certificate must be genuine (current or
 * replaced), it must list this bale with a proof to a root on the chain, and a file the reader
 * gave must be one the bale's record commits to. Undefined until then.
 */
export function baleVerdict(p: Progress): BaleVerdict | undefined {
  const full = p.full;
  if (full === undefined || p.bale === undefined) return undefined;
  if (full.verdict !== "VALID" && full.verdict !== "VALID_SUPERSEDED") return "CERTIFICATE";
  const inclusion = full.extended.find((c) => c.id === "evidence.inclusion");
  if (inclusion?.outcome !== "pass" && inclusion?.outcome !== "warn") return "NOT_LISTED";
  if (p.bale.fileMatches === false) return "FILE_MISMATCH";
  return full.verdict === "VALID_SUPERSEDED" ? "OK_SUPERSEDED" : "OK";
}

// ---------------------------------------------------------------------------
// One bale across the parties (spec 6.4): a journey file names, for each party that handled the
// bale, its host, its certificate, and the bale's tag. Each step is checked on that party's own
// host, against the issuer its domain names: the certificate as any is, then the bale's proof in
// it. A certificate that is genuine and does not list the bale is a gap, said by the chain's own
// record. The file chooses the parties, so the page says who each one is and the reader judges
// whether they are the parties that should be there.

/** A journey file: one step per party. */
export interface JourneyFile {
  type: "bale-journey";
  v: 1;
  steps: JourneyStep[];
}

/**
 * One party's certificate, on the party's own verification host, and the bale in it: by its tag (the
 * label the certificate gives its evidence), or by its leaf's fingerprint, or both.
 */
export interface JourneyStep {
  base: string;
  coaId: string;
  tag?: string;
  leaf?: string;
}

/** What one step came to. */
export type JourneyState =
  | "covered"
  | "coveredReplaced"
  | "notListed"
  | "notCovered"
  | "certificate"
  | "waiting"
  | "unreachable"
  | "unreadable";

export interface JourneyRow {
  step: JourneyStep;
  state: JourneyState;
  /** Who the party is, once its certificate was read: its name and domain, and the bale's tag. */
  party?: string;
  domain?: string;
  tag?: string;
}

const HTTPS_BASE = /^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~%-]+)*$/;
const DEV_BASE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/;

/** A journey file, or why not: https hosts (http only for localhost), ids, and a tag or a leaf. */
export function readJourney(bytes: Uint8Array): JourneyFile | "unreadable" {
  let doc: unknown;
  try {
    doc = parseJsonBytes(bytes);
  } catch {
    return "unreadable";
  }
  const d = doc as { type?: unknown; v?: unknown; steps?: unknown } | null;
  if (d?.type !== "bale-journey" || d.v !== 1 || !Array.isArray(d.steps)) return "unreadable";
  if (d.steps.length === 0 || d.steps.length > 20) return "unreadable";
  const steps: JourneyStep[] = [];
  for (const s of d.steps as {
    base?: unknown;
    coaId?: unknown;
    tag?: unknown;
    leaf?: unknown;
  }[]) {
    if (typeof s?.base !== "string" || typeof s.coaId !== "string") return "unreadable";
    const base = s.base.replace(/\/+$/, "");
    const coaId = normalizeId26(s.coaId);
    if (!(HTTPS_BASE.test(base) || DEV_BASE.test(base)) || coaId === undefined) return "unreadable";
    const tag = s.tag;
    const leaf = typeof s.leaf === "string" ? s.leaf.toLowerCase() : undefined;
    if (tag !== undefined && (typeof tag !== "string" || tag.length === 0 || tag.length > 200))
      return "unreadable";
    if (s.leaf !== undefined && (leaf === undefined || !/^[0-9a-f]{64}$/.test(leaf)))
      return "unreadable";
    if (tag === undefined && leaf === undefined) return "unreadable";
    steps.push({
      base,
      coaId,
      ...(tag === undefined ? {} : { tag }),
      ...(leaf === undefined ? {} : { leaf }),
    });
  }
  return { type: "bale-journey", v: 1, steps };
}

/**
 * A step's environment: its own host. A host other than this page's has no pinned issuer and no
 * state: the issuer is the one its domain names, as for any link (6.5).
 */
function stepEnv(env: Env, base: string): Env {
  if (base === env.base) return env;
  const { pin: _pin, recordsRegistries: _regs, state: _state, ...config } = env.config;
  return { ...env, base, config };
}

/** What a bale check comes to, as one step of a journey. */
function stateOf(v: BaleVerdict | undefined): JourneyState {
  if (v === "OK") return "covered";
  if (v === "OK_SUPERSEDED") return "coveredReplaced";
  if (v === "NOT_LISTED" || v === "FILE_MISMATCH") return "notCovered";
  return "certificate";
}

/**
 * Check each step in turn, reporting after each with the rows so far. The party's certificate is
 * checked first. If it is genuine and its record does not list the bale, that is a gap to ask
 * about, not proof the bale was never there; if it lists the bale, the bale's proof is fetched from
 * the party's host and checked as one bale is.
 */
export async function verifyJourney(
  file: JourneyFile,
  env: Env,
  report: (rows: JourneyRow[]) => void,
): Promise<void> {
  const rows: JourneyRow[] = [];
  const done = (row: JourneyRow) => {
    rows.push(row);
    report([...rows]);
  };
  for (const step of file.steps) {
    const e = stepEnv(env, step.base);
    let cert: Progress = { stage: "resolving" };
    await verifyLink(step.coaId, e, (p) => {
      cert = p;
    });
    const md = cert.bundle?.issuerMetadata;
    const who = {
      ...((md?.name ?? cert.bundle?.record.lab.name) === undefined
        ? {}
        : { party: (md?.name ?? cert.bundle?.record.lab.name) as string }),
      ...(md?.domain === undefined ? {} : { domain: md.domain }),
    };
    const verdict = cert.full?.verdict;
    if (cert.bundle === undefined || (verdict !== "VALID" && verdict !== "VALID_SUPERSEDED")) {
      done({
        step,
        state: cert.failure === "unreachable" ? "unreachable" : "certificate",
        ...who,
      });
      continue;
    }
    // The bale's leaf in this certificate: the one the step names, or the one labelled with its tag.
    const listed = (cert.bundle.record as { evidence?: { leaf: string; label?: string }[] })
      .evidence;
    const leaf = step.leaf ?? listed?.find((x) => x.label === step.tag)?.leaf;
    if (leaf === undefined || !(listed ?? []).some((x) => x.leaf === leaf)) {
      done({
        step,
        state: "notListed",
        ...who,
        ...(step.tag === undefined ? {} : { tag: step.tag }),
      });
      continue;
    }
    const got = await fetchBaleProof(e, step.coaId, leaf);
    if (typeof got === "string") {
      done({ step, state: got === "missing" ? "notListed" : got, ...who });
      continue;
    }
    let last: Progress = { stage: "resolving" };
    await verifyBale(got, undefined, e, (p) => {
      last = p;
    });
    const tag = last.bale?.tag;
    // The bale the proof is for must be the one asked for.
    const state =
      step.tag !== undefined && tag !== step.tag ? "unreadable" : stateOf(baleVerdict(last));
    done({ step, state, ...who, ...(tag === undefined ? {} : { tag }) });
  }
}
