// coa-verify (spec 9.5): the same core checks from a terminal.
import { parseArgs } from "node:util";
import { MultiEndpointReader } from "@vcoa/chain";
import {
  type ChainAccess,
  checkIssuerBinding,
  IssuerMetadataSchema,
  type IssuerRef,
  normalizeId26,
  PROTOCOL_VERSION,
  parseJsonBytes,
  parseLink,
  type TrustConfig,
  type Verdict,
  type VerificationResult,
  type VerifyDeps,
  type VerifyInput,
  validateDocument,
  verify,
} from "@vcoa/core";
import { createPublicClient, http, type PublicClient } from "viem";
import { formatIssuer, formatResult } from "./format.ts";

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
  now?(): number;
}

export function versionText(): string {
  return `coa-verify 0.0.0 (protocol v${PROTOCOL_VERSION})`;
}

const USAGE = `Usage:
  coa-verify <file | link | coaId | bundle.json> [options]
  coa-verify issuer <domain | base URL> [options]

Options:
  --rpc <url>          records-chain RPC endpoint; give two or more, run by different parties
  --chain <id>         pin the issuer: chain id,
  --registry <addr>    registry address,
  --issuer <id>        and issuer id. Without these the issuer is resolved from the domain.
  --base-url <url>     the lab's verification address, for a bare coaId or a file
  --file <path>        the COA file, to check against a bundle
  --seal-rpc <url>     seal-chain RPC endpoint (repeatable); --seal-chain <id> (default 1)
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
      chain: { type: "string" },
      registry: { type: "string" },
      issuer: { type: "string" },
      "base-url": { type: "string" },
      file: { type: "string" },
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
    if (first === "audit" || first === "seal" || first === "replay") {
      io.err(`coa-verify ${first} is not built yet (plan P9.5, P8.6, P9.7).`);
      return USAGE_EXIT;
    }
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

function makeChain(v: Options, io: CliIO, recordsChainId: number): ChainAccess {
  const rpcs = v.rpc ?? [];
  if (rpcs.length === 0) throw new UsageError("give the records chain's RPC endpoints with --rpc");
  const endpoints: Record<number, string[]> = { [recordsChainId]: rpcs };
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

function deps(io: CliIO, chain: ChainAccess): VerifyDeps {
  return {
    chain,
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
  const trust: TrustConfig = { issuer, resolvedFromDomain, allowDevelopmentHosts: v.dev === true };
  const chain = makeChain(v, io, issuer.chainId);
  const d = deps(io, chain);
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
  const byFile = await verify({ mode: "file", file: bytes }, trust, d);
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
