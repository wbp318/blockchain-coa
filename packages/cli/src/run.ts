// coa-verify (spec 9.5): the same core checks from a terminal.

import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { MultiEndpointReader } from "@vcoa/chain";
import {
  type AuditPackageReport,
  auditTransparency,
  batchAuthorityPolicy,
  believeLicensedLabs,
  type ChainAccess,
  type ChainCoa,
  checkIssuerBinding,
  decodeRegistryLog,
  EFFECTIVE,
  EVENT_TOPICS,
  type IssuerMetadata,
  IssuerMetadataSchema,
  type IssuerRef,
  KIND,
  type NetworkReport,
  networkReport,
  normalizeId26,
  PROTOCOL_VERSION,
  type PublishedSeal,
  parseJsonBytes,
  parseLink,
  periodBounds,
  recordHash,
  replayedRegistriesAccess,
  replaySeals,
  type SealDocument,
  SealDocumentSchema,
  sameIssuer,
  sealRoot,
  statementIsActive,
  TransparencyLeafSchema,
  TransparencyReportSchema,
  type TrustConfig,
  transparencyReportHash,
  type Verdict,
  type VerificationResult,
  type VerifyDeps,
  type VerifyInput,
  validateDocument,
  verify,
  verifyAuditPackage,
  verifySealLeafList,
  walkSealChain,
} from "@vcoa/core";
import { unzipSync } from "fflate";
import { createPublicClient, http, type PublicClient } from "viem";
import { type ConsoleHandler, createConsoleHandler, hashPassword } from "./console.ts";
import { formatAudit, formatIssuer, formatReplay, formatResult } from "./format.ts";
import { assembleJourney, JourneyError } from "./journey.ts";
import { joinPath, hashFile as nodeHashFile, listFiles as nodeListFiles } from "./node-io.ts";
import { type LeafFiles, rehash } from "./rehash.ts";
import { formatReport, type ReportContext, reportHtml } from "./report.ts";

export const EXIT: Readonly<Record<Verdict, number>> = {
  VALID: 0,
  VALID_SUPERSEDED: 10,
  REVOKED: 11,
  PENDING: 12,
  INVALID: 20,
  NOT_FOUND: 21,
  ERROR: 30,
};
export const USAGE_EXIT = 2;

export interface FetchResponse {
  status: number;
  bytes: Uint8Array;
}

/** Everything the CLI touches outside itself, injectable for tests. */
export interface CliIO {
  out(text: string): void;
  err(text: string): void;
  fetch(url: string): Promise<FetchResponse>;
  readFile(path: string): Promise<Uint8Array>;
  /** Chain access for the given endpoints. Default: a MultiEndpointReader over HTTP. */
  chain?(endpoints: Record<number, string[]>, allowSingle: boolean): ChainAccess;
  /** Every file under a folder, by its path relative to it with `/`. Default: the file system. */
  listFiles?(dir: string): Promise<string[]>;
  /** A file's size and SHA-256, or undefined if it is not there. Default: the file system. */
  hashFile?(path: string): Promise<{ size: number; sha256: string } | undefined>;
  now?(): number;
  /** Environment variables; default none. The console reads its password hash from here. */
  env?: Record<string, string | undefined>;
  /** Listen for the console; default: Node's HTTP server. */
  serve?(handler: ConsoleHandler, host: string, port: number): Promise<void>;
}

export function versionText(): string {
  return `coa-verify 0.0.0 (protocol v${PROTOCOL_VERSION})`;
}

const USAGE = `Usage:
  coa-verify <file | link | coaId | bundle.json> [options]
  coa-verify issuer <domain | base URL> [options]
  coa-verify journey <link>... (--tag <label> | --leaf <hex>)   a bale's journey file, to stdout
  coa-verify seal <domain | base URL> --rpc <url> --seal-rpc <url> [--from <block>] [--to <block>]
  coa-verify audit <package.zip | folder> [--files <raw data folder>] [options]
  coa-verify replay <domain | base URL | seals folder> [bundle.json ...] --seal-rpc <url> [options]
  coa-verify transparency <domain | base URL> <YYYY-MM> --rpc <url> [options]
  coa-verify console --regulator <chain>:<registry>:<issuer>@<base URL> --rpc <url> [--listen <host>:<port>] [--refresh <seconds>] [--behind-tls]
  coa-verify console --make-hash
  coa-verify report --regulator <chain>:<registry>:<issuer>@<base URL> --rpc <url> [--since <date>] [--until <date>] [--names <file>] [--html | --json]

Options:
  --rpc <url>          records-chain RPC endpoint; give two or more, run by different parties.
                       <chain id>=<url> is an endpoint for another chain: a lab that moved
                       to another chain has records on both (spec 8.7)
  --chain <id>         pin the issuer: chain id,
  --registry <addr>    registry address,
  --issuer <id>        and issuer id. Without these the issuer is resolved from the domain.
  --base-url <url>     the lab's verification address, for a bare coaId or a file
  --file <path>        the COA file, to check against a bundle
  --seal-rpc <url>     seal-chain RPC endpoint (repeatable); --seal-chain <id> (default 1)
  --from, --to <block> seal: check only the seals that cover these records-chain blocks
  --files <folder>     audit: re-hash the lab's raw data in this folder against the evidence
  --lot-authority <chain>:<registry>:<issuer>@<base URL>
                       a batch authority to trust for a lot (repeatable): the lot reference is
                       checked against its key, and the lot's history is read across every issuer
                       that recorded under it (spec 14.1). Its metadata is fetched from the base
                       URL and must be the document on record on-chain; so is its list of the
                       lot's parties, if it publishes one, and issuers not on it are named.
  --regulator <chain>:<registry>:<issuer>@<base URL>
                       a regulator whose list of licensed labs to read (repeatable): its list is
                       fetched from the base URL, believed only if the regulator recorded it
                       on-chain and has not revoked it, and says whether the record's issuer is
                       on it (spec 14.1). A warning, never the verdict.
  --since, --until <YYYY-MM-DD>
                       report: count only records recorded from, and before, these UTC dates
  --names <file>       report: JSON, issuer id to the lab's name, as the regulator calls it
  --listen <host>:<port>
                       console: where to listen (default 127.0.0.1:8790). Anything but a loopback
                       address needs --behind-tls, since the password is in every request.
  --refresh <seconds>  console: how old the report may be before it is read again (default 600)
  --behind-tls         console: a TLS proxy is in front, which sets x-forwarded-proto: https
  --make-hash          console: print the hash of the password in COA_CONSOLE_PASSWORD
  --html               report: print the report as a page (one file, no script)
  --brand <chain>:<registry>:<issuer>@<base URL>
                       a brand whose acknowledgments of a COA to read (repeatable): fetched from
                       the base URL, believed only if the brand recorded it on-chain and has not
                       revoked it, and shown as the lot and product the brand says the COA is for
                       (spec 14.2). Never the verdict.
  --sealer <chain>:<registry>:<issuer>
                       replay: a sealer to trust (repeatable); by default those the lab's
                       metadata names. A replay never reads the records chain: no --rpc.
  --json               print the full result as JSON
  --single-rpc         development only: accept one RPC endpoint
  --dev                development only: accept http://localhost verification hosts
  --version, --help

Exit codes: 0 VALID, 10 VALID_SUPERSEDED, 11 REVOKED, 12 PENDING, 20 INVALID, 21 NOT_FOUND,
30 ERROR, 2 usage.`;

class UsageError extends Error {}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      rpc: { type: "string", multiple: true },
      "seal-rpc": { type: "string", multiple: true },
      "seal-chain": { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      chain: { type: "string" },
      registry: { type: "string" },
      issuer: { type: "string" },
      "base-url": { type: "string" },
      file: { type: "string" },
      files: { type: "string" },
      sealer: { type: "string", multiple: true },
      "lot-authority": { type: "string", multiple: true },
      tag: { type: "string" },
      leaf: { type: "string" },
      regulator: { type: "string", multiple: true },
      brand: { type: "string", multiple: true },
      since: { type: "string" },
      until: { type: "string" },
      names: { type: "string" },
      html: { type: "boolean" },
      listen: { type: "string" },
      refresh: { type: "string" },
      "behind-tls": { type: "boolean" },
      "make-hash": { type: "boolean" },
      json: { type: "boolean" },
      "single-rpc": { type: "boolean" },
      dev: { type: "boolean" },
      help: { type: "boolean" },
      version: { type: "boolean" },
    },
  });
}

type Options = ReturnType<typeof parse>["values"];

export async function runCli(argv: string[], io: CliIO): Promise<number> {
  let values: Options;
  let positionals: string[];
  try {
    ({ values, positionals } = parse(argv));
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${USAGE}`);
    return USAGE_EXIT;
  }
  if (values.version) {
    io.out(versionText());
    return 0;
  }
  if (values.help || positionals.length === 0) {
    io.out(USAGE);
    return values.help ? 0 : USAGE_EXIT;
  }
  try {
    const [first, ...rest] = positionals;
    if (first === "issuer") return await issuerCommand(rest, values, io);
    if (first === "seal") return await sealCommand(rest, values, io);
    if (first === "audit") return await auditCommand(rest, values, io);
    if (first === "replay") return await replayCommand(rest, values, io);
    if (first === "report") return await reportCommand(values, io);
    if (first === "console") return await consoleCommand(values, io);
    if (first === "journey") return journeyCommand(rest, values, io);
    if (first === "transparency") return await transparencyCommand(rest, values, io);
    return await verifyCommand(first as string, values, io);
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${e.message}\n\n${USAGE}`);
      return USAGE_EXIT;
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------

function pinnedIssuer(v: Options): IssuerRef | undefined {
  const given = [v.chain, v.registry, v.issuer].filter((x) => x !== undefined).length;
  if (given === 0) return undefined;
  if (given !== 3) throw new UsageError("--chain, --registry, and --issuer go together");
  const chainId = Number(v.chain);
  const issuerId = Number(v.issuer);
  const registry = (v.registry as string).toLowerCase();
  if (!Number.isSafeInteger(chainId) || chainId < 1)
    throw new UsageError("--chain must be a chain id");
  if (!Number.isSafeInteger(issuerId) || issuerId < 1)
    throw new UsageError("--issuer must be an issuer id");
  if (!/^0x[0-9a-f]{40}$/.test(registry)) throw new UsageError("--registry must be an address");
  return { chainId, registry, issuerId };
}

/**
 * The --rpc endpoints by chain: a plain URL is for the records chain, `<chain id>=<url>` for that
 * chain, such as the other chain of a lab that moved (spec 8.7).
 */
function rpcEndpoints(v: Options, recordsChainId: number): Record<number, string[]> {
  const out: Record<number, string[]> = {};
  for (const arg of v.rpc ?? []) {
    const m = /^(\d+)=(.+)$/.exec(arg);
    const chainId = m ? Number(m[1]) : recordsChainId;
    out[chainId] = [...(out[chainId] ?? []), m ? (m[2] as string) : arg];
  }
  return out;
}

function makeChain(v: Options, io: CliIO, recordsChainId: number): ChainAccess {
  const endpoints = rpcEndpoints(v, recordsChainId);
  if ((endpoints[recordsChainId] ?? []).length === 0)
    throw new UsageError("give the records chain's RPC endpoints with --rpc");
  const sealRpcs = v["seal-rpc"] ?? [];
  if (sealRpcs.length > 0) endpoints[Number(v["seal-chain"] ?? 1)] = sealRpcs;
  const single = v["single-rpc"] === true;
  if (io.chain) return io.chain(endpoints, single);
  const clients: Record<number, PublicClient[]> = {};
  for (const [id, urls] of Object.entries(endpoints)) {
    clients[Number(id)] = urls.map(
      (url) => createPublicClient({ transport: http(url) }) as PublicClient,
    );
  }
  return new MultiEndpointReader({ endpoints: clients, allowSingleEndpoint: single });
}

/** A lot authority named on the command line: `<chain id>:<registry>:<issuer id>@<base URL>`. */
interface LotAuthority {
  ref: IssuerRef;
  baseUrl: string;
}

function lotAuthorityArg(s: string, dev: boolean, flag = "--lot-authority"): LotAuthority {
  const m = /^([0-9]+):(0x[0-9a-fA-F]{40}):([0-9]+)@(https?:\/\/.+)$/.exec(s);
  if (m === null)
    throw new UsageError(`${flag} is <chain id>:<registry>:<issuer id>@<base URL>, not ${s}`);
  const baseUrl = (m[4] as string).replace(/\/+$/, "");
  if (!baseUrl.startsWith("https://") && !dev)
    throw new UsageError(
      `a ${flag === "--regulator" ? "regulator" : flag === "--brand" ? "brand" : "lot authority"}'s base URL must be https (--dev allows http)`,
    );
  return {
    ref: {
      chainId: Number(m[1]),
      registry: (m[2] as string).toLowerCase(),
      issuerId: Number(m[3]),
    },
    baseUrl,
  };
}

/**
 * State mode (spec 14.1) from --lot-authority: accept exactly these batch authorities, and read a
 * lot's history across every issuer that recorded under its reference. Without the flag a lot is
 * read as the record's own issuer's, as before.
 */
function lotTrust(v: Options): { lots: LotAuthority[]; trust: Partial<TrustConfig> } {
  const lots = (v["lot-authority"] ?? []).map((s) => lotAuthorityArg(s, v.dev === true));
  if (lots.length === 0) return { lots, trust: {} };
  return {
    lots,
    trust: {
      policy: batchAuthorityPolicy(lots.map((l) => l.ref)),
      batchAcrossIssuers: true,
    },
  };
}

/**
 * The list of a lot's parties the authority serves, at <base URL>/public/v1/lots/<batchRef>/parties
 * (spec 14.1); core believes it only if the authority has recorded it.
 */
function lotParties(lots: LotAuthority[], io: CliIO): NonNullable<VerifyDeps["lotParties"]> {
  return async (authority, batchRef) => {
    const lot = lots.find((l) => sameIssuer(l.ref, authority));
    if (lot === undefined) return undefined;
    const r = await io.fetch(`${lot.baseUrl}/public/v1/lots/${batchRef}/parties`);
    return r.status === 200 ? safeJson(r.bytes) : undefined;
  };
}

/**
 * The regulators named with --regulator (spec 14.1): the verifier reads each one's list of licensed
 * labs, and says whether the record's issuer is on it.
 */
function regulatorsOf(v: Options): LotAuthority[] {
  return (v.regulator ?? []).map((s) => lotAuthorityArg(s, v.dev === true, "--regulator"));
}

/** The brands named with --brand (spec 14.2): the verifier reads what each says of the COA. */
function brandsOf(v: Options): LotAuthority[] {
  return (v.brand ?? []).map((s) => lotAuthorityArg(s, v.dev === true, "--brand"));
}

/** What a brand serves of a COA, at <base URL>/public/v1/acknowledgments/<recordHash>. */
function brandAck(brands: LotAuthority[], io: CliIO): NonNullable<VerifyDeps["brandAck"]> {
  return async (brand, recordHash) => {
    const b = brands.find((x) => sameIssuer(x.ref, brand));
    if (b === undefined) return undefined;
    const r = await io.fetch(`${b.baseUrl}/public/v1/acknowledgments/${recordHash}`);
    return r.status === 200 ? safeJson(r.bytes) : undefined;
  };
}

/** The list of licensed labs a regulator serves, at <base URL>/public/v1/licensed-labs. */
function licensedLabs(regs: LotAuthority[], io: CliIO): NonNullable<VerifyDeps["licensedLabs"]> {
  return async (regulator) => {
    const reg = regs.find((l) => sameIssuer(l.ref, regulator));
    if (reg === undefined) return undefined;
    const r = await io.fetch(`${reg.baseUrl}/public/v1/licensed-labs`);
    return r.status === 200 ? safeJson(r.bytes) : undefined;
  };
}

/**
 * A lot authority's metadata: fetched from its own host, and used only if it is the document on
 * record on-chain for that authority (its metadataHash), so a host cannot substitute its own key.
 */
function authorityMetadata(
  lots: LotAuthority[],
  chain: ChainAccess,
  io: CliIO,
): NonNullable<VerifyDeps["authorityMetadata"]> {
  return async (a) => {
    const lot = lots.find((l) => sameIssuer(l.ref, a));
    if (lot === undefined) return undefined;
    const info = await (await chain.snapshot(a.chainId, a.registry)).getIssuer(a.issuerId);
    if (info === undefined) return undefined;
    const r = await io.fetch(`${lot.baseUrl}/.well-known/coa-issuer.json`);
    if (r.status !== 200) return undefined;
    const v = validateDocument(IssuerMetadataSchema, safeJson(r.bytes));
    return v.ok && recordHash(v.value) === info.metadataHash ? v.value : undefined;
  };
}

function deps(
  io: CliIO,
  chain: ChainAccess,
  lots: LotAuthority[] = [],
  regulators: LotAuthority[] = [],
  brands: LotAuthority[] = [],
): VerifyDeps {
  return {
    chain,
    ...(brands.length > 0 ? { brandAck: brandAck(brands, io) } : {}),
    ...(regulators.length > 0 ? { licensedLabs: licensedLabs(regulators, io) } : {}),
    ...(lots.length > 0
      ? { authorityMetadata: authorityMetadata(lots, chain, io), lotParties: lotParties(lots, io) }
      : {}),
    now: io.now ?? (() => Math.floor(Date.now() / 1000)),
    fetchDocument: async (url) => {
      const r = await io.fetch(url);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r.bytes;
    },
  };
}

/** The issuer named by the records registry in the document at <baseUrl>/.well-known. */
async function resolveFromDomain(baseUrl: string, io: CliIO): Promise<IssuerRef> {
  const url = `${baseUrl}/.well-known/coa-issuer.json`;
  let r: FetchResponse;
  try {
    r = await io.fetch(url);
  } catch (e) {
    throw new ResolveError(`could not fetch ${url}: ${(e as Error).message}`);
  }
  if (r.status !== 200) throw new ResolveError(`${url}: HTTP ${r.status}`);
  const v = validateDocument(IssuerMetadataSchema, safeJson(r.bytes));
  if (!v.ok) throw new ResolveError(`${url} is not issuer metadata: ${v.issues[0]}`);
  const reg = v.value.registries.find((x) => x.role === "records" && x.toBlock === undefined);
  if (reg === undefined) throw new ResolveError(`${url} lists no current records registry`);
  return { chainId: reg.chainId, registry: reg.address, issuerId: reg.issuerId };
}

class ResolveError extends Error {}

function safeJson(bytes: Uint8Array): unknown {
  try {
    return parseJsonBytes(bytes);
  } catch {
    return undefined;
  }
}

function errorResult(message: string): VerificationResult {
  return { verdict: "ERROR", core: [], extended: [], error: message };
}

function report(result: VerificationResult, v: Options, io: CliIO, note?: string): number {
  if (v.json) io.out(JSON.stringify(result, null, 2));
  else io.out(formatResult(result, note));
  return EXIT[result.verdict];
}

async function verifyCommand(target: string, v: Options, io: CliIO): Promise<number> {
  const baseFlag = v["base-url"]?.replace(/\/+$/, "");
  let kind: "link" | "coaId" | "bundle" | "file";
  let baseUrl: string | undefined = baseFlag;
  let id: string | undefined;
  if (/^https?:\/\//i.test(target)) {
    kind = "link";
    try {
      ({ baseUrl, id } = parseLink(target));
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
  } else if (/\.json$/i.test(target)) {
    kind = "bundle";
  } else if (normalizeId26(target) !== undefined && !/[./\\]/.test(target)) {
    kind = "coaId";
    id = normalizeId26(target);
    if (baseUrl === undefined) throw new UsageError("a bare coaId needs --base-url");
  } else {
    kind = "file";
  }

  let bundleValue: unknown;
  if (kind === "bundle") {
    bundleValue = safeJson(await io.readFile(target));
    baseUrl ??= (bundleValue as { issuerMetadata?: { verifyBaseUrl?: string } } | undefined)
      ?.issuerMetadata?.verifyBaseUrl;
  }

  // Trust: pinned by flags, or resolved from the domain (6.5).
  let issuer = pinnedIssuer(v);
  const resolvedFromDomain = issuer === undefined;
  if (issuer === undefined) {
    if (baseUrl === undefined) {
      throw new UsageError(
        "which lab issued this? pin it with --chain, --registry, and --issuer, or give --base-url",
      );
    }
    try {
      issuer = await resolveFromDomain(baseUrl, io);
    } catch (e) {
      if (e instanceof ResolveError) return report(errorResult(e.message), v, io);
      throw e;
    }
  }
  const lot = lotTrust(v);
  const regulators = regulatorsOf(v);
  const brands = brandsOf(v);
  const trust: TrustConfig = {
    issuer,
    resolvedFromDomain,
    allowDevelopmentHosts: v.dev === true,
    ...lot.trust,
    ...(regulators.length > 0 ? { regulators: regulators.map((r) => r.ref) } : {}),
    ...(brands.length > 0 ? { brands: brands.map((b) => b.ref) } : {}),
  };
  const chain = makeChain(v, io, issuer.chainId);
  const d = deps(io, chain, lot.lots, regulators, brands);
  const file = v.file !== undefined ? await io.readFile(v.file) : undefined;

  if (kind === "link" || kind === "coaId") {
    const url = `${baseUrl}/public/v1/coas/${id}`;
    let r: FetchResponse;
    try {
      r = await io.fetch(url);
    } catch (e) {
      return report(errorResult(`could not fetch ${url}: ${(e as Error).message}`), v, io);
    }
    if (r.status === 404)
      return report(errorResult(`the lab's server does not know COA ${id}`), v, io);
    if (r.status === 410) return report(errorResult(`the lab has unpublished COA ${id}`), v, io);
    if (r.status !== 200) return report(errorResult(`${url}: HTTP ${r.status}`), v, io);
    const input: VerifyInput = {
      mode: "link",
      id: id as string,
      baseUrl: baseUrl as string,
      bundle: safeJson(r.bytes),
      ...(file ? { file } : {}),
    };
    return report(await verify(input, trust, d), v, io);
  }

  if (kind === "bundle") {
    const input: VerifyInput = { mode: "bundle", bundle: bundleValue, ...(file ? { file } : {}) };
    return report(await verify(input, trust, d), v, io);
  }

  // A file: look it up by its hash; with a base URL, fetch its bundle and run every check.
  const bytes = await io.readFile(target);
  // With the lab's domain, every records registry its verified metadata lists; core searches
  // those linked to the trusted one (6.5), as for a lab that moved (8.7).
  let fileTrust = trust;
  if (baseUrl !== undefined) {
    const b = await checkIssuerBinding(trust, baseUrl, d);
    if (b.state === "pass") {
      const listed = b.document.registries
        .filter((r) => r.role === "records")
        .map((r) => ({ chainId: r.chainId, registry: r.address, issuerId: r.issuerId }));
      fileTrust = { ...trust, recordsRegistries: [issuer, ...listed] };
    }
  }
  const byFile = await verify({ mode: "file", file: bytes }, fileTrust, d);
  if (byFile.recordHash === undefined || baseUrl === undefined || byFile.verdict === "ERROR") {
    return report(byFile, v, io);
  }
  const url = `${baseUrl}/public/v1/coas/by-record/${byFile.recordHash}`;
  let r: FetchResponse | undefined;
  try {
    r = await io.fetch(url);
  } catch {
    r = undefined;
  }
  if (r === undefined || r.status !== 200) {
    return report(
      byFile,
      v,
      io,
      `found on-chain by its hash; its bundle could not be fetched from ${url}`,
    );
  }
  const full = await verify({ mode: "bundle", bundle: safeJson(r.bytes), file: bytes }, trust, d);
  return report(full, v, io, "found on-chain by its hash; every check run against its bundle");
}

// ---------------------------------------------------------------------------

const AUDIT_EXIT = { VALID: 0, INVALID: EXIT.INVALID, ERROR: EXIT.ERROR } as const;

/**
 * coa-verify audit (spec 9.5, S7): every bundle, evidence proof, and run of the audit log in a
 * package, checked against the chain; with --files, the lab's raw data re-hashed against the
 * evidence manifests.
 */
async function auditCommand(rest: string[], v: Options, io: CliIO): Promise<number> {
  const target = rest[0];
  if (target === undefined || rest.length > 1) {
    throw new UsageError("coa-verify audit <package.zip | folder> [--files <folder>]");
  }
  const files = new Map<string, Uint8Array>();
  if (/\.zip$/i.test(target)) {
    let bytes: Uint8Array;
    try {
      bytes = await io.readFile(target);
    } catch (e) {
      return reportAudit(auditError(`cannot read ${target}: ${(e as Error).message}`), v, io);
    }
    let unpacked: Record<string, Uint8Array>;
    try {
      unpacked = unzipSync(bytes);
    } catch (e) {
      return reportAudit(auditError(`${target} is not a zip: ${(e as Error).message}`), v, io);
    }
    for (const [path, bytes] of Object.entries(unpacked)) {
      if (!path.endsWith("/")) files.set(path, bytes);
    }
  } else {
    const list = io.listFiles ?? nodeListFiles;
    for (const path of await list(target))
      files.set(path, await io.readFile(joinPath(target, path)));
  }

  // Trust: pinned by flags, or resolved from the domain in the package's issuer document (6.5).
  let issuer = pinnedIssuer(v);
  const resolvedFromDomain = issuer === undefined;
  if (issuer === undefined) {
    const doc = safeJson(files.get("issuer.json") ?? new Uint8Array()) as
      | { verifyBaseUrl?: string }
      | undefined;
    const baseUrl = v["base-url"]?.replace(/\/+$/, "") ?? doc?.verifyBaseUrl;
    if (baseUrl === undefined) {
      throw new UsageError(
        "which lab made this package? pin it with --chain, --registry, and --issuer, or give --base-url",
      );
    }
    try {
      issuer = await resolveFromDomain(baseUrl, io);
    } catch (e) {
      if (e instanceof ResolveError) return reportAudit(auditError(e.message), v, io);
      throw e;
    }
  }
  const trust: TrustConfig = { issuer, resolvedFromDomain, allowDevelopmentHosts: v.dev === true };
  const report = await verifyAuditPackage(files, trust, deps(io, makeChain(v, io, issuer.chainId)));

  let leaves: LeafFiles[] | undefined;
  if (v.files !== undefined && report.verdict !== "ERROR") {
    leaves = await rehash(
      report.evidence,
      v.files,
      io.hashFile ?? nodeHashFile,
      joinPath,
      io.listFiles ?? nodeListFiles,
    );
  }
  const verdict =
    report.verdict === "VALID" && leaves?.some((l) => l.outcome === "fail")
      ? "INVALID"
      : report.verdict;
  return reportAudit(report, v, io, verdict, leaves);
}

function auditError(message: string): AuditPackageReport {
  const none = { path: "", outcome: "fail" as const };
  return {
    verdict: "ERROR",
    manifest: none,
    issuerDocument: none,
    coas: [],
    intakes: [],
    evidence: [],
    auditLog: [],
    error: message,
  };
}

function reportAudit(
  r: AuditPackageReport,
  v: Options,
  io: CliIO,
  verdict: "VALID" | "INVALID" | "ERROR" = r.verdict,
  leaves?: LeafFiles[],
): number {
  if (v.json) {
    // The proofs are in the package; the report says what became of each.
    const evidence = r.evidence.map(({ proof: _, ...e }) => e);
    io.out(
      JSON.stringify({ ...r, verdict, evidence, ...(leaves ? { files: leaves } : {}) }, null, 2),
    );
  } else {
    io.out(formatAudit(r, verdict, leaves && v.files ? { dir: v.files, leaves } : undefined));
  }
  return AUDIT_EXIT[verdict];
}

// ---------------------------------------------------------------------------

/** A sealer named on the command line: `<chain id>:<registry>:<issuer id>`. */
function sealerArg(s: string): IssuerRef {
  const m = /^([0-9]+):(0x[0-9a-fA-F]{40}):([0-9]+)$/.exec(s);
  if (m === null) throw new UsageError(`--sealer is <chain id>:<registry>:<issuer id>, not ${s}`);
  return {
    chainId: Number(m[1]),
    registry: (m[2] as string).toLowerCase(),
    issuerId: Number(m[3]),
  };
}

/**
 * coa-verify replay (spec 8.5, 8.7): rebuild an issuer's state from its published seals and leaf
 * lists, each checked against the seal chain, and verify bundles against it. The records chain
 * is never read: a replay is how a COA is still proven if Base is gone.
 */
async function replayCommand(rest: string[], v: Options, io: CliIO): Promise<number> {
  const [source, ...bundles] = rest;
  if (source === undefined) {
    throw new UsageError(
      "coa-verify replay <domain | base URL | seals folder> [bundle.json ...] --seal-rpc <url>",
    );
  }
  if ((v.rpc ?? []).length > 0) {
    throw new UsageError("a replay reads no records chain: leave out --rpc");
  }
  const sealRpcs = v["seal-rpc"] ?? [];
  if (sealRpcs.length === 0)
    throw new UsageError("give the seal chain's RPC endpoints with --seal-rpc");
  if (v.file !== undefined && bundles.length !== 1) {
    throw new UsageError("--file goes with exactly one bundle");
  }
  const sealChainId = Number(v["seal-chain"] ?? 1);
  const fail = (message: string, code: number) => {
    io.out(v.json ? JSON.stringify({ error: message }) : message);
    return code;
  };

  // A folder of mirrored seals, or the lab's site.
  let folder: string[] | undefined;
  if (!/^https?:\/\//i.test(source)) {
    try {
      folder = await (io.listFiles ?? nodeListFiles)(source);
    } catch {
      folder = undefined;
    }
  }
  const siteUrl =
    folder === undefined
      ? (/^https?:\/\//i.test(source) ? source : `https://${source}`).replace(/\/+$/, "")
      : undefined;
  const baseUrl = siteUrl ?? v["base-url"]?.replace(/\/+$/, "");

  // Trust: the issuer and its sealers, pinned, or named by the lab's metadata on its domain.
  let meta: IssuerMetadata | undefined;
  if (baseUrl !== undefined) {
    const m = validateDocument(IssuerMetadataSchema, await fetchDocument(baseUrl, io));
    if (!m.ok) return fail(`${baseUrl} serves no valid issuer metadata`, EXIT.ERROR);
    meta = m.value;
  }
  let issuer = pinnedIssuer(v);
  const resolvedFromDomain = issuer === undefined;
  if (issuer === undefined) {
    const records =
      meta?.registries.find((r) => r.role === "records" && r.toBlock === undefined) ??
      meta?.registries.find((r) => r.role === "records");
    if (records === undefined) {
      throw new UsageError(
        "which lab? pin it with --chain, --registry, and --issuer, or give its domain with --base-url",
      );
    }
    issuer = { chainId: records.chainId, registry: records.address, issuerId: records.issuerId };
  }
  const sealers = (v.sealer ?? []).map(sealerArg);
  if (sealers.length === 0) {
    for (const r of meta?.registries ?? []) {
      if (r.role === "seal" && r.chainId === sealChainId) {
        sealers.push({ chainId: r.chainId, registry: r.address, issuerId: r.issuerId });
      }
    }
  }
  if (sealers.length === 0) {
    throw new UsageError(
      "which sealer do you trust? give --sealer <chain id>:<registry>:<issuer id>, or the lab's domain, whose metadata names it",
    );
  }

  // The published seals with their leaf lists.
  const published: PublishedSeal[] = [];
  try {
    if (folder !== undefined) {
      for (const path of folder.filter((p) => p.endsWith(".json") && p !== "issuer.json")) {
        const entry = safeJson(await io.readFile(joinPath(source, path))) as Partial<PublishedSeal>;
        published.push({
          sealHash: String(entry?.sealHash ?? ""),
          seal: entry?.seal,
          logs: entry?.logs,
        });
      }
    } else {
      const listed = (
        (await getJson(io, `${baseUrl}/public/v1/seals`)) as { seals: { sealHash: string }[] }
      ).seals;
      for (const { sealHash } of listed) {
        const entry = (await getJson(
          io,
          `${baseUrl}/public/v1/seals/${sealHash}`,
        )) as PublishedSeal;
        published.push({ sealHash, seal: entry.seal, logs: entry.logs });
      }
    }
  } catch (e) {
    return fail(`could not read the published seals: ${(e as Error).message}`, EXIT.ERROR);
  }

  // The seal chain alone.
  const endpoints: Record<number, string[]> = { [sealChainId]: sealRpcs };
  const single = v["single-rpc"] === true;
  const sealChain = io.chain
    ? io.chain(endpoints, single)
    : new MultiEndpointReader({
        endpoints: {
          [sealChainId]: sealRpcs.map(
            (url) => createPublicClient({ transport: http(url) }) as PublicClient,
          ),
        },
        allowSingleEndpoint: single,
      });
  // A lab that moved (6.5, 8.7) publishes seals for each of its registries: those of another
  // registry its metadata lists are replayed from their own seals; any other seal stays with the
  // trusted issuer's, whose replay reports it.
  const trusted = issuer;
  const others = new Map<string, { issuer: IssuerRef; seals: PublishedSeal[] }>();
  const own: PublishedSeal[] = [];
  for (const p of published) {
    const of = (p.seal as { issuer?: IssuerRef } | undefined)?.issuer;
    const listed =
      of !== undefined &&
      !sameIssuer(of, trusted) &&
      (meta?.registries ?? []).some(
        (r) =>
          r.role === "records" &&
          sameIssuer({ chainId: r.chainId, registry: r.address, issuerId: r.issuerId }, of),
      );
    if (!listed) {
      own.push(p);
      continue;
    }
    const k = `${of.chainId}:${of.registry}:${of.issuerId}`;
    others.set(k, { issuer: of, seals: [...(others.get(k)?.seals ?? []), p] });
  }
  let replayed: Awaited<ReturnType<typeof replaySeals>>;
  const linked: { replayed: Awaited<ReturnType<typeof replaySeals>>; issuer: IssuerRef }[] = [];
  try {
    replayed = await replaySeals(own, { issuer, sealers, sealChain });
    for (const o of others.values()) {
      linked.push({
        replayed: await replaySeals(o.seals, { issuer: o.issuer, sealers, sealChain }),
        issuer: o.issuer,
      });
    }
  } catch (e) {
    return fail(`could not read the seal chain: ${(e as Error).message}`, EXIT.ERROR);
  }

  const trust: TrustConfig = {
    issuer,
    resolvedFromDomain,
    sealers,
    allowDevelopmentHosts: v.dev === true,
  };
  const d = deps(io, replayedRegistriesAccess([{ replayed, issuer }, ...linked], sealChain));
  const file = v.file !== undefined ? await io.readFile(v.file) : undefined;
  const results: { path: string; result: VerificationResult }[] = [];
  for (const path of bundles) {
    const bundle = safeJson(await io.readFile(path));
    results.push({
      path,
      result: await verify({ mode: "bundle", bundle, ...(file ? { file } : {}) }, trust, d),
    });
  }
  const code = Math.max(
    replayed.ok && linked.every((l) => l.replayed.ok) ? 0 : EXIT.INVALID,
    ...results.map((r) => EXIT[r.result.verdict]),
  );
  if (v.json) {
    const { chain: _, ...summary } = replayed;
    io.out(
      JSON.stringify(
        {
          issuer,
          sealers,
          ...summary,
          bundles: results.map((r) => ({ path: r.path, ...r.result })),
        },
        null,
        2,
      ),
    );
  } else {
    io.out(formatReplay(issuer, sealChainId, replayed, results));
  }
  return code;
}

// ---------------------------------------------------------------------------

async function issuerCommand(rest: string[], v: Options, io: CliIO): Promise<number> {
  const target = rest[0];
  if (target === undefined) throw new UsageError("coa-verify issuer <domain | base URL>");
  const baseUrl = (/^https?:\/\//i.test(target) ? target : `https://${target}`).replace(/\/+$/, "");
  let issuer = pinnedIssuer(v);
  const document = await fetchDocument(baseUrl, io);
  if (issuer === undefined) {
    try {
      issuer = await resolveFromDomain(baseUrl, io);
    } catch (e) {
      if (!(e instanceof ResolveError)) throw e;
      io.out(
        v.json
          ? JSON.stringify({ binding: { state: "unreachable", detail: e.message } })
          : e.message,
      );
      return EXIT.ERROR;
    }
  }
  const chain = makeChain(v, io, issuer.chainId);
  const trust: TrustConfig = {
    issuer,
    resolvedFromDomain: true,
    allowDevelopmentHosts: v.dev === true,
  };
  const d = deps(io, chain);
  const binding = await checkIssuerBinding(trust, baseUrl, d);
  const snap = await chain.snapshot(issuer.chainId, issuer.registry).catch(() => undefined);
  const onChain = await snap?.getIssuer(issuer.issuerId).catch(() => undefined);
  if (v.json) io.out(JSON.stringify({ issuer, binding, onChain, document }, null, 2));
  else io.out(formatIssuer(issuer, binding, onChain, document));
  return binding.state === "pass"
    ? 0
    : binding.state === "inconsistent"
      ? EXIT.INVALID
      : EXIT.ERROR;
}

async function fetchDocument(baseUrl: string, io: CliIO): Promise<unknown> {
  try {
    const r = await io.fetch(`${baseUrl}/.well-known/coa-issuer.json`);
    return r.status === 200 ? safeJson(r.bytes) : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// coa-verify seal (spec 8.5 "Checking that a seal is honest", 9.5): for each seal the lab
// publishes, rebuild its root from the records chain's own logs, check the published leaf list
// against it, and check that the seal is recorded, and not void, on the seal chain by a sealer
// the issuer's metadata names; then walk the chain of seals for gaps and overlaps.

interface SealCheckReport {
  sealHash: string;
  fromBlock: number;
  toBlock: number;
  count: number;
  /** Empty when the seal is honest. */
  problems: string[];
  sealedAt?: number;
}

async function getJson(io: CliIO, url: string): Promise<unknown> {
  const r = await io.fetch(url);
  if (r.status !== 200) throw new Error(`${url}: HTTP ${r.status}`);
  return safeJson(r.bytes);
}

function blockArg(v: string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new UsageError(`--${name} must be a block number`);
  return n;
}

function dateArg(v: string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
    throw new UsageError(`--${name} must be a date, YYYY-MM-DD`);
  return Math.floor(Date.parse(`${v}T00:00:00Z`) / 1000);
}

/**
 * The regulator's view (spec 14.1, item 3): the regulator's list of licensed labs is fetched and
 * believed only if the regulator recorded it on-chain and has not revoked it; then every log each
 * listed lab's registry emitted is read and summarised. It needs the chain and the regulator's
 * list, and nothing from any lab.
 */
/** What `report` and `console` read: the report and its context, or why not. */
type ReadReport =
  | { ok: true; report: NetworkReport; ctx: ReportContext }
  | { ok: false; message: string; code: number };

async function readNetworkReport(v: Options, io: CliIO): Promise<ReadReport> {
  const regs = regulatorsOf(v);
  if (regs.length !== 1) throw new UsageError("report needs exactly one --regulator");
  const reg = regs[0] as LotAuthority;
  const since = dateArg(v.since, "since");
  const until = dateArg(v.until, "until");
  const bad = (message: string, code: number): ReadReport => ({ ok: false, message, code });
  let names: Record<string, string> = {};
  if (v.names !== undefined) {
    try {
      names = JSON.parse(new TextDecoder().decode(await io.readFile(v.names))) as Record<
        string,
        string
      >;
    } catch {
      throw new UsageError('--names is a JSON file: { "<issuer id>": "<name>" }');
    }
  }
  const chain = makeChain(v, io, reg.ref.chainId);
  const url = `${reg.baseUrl}/public/v1/licensed-labs`;
  let served: FetchResponse;
  try {
    served = await io.fetch(url);
  } catch (e) {
    return bad(`could not fetch ${url}: ${(e as Error).message}`, EXIT.ERROR);
  }
  if (served.status !== 200)
    return bad(
      `the regulator publishes no list of licensed labs (${url}: HTTP ${served.status})`,
      EXIT.ERROR,
    );
  try {
    const snap = await chain.snapshot(reg.ref.chainId, reg.ref.registry);
    if (snap.logs === undefined) return bad("this chain access cannot read logs", EXIT.ERROR);
    const believed = await believeLicensedLabs(snap, reg.ref, safeJson(served.bytes));
    if (!believed.ok) return bad(believed.reason, EXIT.INVALID);
    const ids = [
      ...new Set(
        believed.labs
          .filter((l) => l.chainId === reg.ref.chainId && l.registry === reg.ref.registry)
          .map((l) => l.issuerId),
      ),
    ].sort((a, b) => a - b);
    const labs = [];
    for (const issuerId of ids) {
      const name = names[String(issuerId)];
      labs.push({
        issuerId,
        ...(name === undefined ? {} : { name }),
        logs: await snap.logs(issuerId, 0, snap.blockNumber),
      });
    }
    const generatedAt = (io.now ?? (() => Math.floor(Date.now() / 1000)))();
    const report = networkReport(labs, {
      ...(since === undefined ? {} : { from: since }),
      ...(until === undefined ? {} : { to: until }),
      now: generatedAt,
    });
    return {
      ok: true,
      report,
      ctx: {
        regulator: names[String(reg.ref.issuerId)] ?? `issuer ${reg.ref.issuerId}`,
        generatedAt,
      },
    };
  } catch (e) {
    return bad(`could not read the chain: ${(e as Error).message}`, EXIT.ERROR);
  }
}

async function reportCommand(v: Options, io: CliIO): Promise<number> {
  const got = await readNetworkReport(v, io);
  if (!got.ok) {
    io.out(v.json ? JSON.stringify({ error: got.message }) : got.message);
    return got.code;
  }
  io.out(
    v.json
      ? JSON.stringify(got.report, null, 2)
      : v.html
        ? reportHtml(got.report, got.ctx)
        : formatReport(got.report, got.ctx),
  );
  return 0;
}

/**
 * The regulator's live console (spec 14.1, item 3): the report kept fresh and served behind a
 * password, over the loopback address unless it is told a TLS proxy is in front of it. The password
 * comes from the environment as a hash (`COA_CONSOLE_PASSWORD_HASH`, made with
 * `coa-verify console --make-hash`, which reads the password from `COA_CONSOLE_PASSWORD`), never a
 * flag, so it is not left in a shell's history or a process list.
 */
async function consoleCommand(v: Options, io: CliIO): Promise<number> {
  const env = io.env ?? {};
  if (v["make-hash"] === true) {
    const password = env["COA_CONSOLE_PASSWORD"];
    if (!password) throw new UsageError("set COA_CONSOLE_PASSWORD to the password to hash");
    io.out(await hashPassword(password));
    return 0;
  }
  const passwordHash = env["COA_CONSOLE_PASSWORD_HASH"];
  if (!passwordHash)
    throw new UsageError("set COA_CONSOLE_PASSWORD_HASH (coa-verify console --make-hash)");
  const [host, portText] = (v.listen ?? "127.0.0.1:8790").split(":");
  const port = Number(portText);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new UsageError("--listen is <host>:<port>, such as 127.0.0.1:8790");
  const loopback = host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (!loopback && v["behind-tls"] !== true)
    throw new UsageError(
      "the console takes a password in every request: listen on a loopback address, or give --behind-tls if a TLS proxy is in front of it",
    );
  const refresh = Number(v.refresh ?? 600);
  if (!Number.isInteger(refresh) || refresh < 30)
    throw new UsageError("--refresh is seconds, at least 30");
  const handler = createConsoleHandler({
    passwordHash,
    refreshSeconds: refresh,
    requireTls: v["behind-tls"] === true,
    ...(io.now ? { now: io.now } : {}),
    async read() {
      const got = await readNetworkReport(v, io);
      if (!got.ok) throw new Error(got.message);
      return { report: got.report, ctx: got.ctx };
    },
  });
  // The first read is made now, so a wrong flag or an unreachable chain fails here, not in a browser.
  const first = await readNetworkReport(v, io);
  if (!first.ok) {
    io.err(first.message);
    return first.code;
  }
  await (io.serve ?? serveHttp)(handler, host, port);
  io.out(`console listening on ${host}:${port}`);
  return 0;
}

/** Listen with Node's HTTP server; returns once it is listening. */
function serveHttp(handler: ConsoleHandler, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => void handler(req, res));
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
}

/**
 * `coa-verify journey <link>... --tag <label>`: the journey file (spec 6.4) for a bale, from each
 * party's verification link in the order the bale went. Print it; the verifier's /journey page
 * reads it and checks each step on that party's own host.
 */
function journeyCommand(rest: string[], v: Options, io: CliIO): number {
  try {
    io.out(JSON.stringify(assembleJourney(rest, { tag: v.tag, leaf: v.leaf }), null, 2));
    return 0;
  } catch (e) {
    if (e instanceof JourneyError)
      throw new UsageError(
        `coa-verify journey <link>... (--tag <label> | --leaf <hex>): ${e.message}`,
      );
    throw e;
  }
}

/**
 * A lab's transparency report for a month, checked against the chain (spec 14.3): the report is
 * believed only if the lab recorded it and has not revoked it; its leaves must rebuild its
 * committed root; they must be exactly the COA records the chain shows the lab recorded that month
 * (read from the registry's logs, not from the lab); and its figures must be the leaves' (and the
 * chain's, for purposes and reissues). Anything else is named.
 */
async function transparencyCommand(rest: string[], v: Options, io: CliIO): Promise<number> {
  const target = rest[0];
  const period = rest[1];
  if (target === undefined || period === undefined)
    throw new UsageError("coa-verify transparency <domain | base URL> <YYYY-MM>");
  const bounds = periodBounds(period);
  if (bounds === undefined) throw new UsageError("the month is YYYY-MM");
  const baseUrl = (/^https?:\/\//i.test(target) ? target : `https://${target}`).replace(/\/+$/, "");
  const fail = (message: string, code: number) => {
    io.out(v.json ? JSON.stringify({ error: message }) : message);
    return code;
  };
  let issuer = pinnedIssuer(v);
  if (issuer === undefined) {
    try {
      issuer = await resolveFromDomain(baseUrl, io);
    } catch (e) {
      if (e instanceof ResolveError) return fail(e.message, EXIT.ERROR);
      throw e;
    }
  }
  const got = async (path: string) => {
    const r = await io.fetch(`${baseUrl}/public/v1/transparency/${period}${path}`);
    return r.status === 200 ? safeJson(r.bytes) : undefined;
  };
  let served: { report: unknown; leaves: unknown };
  try {
    served = { report: await got(""), leaves: await got("/leaves") };
  } catch (e) {
    return fail(`could not fetch the report: ${(e as Error).message}`, EXIT.ERROR);
  }
  if (served.report === undefined || served.leaves === undefined)
    return fail(`${baseUrl} publishes no transparency report for ${period}`, EXIT.NOT_FOUND);
  const report = validateDocument(TransparencyReportSchema, served.report);
  const body = served.leaves as { leaves?: unknown };
  const leaves = TransparencyLeafSchema.array().safeParse(body.leaves);
  if (!report.ok || !leaves.success)
    return fail("what the lab served is not a transparency report and its leaves", EXIT.INVALID);
  if (report.value.period !== period || !sameIssuer(report.value.issuer, issuer))
    return fail("the report served is not this issuer's report for the month", EXIT.INVALID);

  try {
    const chain = makeChain(v, io, issuer.chainId);
    const snap = await chain.snapshot(issuer.chainId, issuer.registry);
    if (snap.logs === undefined) return fail("this chain access cannot read logs", EXIT.ERROR);
    if (!(await statementIsActive(snap, issuer.issuerId, transparencyReportHash(report.value))))
      return fail("the report served is not one the lab recorded, or it was revoked", EXIT.INVALID);
    // The COAs the chain shows for the month, from the registry's own logs.
    const chainCoas: ChainCoa[] = [];
    for (const log of await snap.logs(issuer.issuerId, 0, snap.blockNumber)) {
      const e = decodeRegistryLog(log);
      if (
        e.name === "Recorded" &&
        e.issuerId === issuer.issuerId &&
        e.kind === KIND.Coa &&
        e.blockTimestamp >= bounds.from &&
        e.blockTimestamp < bounds.to
      )
        chainCoas.push({ recordHash: e.recordHash, purpose: e.purpose, supersedes: e.supersedes });
    }
    const problems = auditTransparency(report.value, leaves.data, chainCoas);
    if (v.json) io.out(JSON.stringify({ period, coas: chainCoas.length, problems }, null, 2));
    else if (problems.length === 0)
      io.out(
        `${period}: the report counts all ${chainCoas.length} COAs the chain shows the lab recorded, and its figures are its leaves'.`,
      );
    else
      io.out(
        `${period}: the report is not what it commits to:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
      );
    return problems.length === 0 ? 0 : EXIT.INVALID;
  } catch (e) {
    return fail(`could not read the chain: ${(e as Error).message}`, EXIT.ERROR);
  }
}

async function sealCommand(rest: string[], v: Options, io: CliIO): Promise<number> {
  const target = rest[0];
  if (target === undefined) throw new UsageError("coa-verify seal <domain | base URL>");
  if ((v["seal-rpc"] ?? []).length === 0) {
    throw new UsageError("give the seal chain's RPC endpoints with --seal-rpc");
  }
  const from = blockArg(v.from, "from");
  const to = blockArg(v.to, "to");
  const baseUrl = (/^https?:\/\//i.test(target) ? target : `https://${target}`).replace(/\/+$/, "");
  const fail = (message: string, code: number) => {
    io.out(v.json ? JSON.stringify({ error: message }) : message);
    return code;
  };

  const meta = validateDocument(IssuerMetadataSchema, await fetchDocument(baseUrl, io));
  if (!meta.ok) return fail(`${baseUrl} serves no valid issuer metadata`, EXIT.ERROR);
  let issuer = pinnedIssuer(v);
  if (issuer === undefined) {
    try {
      issuer = await resolveFromDomain(baseUrl, io);
    } catch (e) {
      if (e instanceof ResolveError) return fail(e.message, EXIT.ERROR);
      throw e;
    }
  }
  const sealChainId = Number(v["seal-chain"] ?? 1);
  const sealers: IssuerRef[] = meta.value.registries
    .filter((r) => r.role === "seal" && r.chainId === sealChainId)
    .map((r) => ({ chainId: r.chainId, registry: r.address, issuerId: r.issuerId }));
  if (sealers.length === 0) {
    return fail(`the issuer's metadata names no sealer on chain ${sealChainId}`, EXIT.INVALID);
  }

  let listed: { sealHash: string; seal: unknown }[];
  try {
    listed = ((await getJson(io, `${baseUrl}/public/v1/seals`)) as { seals: typeof listed }).seals;
  } catch (e) {
    return fail(`could not read the published seals: ${(e as Error).message}`, EXIT.ERROR);
  }

  const chain = makeChain(v, io, issuer.chainId);
  const docs: SealDocument[] = [];
  const reports: SealCheckReport[] = [];
  let startsAtRegistration: boolean | undefined;
  try {
    const records = await chain.snapshot(issuer.chainId, issuer.registry);
    if (records.logs === undefined) return fail("this chain access cannot read logs", EXIT.ERROR);
    const sealSnaps = await Promise.all(sealers.map((s) => chain.snapshot(s.chainId, s.registry)));
    for (const entry of listed) {
      const checked = validateDocument(SealDocumentSchema, entry.seal);
      if (!checked.ok) {
        reports.push({
          sealHash: entry.sealHash,
          fromBlock: 0,
          toBlock: 0,
          count: 0,
          problems: [`not a seal document: ${checked.issues[0]}`],
        });
        continue;
      }
      const seal = checked.value;
      docs.push(seal);
      if ((from !== undefined && seal.toBlock < from) || (to !== undefined && seal.fromBlock > to))
        continue;
      const problems: string[] = [];
      if (recordHash(seal) !== entry.sealHash)
        problems.push("the document does not hash to its seal hash");
      if (
        seal.issuer.chainId !== issuer.chainId ||
        seal.issuer.registry !== issuer.registry ||
        seal.issuer.issuerId !== issuer.issuerId
      ) {
        problems.push("the seal is for another issuer");
      }
      // The lab's published leaf list.
      const published = (
        (await getJson(io, `${baseUrl}/public/v1/seals/${entry.sealHash}`)) as {
          logs: Parameters<typeof sealRoot>[0];
        }
      ).logs;
      const list = verifySealLeafList(seal, published);
      if (!list.ok) problems.push(`the published leaf list: ${list.reason}`);
      // The records chain itself.
      const logs = await records.logs(issuer.issuerId, seal.fromBlock, seal.toBlock);
      if (logs.length !== seal.count || logs.length === 0 || sealRoot(logs) !== seal.root) {
        problems.push(
          `the records chain's ${logs.length} logs in blocks ${seal.fromBlock} to ${seal.toBlock} do not rebuild the seal's root`,
        );
      }
      if (docs.length === 1)
        startsAtRegistration = logs[0]?.topics[0] === EVENT_TOPICS.IssuerRegistered;
      // Recorded on the seal chain, not void, by a sealer the issuer names.
      let sealedAt: number | undefined;
      for (const [i, s] of sealers.entries()) {
        const view = await (sealSnaps[i] as (typeof sealSnaps)[number]).getRecord(
          s.issuerId,
          entry.sealHash,
        );
        if (view && view.record.kind === KIND.Seal && view.effective !== EFFECTIVE.Void) {
          sealedAt = view.record.recordedAt;
          break;
        }
      }
      if (sealedAt === undefined) {
        problems.push(`not recorded as a seal on chain ${sealChainId} by the issuer's sealer`);
      }
      reports.push({
        sealHash: entry.sealHash,
        fromBlock: seal.fromBlock,
        toBlock: seal.toBlock,
        count: seal.count,
        problems,
        ...(sealedAt === undefined ? {} : { sealedAt }),
      });
    }
  } catch (e) {
    return fail(`could not read the chains: ${(e as Error).message}`, EXIT.ERROR);
  }

  const sorted = [...docs].sort((a, b) => a.fromBlock - b.fromBlock);
  const walk = walkSealChain(docs, { firstBlock: sorted[0]?.fromBlock ?? 0 });
  const chainProblems = [
    ...walk.breaks,
    ...walk.conflicts.map(
      ([a, b]) => `seals from blocks ${a.fromBlock} and ${b.fromBlock} overlap (a conflict)`,
    ),
    ...(startsAtRegistration === false
      ? ["the first seal does not start at the issuer's registration"]
      : []),
  ];
  const bad =
    reports.filter((r) => r.problems.length > 0).length + (chainProblems.length > 0 ? 1 : 0);
  if (v.json) {
    io.out(JSON.stringify({ issuer, sealers, seals: reports, chain: chainProblems }, null, 2));
  } else {
    const when = (s: number) =>
      `${new Date(s * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    const lines = [
      `Seals of issuer ${issuer.issuerId} on chain ${issuer.chainId}, sealed on chain ${sealChainId}`,
    ];
    for (const r of reports) {
      const head = `  blocks ${r.fromBlock} to ${r.toBlock}, ${r.count} logs:`;
      lines.push(
        r.problems.length === 0
          ? `${head} the records chain rebuilds its root; the published list matches; sealed ${when(r.sealedAt as number)}`
          : `${head} PROBLEM: ${r.problems.join("; ")}`,
      );
    }
    lines.push(
      chainProblems.length === 0
        ? "Chain of seals: complete, no gaps or overlaps"
        : `Chain of seals: ${chainProblems.join("; ")}`,
      `${reports.length} ${reports.length === 1 ? "seal" : "seals"} checked; ${bad === 0 ? "all honest" : `${bad} with problems`}`,
    );
    io.out(lines.join("\n"));
  }
  return bad === 0 ? 0 : EXIT.INVALID;
}
