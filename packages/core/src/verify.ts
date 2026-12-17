// The verification algorithm, spec section 6.7.
//
// verifyCore() runs the core checks and decides the verdict; verifyExtended() runs the
// extended checks, which are reported beside the verdict and never change it. verify() runs
// both. Chain access, the clock, and network fetches are injected (VerifyDeps).
import { z } from "zod";
import { BrandAckSchema, brandAckHash } from "./brand-ack.ts";
import { canonicalize, parseJsonBytes } from "./canonical-json.ts";
import type { ChainAccess, RegistrySnapshot } from "./chain-access.ts";
import { purposeCode, revocationReason } from "./codes.ts";
import { checkResultsConsistency } from "./consistency.ts";
import { recordHash as computeRecordHash, sha256Hex } from "./hash.ts";
import { normalizeId26 } from "./id26.ts";
import { LotPartiesSchema } from "./lot-parties.ts";
import { verifyEvidenceProof } from "./merkle.ts";
import {
  EFFECTIVE,
  type EffectiveCode,
  effectiveStatus,
  KIND,
  type RecordView,
  type SignerState,
  ZERO_HASH,
} from "./registry.ts";
import { registryLinkHash } from "./registry-link.ts";
import { LicensedLabsSchema } from "./regulator.ts";
import { type Hash, timestampToSeconds } from "./scalars.ts";
import {
  type BatchProof,
  CoaBundleSchema,
  type CoaRecord,
  CoaRecordSchema,
  EvidenceProofSchema,
  IntakeBundleSchema,
  type IntakeRecord,
  IntakeRecordSchema,
  type IssuerMetadata,
  IssuerMetadataSchema,
  type IssuerRef,
  type RevocationNotice,
  validateDocument,
} from "./schemas.ts";
import { checkSealProof } from "./seal.ts";
import {
  outcomeFlags,
  periodBounds,
  periodOf,
  TransparencyProofSchema,
  TransparencyReportSchema,
  transparencyReportHash,
  verifyTransparencyProof,
} from "./transparency.ts";
import {
  acceptedBatchProofs,
  defaultTrustPolicy,
  sameIssuer,
  type TrustPolicy,
} from "./trust-policy.ts";

export type Outcome = "pass" | "fail" | "warn" | "skip";
export type Verdict =
  | "VALID"
  | "VALID_SUPERSEDED"
  | "REVOKED"
  | "PENDING"
  | "INVALID"
  | "NOT_FOUND"
  | "ERROR";

export interface Check {
  id: string;
  outcome: Outcome;
  detail?: string;
  /** The values compared, so a user interface or a script can show its work. */
  values?: Record<string, unknown>;
}

export interface Thresholds {
  /** time.issue: latest acceptable recordedAt - issuedAt. Default 24 hours. */
  lateRecordingSeconds: number;
  /** intake.timing and intake time.issue: latest intake recordedAt - receivedAt. Default 4 hours. */
  lateIntakeSeconds: number;
  /** time.issue: earliest acceptable recordedAt - issuedAt is minus this. Default 5 minutes. */
  clockSkewSeconds: number;
  /** PENDING: report.issuedAt within this of now. Default 24 hours. */
  pendingWindowSeconds: number;
  /** seal.inclusion: warn when a record older than this has no seal. Default 48 hours. */
  sealGraceSeconds: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  lateRecordingSeconds: 24 * 3600,
  lateIntakeSeconds: 4 * 3600,
  clockSkewSeconds: 5 * 60,
  pendingWindowSeconds: 24 * 3600,
  sealGraceSeconds: 48 * 3600,
};

export interface TrustConfig {
  /** The trusted issuer on the records chain. */
  issuer: IssuerRef;
  /** True when the issuer was resolved from a domain rather than pinned (6.5). */
  resolvedFromDomain: boolean;
  /** Sealers whose seals are accepted (8.5). Default: the seal registries in the issuer's verified metadata. */
  sealers?: IssuerRef[];
  /**
   * File-only mode: every records registry of the issuer. Default: just `issuer`. Any other than
   * `issuer` counts only when it is linked to it (6.5).
   */
  recordsRegistries?: IssuerRef[];
  /**
   * State mode (14.1): batch history across every issuer that recorded under the reference
   * (batchIssuers), not only the record's own. Only meaningful with a policy that accepts a
   * shared batch authority. Default false.
   */
  batchAcrossIssuers?: boolean;
  /**
   * State mode (14.1): regulators whose list of licensed labs this verifier reads (`issuer.licensed`).
   * Only meaningful with `deps.licensedLabs`. Default none.
   */
  regulators?: IssuerRef[];
  /**
   * Brands whose acknowledgments of a COA this verifier reads (`brand.ack`, 14.2). Only meaningful
   * with `deps.brandAck`. Default none.
   */
  brands?: IssuerRef[];
  policy?: TrustPolicy;
  thresholds?: Partial<Thresholds>;
  /** Accept http://localhost and http://127.0.0.1 verification hosts. Development only (6.5). */
  allowDevelopmentHosts?: boolean;
}

export interface VerifyDeps {
  chain: ChainAccess;
  /** Current time, Unix seconds. */
  now(): number;
  /** Fetch a URL over HTTPS for the binding check; throws if unreachable. */
  fetchDocument?(url: string): Promise<Uint8Array>;
  /** Issuer metadata of a batch authority other than the record's issuer (state mode). */
  authorityMetadata?(authority: IssuerRef): Promise<IssuerMetadata | undefined>;
  /**
   * The list of parties the lot authority serves for a lot (state mode, 14.1), as the document it
   * published, or undefined if it publishes none. Believed only if the authority has recorded it.
   */
  lotParties?(authority: IssuerRef, batchRef: Hash): Promise<unknown | undefined>;
  /**
   * The list of licensed labs a regulator serves (state mode, 14.1), as the document it published,
   * or undefined if it publishes none. Believed only if the regulator has recorded it.
   */
  licensedLabs?(regulator: IssuerRef): Promise<unknown | undefined>;
  /**
   * The acknowledgment a brand serves for a COA (14.2), as the document it published, or undefined
   * if it has none. Believed only if the brand has recorded it.
   */
  brandAck?(brand: IssuerRef, recordHash: Hash): Promise<unknown | undefined>;
  /**
   * The issuer's transparency report for a month (14.3) and this COA's proof that it was counted,
   * as the documents the issuer published, or undefined for what it has not published. Believed only
   * if the issuer has recorded the report. A COA verifies without it.
   */
  transparency?(
    issuer: IssuerRef,
    period: string,
    recordHash: Hash,
  ): Promise<{ report?: unknown; proof?: unknown } | undefined>;
}

export type VerifyInput =
  | {
      mode: "link";
      /** The identifier from the link. */
      id: string;
      /** Everything before `/v/` in the link. */
      baseUrl: string;
      /** The bundle as fetched from the issuer's API. */
      bundle: unknown;
      file?: Uint8Array;
      evidenceProofs?: unknown[];
    }
  | { mode: "bundle"; bundle: unknown; file?: Uint8Array; evidenceProofs?: unknown[] }
  | { mode: "file"; file: Uint8Array };

export type StatusName = "active" | "superseded" | "revoked" | "void";

export interface RecordStatus {
  effective: StatusName;
  recordedAt: number;
  /** recordHash of the successor, when superseded. */
  successor?: Hash;
  reasonCode?: number;
  reason?: string;
  /** Whether the bundle's revocation notice matches the on-chain reasonHash. */
  notice?: "verified" | "mismatch" | "absent";
}

export interface HistoryEntry {
  recordHash: Hash;
  kind: number;
  purpose: number;
  recordedAt: number;
  status: StatusName | "none";
  /** For a void record: the time its signer was declared invalid from (7.3), Unix seconds. */
  voidFrom?: number;
  /** Whose record it is, in history across issuers (state mode, 14.1). */
  issuerId?: number;
  /** With a list of the lot's parties the authority has recorded: whether this issuer is one. */
  party?: boolean;
}

export interface VerificationResult {
  verdict: Verdict;
  core: Check[];
  extended: Check[];
  recordHash?: Hash;
  status?: RecordStatus;
  history?: HistoryEntry[];
  /** Why the verdict is ERROR. */
  error?: string;
}

/** Thrown inside verification when the chain or a required host cannot be read. */
class Unreadable extends Error {}

const STATUS_NAMES: Record<number, StatusName> = {
  [EFFECTIVE.Active]: "active",
  [EFFECTIVE.Superseded]: "superseded",
  [EFFECTIVE.Revoked]: "revoked",
  [EFFECTIVE.Void]: "void",
};

const BundleShapes = {
  "coa-bundle": CoaBundleSchema.extend({ record: z.unknown() }),
  "intake-bundle": IntakeBundleSchema.extend({ record: z.unknown() }),
};
type BundleShape = z.infer<(typeof BundleShapes)["coa-bundle"]>;

async function read<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new Unreadable(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Read a record and cross-check the contract's effective status against 7.3. */
/**
 * A regulator's list of licensed labs (14.1), believed only if it is the regulator's own list and
 * the regulator has recorded it as a Statement and not revoked it: a host that serves the list
 * cannot add a lab. Throws Unreadable if the chain cannot be read.
 */
export async function believeLicensedLabs(
  snap: RegistrySnapshot,
  regulator: IssuerRef,
  raw: unknown,
): Promise<{ ok: true; labs: IssuerRef[] } | { ok: false; reason: string }> {
  const doc = validateDocument(LicensedLabsSchema, raw);
  if (!doc.ok || !sameIssuer(doc.value.regulator, regulator)) {
    return { ok: false, reason: "the list the regulator serves is not its list of licensed labs" };
  }
  if (!(await statementIsActive(snap, regulator.issuerId, computeRecordHash(doc.value)))) {
    return {
      ok: false,
      reason: "the list the regulator serves is not one it has recorded, or it was revoked",
    };
  }
  return { ok: true, labs: doc.value.labs };
}

/**
 * Whether an issuer has recorded a document's hash as a Statement and not revoked it (7.3): how a
 * verifier comes to believe a document the issuer serves. Throws Unreadable if the chain cannot be
 * read.
 */
export async function statementIsActive(
  snap: RegistrySnapshot,
  issuerId: number,
  hash: Hash,
): Promise<boolean> {
  const listed = await readRecord(snap, issuerId, hash);
  return (
    listed !== undefined &&
    listed.record.kind === KIND.Statement &&
    STATUS_NAMES[listed.effective] === "active"
  );
}

async function readRecord(
  snap: RegistrySnapshot,
  issuerId: number,
  hash: Hash,
): Promise<RecordView | undefined> {
  const view = await read("getRecord", () => snap.getRecord(issuerId, hash));
  if (view === undefined || view.record.kind === KIND.None) return undefined;
  // Each distinct signer once, all at the same time: on a phone each sequential read is a round
  // trip, and the verdict waits for them (spec 11, plan P5.8).
  const distinct = [...new Set([view.record.signer, view.change.by, view.reattest.signer])];
  const states = await Promise.all(
    distinct.map((a) => read("getSigner", () => snap.getSigner(issuerId, a))),
  );
  const signers = new Map<string, SignerState>(
    distinct.map((a, i) => [a, states[i] as SignerState]),
  );
  const recomputed = effectiveStatus(
    { ...view.record, change: view.change, reattest: view.reattest },
    (a) => signers.get(a) ?? { validFrom: 0, validUntil: 0, invalidFrom: 0 },
  );
  if (recomputed !== view.effective) {
    throw new Unreadable(
      `the chain reports effective status ${view.effective} for ${hash}, but its raw fields give ${recomputed}`,
    );
  }
  return view;
}

function host(url: string): string | undefined {
  return /^https?:\/\/([^/:?#]+)/.exec(url)?.[1]?.toLowerCase();
}

export type BindingResult =
  | { state: "pass"; document: IssuerMetadata }
  | { state: "inconsistent" | "unreachable"; detail: string };

/** The 6.5 binding check. */
async function bindingCheck(
  trust: TrustConfig,
  baseUrl: string,
  snap: RegistrySnapshot,
  deps: VerifyDeps,
): Promise<BindingResult> {
  const issuer = trust.issuer;
  if (!baseUrl.startsWith("https://") && trust.allowDevelopmentHosts !== true) {
    return {
      state: "inconsistent",
      detail: "a plain-HTTP verification host is for development only",
    };
  }
  const info = await read("getIssuer", () => snap.getIssuer(issuer.issuerId));
  if (info === undefined) return { state: "inconsistent", detail: "issuer is not registered" };
  if (deps.fetchDocument === undefined) return { state: "unreachable", detail: "no fetcher" };
  const url = `${baseUrl}/.well-known/coa-issuer.json`;
  let bytes: Uint8Array;
  try {
    bytes = await deps.fetchDocument(url);
  } catch (e) {
    return {
      state: "unreachable",
      detail: `${url}: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  let doc: unknown;
  try {
    doc = parseJsonBytes(bytes);
  } catch (e) {
    return { state: "inconsistent", detail: `document is not valid JSON: ${(e as Error).message}` };
  }
  const v = validateDocument(IssuerMetadataSchema, doc);
  if (!v.ok)
    return { state: "inconsistent", detail: `document is not issuer metadata: ${v.issues[0]}` };
  const md = v.value;
  if (computeRecordHash(md) !== info.metadataHash) {
    return {
      state: "inconsistent",
      detail: "document hash differs from the on-chain metadataHash",
    };
  }
  const listed = md.registries.some(
    (r) =>
      r.role === "records" &&
      r.chainId === issuer.chainId &&
      r.address === issuer.registry &&
      r.issuerId === issuer.issuerId,
  );
  if (!listed)
    return { state: "inconsistent", detail: "document does not list this registry and issuer" };
  const fetchedHost = host(baseUrl);
  const mdHost = host(md.verifyBaseUrl);
  if (fetchedHost === undefined || mdHost !== fetchedHost) {
    return { state: "inconsistent", detail: `verifyBaseUrl host ${mdHost} is not ${fetchedHost}` };
  }
  if (!(fetchedHost === md.domain || fetchedHost.endsWith(`.${md.domain}`))) {
    return { state: "inconsistent", detail: `${fetchedHost} is not ${md.domain} or below it` };
  }
  return { state: "pass", document: md };
}

/**
 * The 6.5 binding check on its own, for `coa-verify issuer` and similar tools: the document
 * served at `<baseUrl>/.well-known/coa-issuer.json` matches the issuer's on-chain metadataHash,
 * lists this registry and issuer, and is served from its own verification host and domain.
 * A chain that cannot be read is reported as unreachable.
 */
export async function checkIssuerBinding(
  trust: TrustConfig,
  baseUrl: string,
  deps: VerifyDeps,
): Promise<BindingResult> {
  try {
    const snap = await read("snapshot", () =>
      deps.chain.snapshot(trust.issuer.chainId, trust.issuer.registry),
    );
    return await bindingCheck(trust, baseUrl, snap, deps);
  } catch (e) {
    if (e instanceof Unreadable) return { state: "unreachable", detail: e.message };
    throw e;
  }
}

function bindingToCheck(b: BindingResult, core: boolean): Check {
  if (b.state === "pass")
    return { id: "issuer.binding", outcome: "pass", values: { domain: b.document.domain } };
  if (core && b.state === "inconsistent")
    return { id: "issuer.binding", outcome: "fail", detail: b.detail };
  return { id: "issuer.binding", outcome: "warn", detail: `${b.state}: ${b.detail}` };
}

/**
 * Whether registry `x` is another of the trusted issuer's own (6.5): it holds, under its issuer,
 * the registry link naming `t`, as a Statement that is not void and has not been revoked.
 */
async function isLinked(x: IssuerRef, t: IssuerRef, deps: VerifyDeps): Promise<boolean> {
  const snap = await read("snapshot", () => deps.chain.snapshot(x.chainId, x.registry));
  const v = await readRecord(snap, x.issuerId, registryLinkHash(x, t));
  return v !== undefined && v.record.kind === KIND.Statement && v.effective === EFFECTIVE.Active;
}

const refOf = (r: { chainId: number; address: IssuerRef["registry"]; issuerId: number }) => ({
  chainId: r.chainId,
  registry: r.address,
  issuerId: r.issuerId,
});

/** The records registries a lab's metadata lists. */
const recordsRegistriesOf = (md: IssuerMetadata): IssuerRef[] =>
  md.registries.filter((r) => r.role === "records").map(refOf);

/**
 * The lab's metadata, verified against the trusted issuer's on-chain metadataHash: the bundle's
 * document, or else the one on the verification host.
 */
async function trustedMetadata(
  trust: TrustConfig,
  bundleMetadata: IssuerMetadata,
  baseUrl: string,
  tSnap: RegistrySnapshot,
  deps: VerifyDeps,
): Promise<IssuerMetadata | undefined> {
  const info = await read("getIssuer", () => tSnap.getIssuer(trust.issuer.issuerId));
  if (info === undefined) return undefined;
  if (computeRecordHash(bundleMetadata) === info.metadataHash) return bundleMetadata;
  const b = await bindingCheck(trust, baseUrl, tSnap, deps);
  return b.state === "pass" ? b.document : undefined;
}

/** Internal state passed from the core checks to the extended checks. */
interface Context {
  kind: "coa" | "intake";
  bundle: BundleShape;
  record: CoaRecord | IntakeRecord;
  recordHash: Hash;
  view: RecordView;
  /** The registry the record is in, and a snapshot of it. */
  at: IssuerRef;
  snap: RegistrySnapshot;
  /** The trusted issuer, and a snapshot of its registry: the same as `at` and `snap` unless linked. */
  trusted: IssuerRef;
  tSnap: RegistrySnapshot;
  /** The lab's registries for this record, its own first (6.5); computed when first needed. */
  labRegistries?: { ref: IssuerRef; snap: RegistrySnapshot }[];
  baseUrl: string;
  binding?: BindingResult;
  /** With a pinned issuer: the binding check, run when a check first needs its document. */
  bindingLater?: () => Promise<BindingResult>;
}

export interface CoreResult extends VerificationResult {
  /** Present when the extended checks can run. Internal; pass it to verifyExtended. */
  context?: unknown;
}

export async function verifyCore(
  input: VerifyInput,
  trust: TrustConfig,
  deps: VerifyDeps,
): Promise<CoreResult> {
  const core: Check[] = [];
  try {
    return input.mode === "file"
      ? await fileOnly(input.file, trust, deps, core)
      : await bundleCore(input, trust, deps, core);
  } catch (e) {
    if (e instanceof Unreadable) return { verdict: "ERROR", core, extended: [], error: e.message };
    throw e;
  }
}

function statusOf(view: RecordView, notice?: RevocationNotice): RecordStatus {
  const effective = STATUS_NAMES[view.effective] as StatusName;
  const status: RecordStatus = { effective, recordedAt: view.record.recordedAt };
  if (effective === "superseded") status.successor = view.change.ref;
  if (effective === "revoked") {
    status.reasonCode = view.change.reasonCode;
    try {
      status.reason = revocationReason(view.change.reasonCode);
    } catch {
      // An unknown code is shown as its number.
    }
    status.notice =
      notice === undefined
        ? "absent"
        : computeRecordHash(notice) === view.change.ref
          ? "verified"
          : "mismatch";
  }
  return status;
}

function verdictFromStatus(effective: EffectiveCode): Verdict {
  if (effective === EFFECTIVE.Superseded) return "VALID_SUPERSEDED";
  if (effective === EFFECTIVE.Revoked) return "REVOKED";
  return "VALID";
}

async function fileOnly(
  file: Uint8Array,
  trust: TrustConfig,
  deps: VerifyDeps,
  core: Check[],
): Promise<CoreResult> {
  const fileHash = sha256Hex(file);
  for (const reg of trust.recordsRegistries ?? [trust.issuer]) {
    if (!sameIssuer(reg, trust.issuer) && !(await isLinked(reg, trust.issuer, deps))) continue;
    const snap = await read("snapshot", () => deps.chain.snapshot(reg.chainId, reg.registry));
    let hash = await read("recordHashByFile", () => snap.recordHashByFile(reg.issuerId, fileHash));
    let view: RecordView | undefined;
    for (let hops = 0; hash !== undefined && hash !== ZERO_HASH; hops++) {
      view = await readRecord(snap, reg.issuerId, hash);
      if (view === undefined || view.effective !== EFFECTIVE.Void) break;
      if (hops === 8 || view.record.supersedes === ZERO_HASH) {
        view = undefined;
        break;
      }
      hash = view.record.supersedes;
    }
    if (hash === undefined || view === undefined) continue;
    if (view.record.kind !== KIND.Coa || view.record.fileHash !== fileHash) continue;
    core.push({
      id: "chain.exists",
      outcome: "pass",
      values: { fileHash, recordHash: hash, registry: reg },
    });
    const status = statusOf(view);
    core.push({ id: "chain.status", outcome: "pass", values: { ...status } });
    return {
      verdict: verdictFromStatus(view.effective),
      core,
      extended: [],
      recordHash: hash,
      status,
    };
  }
  core.push({
    id: "chain.exists",
    outcome: "fail",
    detail: "no record that is not void has this file hash",
    values: { fileHash },
  });
  return { verdict: "NOT_FOUND", core, extended: [] };
}

async function bundleCore(
  input: Extract<VerifyInput, { mode: "link" | "bundle" }>,
  trust: TrustConfig,
  deps: VerifyDeps,
  core: Check[],
): Promise<CoreResult> {
  const th = { ...DEFAULT_THRESHOLDS, ...trust.thresholds };
  const invalid = (): CoreResult => ({ verdict: "INVALID", core, extended: [] });

  // bundle.schema
  const type = (input.bundle as { type?: unknown } | null)?.type;
  const shape = type === "coa-bundle" || type === "intake-bundle" ? BundleShapes[type] : undefined;
  const b = shape ? validateDocument(shape, input.bundle) : undefined;
  if (b === undefined || !b.ok) {
    core.push({
      id: "bundle.schema",
      outcome: "fail",
      detail: b === undefined ? "not a coa-bundle or intake-bundle" : b.issues.join("; "),
    });
    return invalid();
  }
  core.push({ id: "bundle.schema", outcome: "pass" });
  const bundle = b.value as BundleShape;
  const kind = type === "coa-bundle" ? "coa" : "intake";

  // record.schema
  const r =
    kind === "coa"
      ? validateDocument(CoaRecordSchema, bundle.record)
      : validateDocument(IntakeRecordSchema, bundle.record);
  if (!r.ok) {
    core.push({ id: "record.schema", outcome: "fail", detail: r.issues.join("; ") });
    return invalid();
  }
  core.push({ id: "record.schema", outcome: "pass" });
  const record = r.value;

  // record.hash
  const hash = computeRecordHash(record);
  core.push({
    id: "record.hash",
    outcome: hash === bundle.recordHash ? "pass" : "fail",
    values: { computed: hash, bundle: bundle.recordHash },
  });

  // record.id (link mode only)
  if (input.mode === "link") {
    const recordId =
      kind === "coa" ? (record as CoaRecord).coaId : (record as IntakeRecord).intakeId;
    const linkId = normalizeId26(input.id);
    core.push({
      id: "record.id",
      outcome: linkId !== undefined && linkId === recordId ? "pass" : "fail",
      values: { link: input.id, record: recordId },
    });
  }

  // record.issuer: the trusted issuer, or another registry of the same lab, listed in its
  // verified metadata and linked to it (6.5).
  const trusted = trust.issuer;
  const baseUrl = input.mode === "link" ? input.baseUrl : bundle.issuerMetadata.verifyBaseUrl;
  let linked = false;
  if (!sameIssuer(record.issuer, trusted)) {
    const tSnap = await read("snapshot", () =>
      deps.chain.snapshot(trusted.chainId, trusted.registry),
    );
    const md = await trustedMetadata(trust, bundle.issuerMetadata, baseUrl, tSnap, deps);
    linked =
      md !== undefined &&
      recordsRegistriesOf(md).some((r) => sameIssuer(r, record.issuer)) &&
      (await isLinked(record.issuer, trusted, deps));
  }
  core.push({
    id: "record.issuer",
    outcome: sameIssuer(record.issuer, trusted) || linked ? "pass" : "fail",
    values: { record: record.issuer, trusted, ...(linked ? { linked: true } : {}) },
  });

  // file.hash
  if (input.file !== undefined && kind === "coa") {
    const fileHash = sha256Hex(input.file);
    const expected = (record as CoaRecord).file.sha256;
    core.push({
      id: "file.hash",
      outcome: fileHash === expected ? "pass" : "fail",
      values: { file: fileHash, record: expected },
    });
  }

  // chain.exists, chain.fields, chain.status: read where the record is.
  const tSnap = await read("snapshot", () =>
    deps.chain.snapshot(trusted.chainId, trusted.registry),
  );
  const at = linked ? record.issuer : trusted;
  const snap = linked
    ? await read("snapshot", () => deps.chain.snapshot(at.chainId, at.registry))
    : tSnap;
  const view = await readRecord(snap, at.issuerId, hash);
  const wantKind = kind === "coa" ? KIND.Coa : KIND.Intake;
  let exists: Check;
  if (view === undefined) exists = { id: "chain.exists", outcome: "fail", detail: "not found" };
  else if (view.record.kind !== wantKind)
    exists = { id: "chain.exists", outcome: "fail", detail: `wrong kind ${view.record.kind}` };
  else if (view.effective === EFFECTIVE.Void)
    exists = { id: "chain.exists", outcome: "fail", detail: "the record is void" };
  else
    exists = {
      id: "chain.exists",
      outcome: "pass",
      values: { recordedAt: view.record.recordedAt },
    };
  core.push(exists);

  if (view !== undefined && exists.outcome === "pass") {
    const expected =
      kind === "coa"
        ? {
            fileHash: (record as CoaRecord).file.sha256,
            purpose: purposeCode((record as CoaRecord).report.purpose),
            supersedes: (record as CoaRecord).report.supersedes?.recordHash ?? ZERO_HASH,
          }
        : {
            fileHash: ZERO_HASH,
            purpose: purposeCode((record as IntakeRecord).purpose),
            supersedes: ZERO_HASH,
          };
    const onChain = {
      fileHash: view.record.fileHash,
      purpose: view.record.purpose,
      supersedes: view.record.supersedes,
    };
    const same =
      onChain.fileHash === expected.fileHash &&
      onChain.purpose === expected.purpose &&
      onChain.supersedes === expected.supersedes;
    core.push({
      id: "chain.fields",
      outcome: same ? "pass" : "fail",
      values: { onChain, record: expected },
    });
  }

  const status =
    view !== undefined && exists.outcome === "pass" ? statusOf(view, bundle.revocation) : undefined;
  if (status !== undefined)
    core.push({ id: "chain.status", outcome: "pass", values: { ...status } });

  // issuer.binding: core only when resolved from a domain.
  let binding: BindingResult | undefined;
  if (trust.resolvedFromDomain) {
    binding = await bindingCheck(trust, baseUrl, tSnap, deps);
    if (binding.state === "unreachable") {
      core.push({ id: "issuer.binding", outcome: "fail", detail: binding.detail });
      return {
        verdict: "ERROR",
        core,
        extended: [],
        error: `issuer domain unreachable: ${binding.detail}`,
      };
    }
    core.push(bindingToCheck(binding, true));
  }

  // Verdict. Precedence: ERROR (thrown above), then PENDING, then INVALID.
  const failed = (id: string) => core.some((c) => c.id === id && c.outcome === "fail");
  const offChainOk = [
    "record.hash",
    "record.id",
    "record.issuer",
    "file.hash",
    "issuer.binding",
  ].every((id) => !failed(id));
  if (input.mode === "link" && bundle.anchor === undefined && view === undefined && offChainOk) {
    const issuedAt =
      kind === "coa" ? (record as CoaRecord).report.issuedAt : (record as IntakeRecord).receivedAt;
    const age = deps.now() - timestampToSeconds(issuedAt);
    if (age >= -th.clockSkewSeconds && age <= th.pendingWindowSeconds) {
      return { verdict: "PENDING", core, extended: [], recordHash: hash };
    }
  }
  if (core.some((c) => c.outcome === "fail") || view === undefined || status === undefined) {
    return { ...invalid(), recordHash: hash };
  }
  const context: Context = {
    kind,
    bundle,
    record,
    recordHash: hash,
    view,
    at,
    snap,
    trusted,
    tSnap,
    baseUrl,
  };
  if (binding !== undefined) context.binding = binding;
  return {
    verdict: verdictFromStatus(view.effective),
    core,
    extended: [],
    recordHash: hash,
    status,
    context,
  };
}

// ---------------------------------------------------------------------------
// Extended checks

/** Run the extended checks for a core result whose verdict is VALID, VALID_SUPERSEDED, or REVOKED. */
export async function verifyExtended(
  result: CoreResult,
  input: VerifyInput,
  trust: TrustConfig,
  deps: VerifyDeps,
): Promise<{ extended: Check[]; history?: HistoryEntry[] }> {
  const ctx = result.context as Context | undefined;
  if (ctx === undefined) return { extended: [] };
  const th = { ...DEFAULT_THRESHOLDS, ...trust.thresholds };
  const policy = trust.policy ?? defaultTrustPolicy;
  const out: Check[] = [];
  const { snap, view, record } = ctx;
  if (!trust.resolvedFromDomain)
    ctx.bindingLater = () => bindingCheck(trust, ctx.baseUrl, ctx.tSnap, deps);
  const issuerId = ctx.at.issuerId;
  /**
   * The lab's registries for this record (6.5): its own, then the others its verified metadata
   * lists as records registries that are the trusted issuer's or linked to it.
   */
  const labRegistries = async () => {
    if (ctx.labRegistries !== undefined) return ctx.labRegistries;
    const out = [{ ref: ctx.at, snap }];
    const md = await metadataFor(ctx.trusted, ctx, deps);
    for (const r of md === undefined ? [] : recordsRegistriesOf(md)) {
      if (out.some((o) => sameIssuer(o.ref, r))) continue;
      if (sameIssuer(r, ctx.trusted)) out.push({ ref: r, snap: ctx.tSnap });
      else if (await isLinked(r, ctx.trusted, deps))
        out.push({
          ref: r,
          snap: await read("snapshot", () => deps.chain.snapshot(r.chainId, r.registry)),
        });
    }
    ctx.labRegistries = out;
    return out;
  };
  /** A record of the lab's: in the record's own registry, else in another of the lab's. */
  const findRecord = async (hash: Hash) => {
    const own = await readRecord(snap, issuerId, hash);
    if (own !== undefined) return own;
    for (const { ref, snap: s } of (await labRegistries()).slice(1)) {
      const v = await readRecord(s, ref.issuerId, hash);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  const recordedAt = view.record.recordedAt;
  let history: HistoryEntry[] | undefined;

  // Each extended check is isolated: a read failure becomes a warning on that check alone.
  const run = async (id: string, fn: () => Promise<Check | Check[]>) => {
    try {
      const c = await fn();
      out.push(...(Array.isArray(c) ? c : [c]));
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      out.push({ id, outcome: "warn", detail: `could not be checked: ${e.message}` });
    }
  };

  await run("chain.finality", async () => {
    const finalized = await read("finalizedTimestamp", () => snap.finalizedTimestamp());
    return {
      id: "chain.finality",
      outcome: recordedAt <= finalized ? "pass" : "warn",
      values: { recordedAt, finalized },
    };
  });

  await run("time.issue", async () => {
    const [base, late] =
      ctx.kind === "coa"
        ? [(record as CoaRecord).report.issuedAt, th.lateRecordingSeconds]
        : [(record as IntakeRecord).receivedAt, th.lateIntakeSeconds];
    const delta = recordedAt - timestampToSeconds(base);
    const ok = delta >= -th.clockSkewSeconds && delta <= late;
    return { id: "time.issue", outcome: ok ? "pass" : "warn", values: { recordedAt, base, delta } };
  });

  if (ctx.kind === "coa") {
    const coa = record as CoaRecord;
    await run("intake.exists", async () => {
      const ref = coa.sample.intake?.recordHash;
      if (ref === undefined) {
        return [
          { id: "intake.exists", outcome: "warn", detail: "the record names no intake" },
          { id: "intake.batch", outcome: "skip" },
          { id: "intake.timing", outcome: "skip" },
        ];
      }
      const intake = await findRecord(ref);
      if (
        intake === undefined ||
        intake.record.kind !== KIND.Intake ||
        intake.effective === EFFECTIVE.Void
      ) {
        const why =
          intake === undefined
            ? "not found"
            : intake.record.kind !== KIND.Intake
              ? "wrong kind"
              : "void";
        return [
          {
            id: "intake.exists",
            outcome: "fail",
            detail: `intake ${why}`,
            values: { intake: ref },
          },
          { id: "intake.batch", outcome: "skip" },
          { id: "intake.timing", outcome: "skip" },
        ];
      }
      const checks: Check[] = [
        {
          id: "intake.exists",
          outcome: intake.effective === EFFECTIVE.Revoked ? "warn" : "pass",
          ...(intake.effective === EFFECTIVE.Revoked ? { detail: "the intake is revoked" } : {}),
          values: { intake: ref },
        },
        {
          id: "intake.batch",
          outcome: intake.record.batchRef === view.record.batchRef ? "pass" : "fail",
          values: { intake: intake.record.batchRef, coa: view.record.batchRef },
        },
      ];
      const receivedAt = coa.sample.receivedAt;
      const before = intake.record.recordedAt < recordedAt;
      const prompt =
        receivedAt === undefined ||
        intake.record.recordedAt - timestampToSeconds(receivedAt) <= th.lateIntakeSeconds;
      checks.push({
        id: "intake.timing",
        outcome: before && prompt ? "pass" : "warn",
        ...(before ? {} : { detail: "the intake was not recorded before the COA" }),
        values: {
          intakeRecordedAt: intake.record.recordedAt,
          coaRecordedAt: recordedAt,
          receivedAt,
        },
      });
      return checks;
    });
  }

  let verifiedRefs: Hash[] = [];
  // The batch authorities whose proofs were checked, for the lot's party list (state mode).
  let lotAuthorities: IssuerRef[] = [];
  await run("batch.proof", async () => {
    const tracking = record.sample.tracking;
    const onChainRef = view.record.batchRef;
    if (tracking === undefined) {
      return onChainRef === ZERO_HASH
        ? {
            id: "batch.proof",
            outcome: "skip",
            detail: "batch history is unavailable for this record",
          }
        : {
            id: "batch.proof",
            outcome: "fail",
            detail: "no tracking key, but a batch reference on-chain",
          };
    }
    // The BLS code is loaded only for a record that has a batch to prove (plan P5.5).
    const { verifyBatchProof } = await import("./batch-ref.ts");
    const proofs = acceptedBatchProofs(ctx.bundle.batch?.proofs ?? [], record.issuer, policy);
    const authorities: IssuerRef[] = policy.acceptsBatchAuthority(record.issuer, record.issuer)
      ? [record.issuer]
      : [];
    for (const p of proofs)
      if (!authorities.some((a) => sameIssuer(a, p.authority))) authorities.push(p.authority);
    const problems: string[] = [];
    let lost = false;
    for (const authority of authorities) {
      const md = await metadataFor(authority, ctx, deps);
      if (md === undefined) {
        problems.push(`no verified issuer metadata for authority ${authority.issuerId}`);
        continue;
      }
      if (md.vrfKeys.length === 0)
        problems.push(`authority ${authority.issuerId} publishes no VRF key`);
      for (const key of md.vrfKeys) {
        const proof = proofs.find(
          (p: BatchProof) => sameIssuer(p.authority, authority) && p.keyId === key.id,
        );
        if (key.status === "lost") lost = true;
        if (proof === undefined) {
          if (key.status !== "lost") problems.push(`missing proof for key ${key.id}`);
          continue;
        }
        const v = verifyBatchProof(key.publicKey, tracking, proof.sigma);
        if (v.ok) verifiedRefs.push(v.batchRef);
        else if (key.status !== "lost") problems.push(`proof for key ${key.id}: ${v.reason}`);
      }
    }
    verifiedRefs = [...new Set(verifiedRefs)];
    if (!verifiedRefs.includes(onChainRef))
      problems.push("no verified proof matches the on-chain batch reference");
    if (problems.length > 0) {
      verifiedRefs = [];
      return {
        id: "batch.proof",
        outcome: "fail",
        detail: problems.join("; "),
        values: { onChainRef },
      };
    }
    lotAuthorities = authorities;
    return {
      id: "batch.proof",
      outcome: lost ? "warn" : "pass",
      ...(lost ? { detail: "the issuer has declared a VRF key lost; history may be split" } : {}),
      values: { onChainRef, verifiedRefs },
    };
  });

  await run("batch.history", async () => {
    if (verifiedRefs.length === 0) return { id: "batch.history", outcome: "skip" };
    const across = trust.batchAcrossIssuers === true && snap.batchIssuers !== undefined;
    // Each record once, with its issuer: the lab's, on each of its registries (6.5), or in state
    // mode every lab's (14.1).
    const found = new Map<string, { s: RegistrySnapshot; issuer: number; hash: Hash }>();
    for (const { ref: reg, snap: s } of across ? [{ ref: ctx.at, snap }] : await labRegistries()) {
      for (const ref of verifiedRefs) {
        const issuers = across
          ? await read("batchIssuers", () =>
              (s.batchIssuers as (b: Hash) => Promise<number[]>)(ref),
            )
          : [reg.issuerId];
        for (const id of issuers) {
          for (const h of await read("batchRecords", () => s.batchRecords(id, ref)))
            found.set(`${reg.chainId}:${reg.registry}:${id}:${h}`, { s, issuer: id, hash: h });
        }
      }
    }
    history = [];
    for (const { s, issuer: id, hash: h } of found.values()) {
      const v = await readRecord(s, id, h);
      const status = v === undefined ? "none" : (STATUS_NAMES[v.effective] ?? "none");
      // A void record stays in the history (7.3), with when its key stopped being the lab's.
      const voidFrom =
        v !== undefined && status === "void"
          ? (await read("getSigner", () => s.getSigner(id, v.record.signer))).invalidFrom
          : undefined;
      history.push({
        recordHash: h,
        kind: v?.record.kind ?? KIND.None,
        purpose: v?.record.purpose ?? 0,
        recordedAt: v?.record.recordedAt ?? 0,
        status,
        ...(voidFrom === undefined ? {} : { voidFrom }),
        ...(across ? { issuerId: id } : {}),
      });
    }
    history.sort((a, b) => a.recordedAt - b.recordedAt);
    return { id: "batch.history", outcome: "pass", values: { count: history.length } };
  });

  // State mode, when the verifier can fetch a lot authority's list of parties: who recorded under
  // the lot without being one of them. Emitted only then, so no other result changes.
  if (trust.batchAcrossIssuers === true && deps.lotParties !== undefined) {
    const lotParties = deps.lotParties.bind(deps);
    await run("batch.parties", async () => {
      if (history === undefined || verifiedRefs.length === 0)
        return { id: "batch.parties", outcome: "skip" };
      const hist = history;
      let refused: string | undefined;
      let unreachable = false;
      for (const authority of lotAuthorities) {
        if (authority.chainId !== ctx.at.chainId || authority.registry !== ctx.at.registry)
          continue;
        for (const ref of verifiedRefs) {
          // A list is an extra: a fetcher that fails is a list not published, never a lost verdict.
          let raw: unknown;
          try {
            raw = await lotParties(authority, ref);
          } catch {
            unreachable = true;
            continue;
          }
          if (raw === undefined) continue;
          const doc = validateDocument(LotPartiesSchema, raw);
          if (
            !doc.ok ||
            !sameIssuer(doc.value.authority, authority) ||
            doc.value.batchRef.toLowerCase() !== ref
          ) {
            refused = "the list the authority serves is not a list for this lot";
            continue;
          }
          // Believed only if the authority recorded it, and has not revoked it.
          const hash = computeRecordHash(doc.value);
          const recorded = hist.find(
            (e) =>
              e.recordHash === hash &&
              e.kind === KIND.Statement &&
              e.status === "active" &&
              e.issuerId === authority.issuerId,
          );
          if (recorded === undefined) {
            refused = "the list the authority serves is not one it has recorded, or it was revoked";
            continue;
          }
          const parties = new Set(
            doc.value.parties
              .filter((p) => p.chainId === ctx.at.chainId && p.registry === ctx.at.registry)
              .map((p) => p.issuerId),
          );
          const outsiders = new Set<number>();
          for (const e of hist) {
            if (e.issuerId === undefined) continue;
            e.party = e.issuerId === authority.issuerId || parties.has(e.issuerId);
            if (!e.party) outsiders.add(e.issuerId);
          }
          return outsiders.size === 0
            ? { id: "batch.parties", outcome: "pass", values: { parties: parties.size } }
            : {
                id: "batch.parties",
                outcome: "warn",
                detail: `issuer ${[...outsiders].sort((a, b) => a - b).join(", ")} recorded under this lot but ${outsiders.size === 1 ? "is" : "are"} not named by the lot authority as ${outsiders.size === 1 ? "a party" : "parties"}`,
                values: { outsiders: [...outsiders].sort((a, b) => a - b) },
              };
        }
      }
      return refused === undefined
        ? {
            id: "batch.parties",
            outcome: "skip",
            detail: unreachable
              ? "the lot authority's list of parties could not be fetched"
              : "the lot authority has published no list of parties",
          }
        : { id: "batch.parties", outcome: "fail", detail: refused };
    });
  }

  // State mode, when the verifier can fetch a regulator's list of licensed labs: whether the record's
  // issuer is on it. Emitted only then, so no other result changes. It says who is licensed now.
  if ((trust.regulators?.length ?? 0) > 0 && deps.licensedLabs !== undefined) {
    const licensedLabs = deps.licensedLabs.bind(deps);
    await run("issuer.licensed", async () => {
      let refused: string | undefined;
      let unreachable = false;
      for (const regulator of trust.regulators ?? []) {
        if (regulator.chainId !== ctx.at.chainId || regulator.registry !== ctx.at.registry)
          continue;
        // A list is an extra: a fetcher that fails is a list not published, never a lost verdict.
        let raw: unknown;
        try {
          raw = await licensedLabs(regulator);
        } catch {
          unreachable = true;
          continue;
        }
        if (raw === undefined) continue;
        const believed = await believeLicensedLabs(snap, regulator, raw);
        if (!believed.ok) {
          refused = believed.reason;
          continue;
        }
        const licensed = believed.labs.some(
          (l) =>
            l.chainId === ctx.at.chainId &&
            l.registry === ctx.at.registry &&
            l.issuerId === issuerId,
        );
        return licensed
          ? { id: "issuer.licensed", outcome: "pass", values: { regulator: regulator.issuerId } }
          : {
              id: "issuer.licensed",
              outcome: "warn",
              detail: "the regulator's list of licensed labs does not name this issuer",
              values: { regulator: regulator.issuerId },
            };
      }
      return refused === undefined
        ? {
            id: "issuer.licensed",
            outcome: "skip",
            detail: unreachable
              ? "the regulator's list of licensed labs could not be fetched"
              : "the regulator has published no list of licensed labs",
          }
        : { id: "issuer.licensed", outcome: "fail", detail: refused };
    });
  }

  // When the verifier knows brands and can fetch what they say of a COA: which brands acknowledge
  // it, and for which lot and product (14.2). Emitted only then, so no other result changes. It
  // is the brand's word that this COA is for its lot, not proof about the product in a hand.
  if (ctx.kind === "coa" && (trust.brands?.length ?? 0) > 0 && deps.brandAck !== undefined) {
    const brandAck = deps.brandAck.bind(deps);
    await run("brand.ack", async () => {
      const acks: { brand: number; lot: string; product: string }[] = [];
      let refused: string | undefined;
      let unreachable = false;
      for (const brand of trust.brands ?? []) {
        if (brand.chainId !== ctx.at.chainId || brand.registry !== ctx.at.registry) continue;
        let raw: unknown;
        try {
          raw = await brandAck(brand, ctx.recordHash);
        } catch {
          unreachable = true;
          continue;
        }
        if (raw === undefined) continue;
        const doc = validateDocument(BrandAckSchema, raw);
        if (
          !doc.ok ||
          !sameIssuer(doc.value.brand, brand) ||
          doc.value.coa.recordHash !== ctx.recordHash ||
          !sameIssuer(doc.value.coa.issuer, ctx.at)
        ) {
          refused = "the acknowledgment the brand serves is not one for this COA";
          continue;
        }
        if (!(await statementIsActive(snap, brand.issuerId, brandAckHash(doc.value)))) {
          refused = "the acknowledgment the brand serves is not one it recorded, or it was revoked";
          continue;
        }
        acks.push({ brand: brand.issuerId, lot: doc.value.lot, product: doc.value.product });
      }
      if (acks.length > 0) return { id: "brand.ack", outcome: "pass", values: { acks } };
      if (refused !== undefined) return { id: "brand.ack", outcome: "fail", detail: refused };
      return {
        id: "brand.ack",
        outcome: "skip",
        detail: unreachable
          ? "a brand's acknowledgment could not be fetched"
          : "no brand has acknowledged this COA",
      };
    });
  }

  // When the verifier can fetch the issuer's transparency report for the COA's month: whether this
  // COA was counted in it, and as what (14.3). Emitted only then, so no other result changes.
  if (ctx.kind === "coa" && deps.transparency !== undefined) {
    const transparency = deps.transparency.bind(deps);
    await run("transparency.counted", async () => {
      const period = periodOf(recordedAt);
      const end = periodBounds(period)?.to ?? 0;
      if (deps.now() < end)
        return {
          id: "transparency.counted",
          outcome: "skip",
          detail: "the month is not over, so its transparency report is not due",
        };
      let got: Awaited<ReturnType<typeof transparency>>;
      try {
        got = await transparency(ctx.at, period, ctx.recordHash);
      } catch {
        return {
          id: "transparency.counted",
          outcome: "skip",
          detail: "the issuer's transparency report could not be fetched",
        };
      }
      if (got?.report === undefined)
        return {
          id: "transparency.counted",
          outcome: "skip",
          detail: "the issuer has published no transparency report for this month",
        };
      const report = validateDocument(TransparencyReportSchema, got.report);
      if (
        !report.ok ||
        report.value.period !== period ||
        !sameIssuer(report.value.issuer, ctx.at)
      ) {
        return {
          id: "transparency.counted",
          outcome: "fail",
          detail: "the report served is not this issuer's report for the month",
        };
      }
      // Believed only if the issuer recorded it, and has not revoked it.
      if (!(await statementIsActive(snap, issuerId, transparencyReportHash(report.value)))) {
        return {
          id: "transparency.counted",
          outcome: "fail",
          detail: "the report served is not one the issuer recorded, or it was revoked",
        };
      }
      if (got.proof === undefined)
        return {
          id: "transparency.counted",
          outcome: "warn",
          detail: "this COA is not counted in the issuer's transparency report for its month",
          values: { period, counted: false },
        };
      const proof = validateDocument(TransparencyProofSchema, got.proof);
      if (
        !proof.ok ||
        proof.value.period !== period ||
        proof.value.leaf.recordHash !== ctx.recordHash ||
        proof.value.root !== report.value.commitment.root ||
        proof.value.size !== report.value.commitment.leaves ||
        !verifyTransparencyProof(proof.value)
      ) {
        return {
          id: "transparency.counted",
          outcome: "fail",
          detail: "the proof served does not lead from this COA to the report's recorded root",
          values: { period },
        };
      }
      // Counted as what it is: its flags, from the record the holder has.
      const mine = canonicalize(outcomeFlags(record as CoaRecord));
      return mine === canonicalize(proof.value.leaf.flags)
        ? { id: "transparency.counted", outcome: "pass", values: { period } }
        : {
            id: "transparency.counted",
            outcome: "warn",
            detail: "the report counts this COA as something other than what its record says",
            values: { period, counted: true },
          };
    });
  }

  if (ctx.kind === "coa") {
    await run("results.consistency", async () => {
      const c = checkResultsConsistency(record as CoaRecord);
      if (c.ran === 0) return { id: "results.consistency", outcome: "skip" };
      return c.issues.length === 0
        ? { id: "results.consistency", outcome: "pass" }
        : { id: "results.consistency", outcome: "warn", detail: c.issues.join("; ") };
    });
  }

  const evidenceProofs = input.mode === "file" ? undefined : input.evidenceProofs;
  await run("evidence.inclusion", async () => {
    if (evidenceProofs === undefined || evidenceProofs.length === 0) {
      return { id: "evidence.inclusion", outcome: "skip" };
    }
    const listed = new Set(
      ctx.kind === "coa" ? ((record as CoaRecord).evidence ?? []).map((e) => e.leaf) : [],
    );
    const problems: string[] = [];
    const late: string[] = [];
    for (const [i, raw] of evidenceProofs.entries()) {
      const p = validateDocument(EvidenceProofSchema, raw);
      if (!p.ok) {
        problems.push(`proof ${i}: ${p.issues[0]}`);
        continue;
      }
      if (!listed.has(p.value.leafHash))
        problems.push(`proof ${i}: leaf is not listed in record.evidence`);
      const v = verifyEvidenceProof(p.value);
      if (!v.ok) problems.push(`proof ${i}: ${v.reason}`);
      const root = await findRecord(p.value.root);
      if (
        root === undefined ||
        root.record.kind !== KIND.EvidenceRoot ||
        root.effective === EFFECTIVE.Void
      ) {
        problems.push(`proof ${i}: root is not recorded as an evidence root`);
      } else if (root.record.recordedAt > recordedAt) {
        late.push(`proof ${i}: root recorded after the COA`);
      }
    }
    if (problems.length > 0)
      return { id: "evidence.inclusion", outcome: "fail", detail: problems.join("; ") };
    return late.length > 0
      ? { id: "evidence.inclusion", outcome: "warn", detail: late.join("; ") }
      : { id: "evidence.inclusion", outcome: "pass", values: { count: evidenceProofs.length } };
  });

  await run("seal.inclusion", async () => {
    const sealers = trust.sealers ?? (await defaultSealers(ctx, deps));
    const accepted = (ctx.bundle.seals ?? []).filter((p) =>
      sealers.some((s) =>
        sameIssuer(s, {
          chainId: p.anchor.chainId,
          registry: p.anchor.registry,
          issuerId: p.anchor.issuerId,
        }),
      ),
    );
    if (accepted.length === 0) {
      return deps.now() - recordedAt > th.sealGraceSeconds
        ? {
            id: "seal.inclusion",
            outcome: "warn",
            detail: "the record is over 48 hours old and has no seal",
          }
        : { id: "seal.inclusion", outcome: "skip" };
    }
    const problems: string[] = [];
    const sealedAt: number[] = [];
    for (const [i, p] of accepted.entries()) {
      const c = checkSealProof(p, {
        issuer: record.issuer,
        recordHash: ctx.recordHash,
        onChain: view.record,
      });
      if (!c.ok) {
        problems.push(`seal ${i}: ${c.reason}`);
        continue;
      }
      const sealSnap = await read("snapshot", () =>
        deps.chain.snapshot(p.anchor.chainId, p.anchor.registry),
      );
      const v = await readRecord(sealSnap, p.anchor.issuerId, computeRecordHash(p.seal));
      if (v === undefined || v.record.kind !== KIND.Seal || v.effective === EFFECTIVE.Void) {
        problems.push(`seal ${i}: the seal document is not recorded as a seal by the sealer`);
      } else {
        sealedAt.push(v.record.recordedAt);
      }
    }
    if (problems.length > 0)
      return { id: "seal.inclusion", outcome: "fail", detail: problems.join("; ") };
    return {
      id: "seal.inclusion",
      outcome: "pass",
      values: { recordedAt, sealedAt: Math.min(...sealedAt) },
    };
  });

  if (!trust.resolvedFromDomain) {
    await run("issuer.binding", async () => {
      const b = ctx.binding ?? (await bindingCheck(trust, ctx.baseUrl, ctx.tSnap, deps));
      ctx.binding = b;
      return bindingToCheck(b, false);
    });
  }

  return history === undefined ? { extended: out } : { extended: out, history };
}

/** Sealers named by the issuer's verified metadata: its registries with role "seal". */
async function defaultSealers(ctx: Context, deps: VerifyDeps): Promise<IssuerRef[]> {
  const md = await metadataFor(ctx.record.issuer, ctx, deps);
  return (md?.registries ?? [])
    .filter((r) => r.role === "seal")
    .map((r) => ({ chainId: r.chainId, registry: r.address, issuerId: r.issuerId }));
}

/**
 * The issuer metadata to use for an authority's VRF keys: for the record's own issuer, the
 * bundle's document or the one the binding check fetched, whichever hashes to the on-chain
 * metadataHash; for another authority, the injected lookup.
 */
async function metadataFor(
  authority: IssuerRef,
  ctx: Context,
  deps: VerifyDeps,
): Promise<IssuerMetadata | undefined> {
  // The lab's own, whichever of its registries the record is in: verified against the trusted
  // issuer's on-chain metadataHash (6.5).
  if (!sameIssuer(authority, ctx.record.issuer) && !sameIssuer(authority, ctx.trusted))
    return deps.authorityMetadata?.(authority);
  const info = await read("getIssuer", () => ctx.tSnap.getIssuer(ctx.trusted.issuerId));
  if (info === undefined) return undefined;
  if (computeRecordHash(ctx.bundle.issuerMetadata) === info.metadataHash)
    return ctx.bundle.issuerMetadata;
  // Not the bundle's: the document on the verification host, if it is the one on record (6.7).
  if (ctx.binding === undefined && ctx.bindingLater !== undefined)
    ctx.binding = await ctx.bindingLater();
  const fetched = ctx.binding?.state === "pass" ? ctx.binding.document : undefined;
  return fetched !== undefined && computeRecordHash(fetched) === info.metadataHash
    ? fetched
    : undefined;
}

/** Core checks, then extended checks when the verdict allows. */
export async function verify(
  input: VerifyInput,
  trust: TrustConfig,
  deps: VerifyDeps,
): Promise<VerificationResult> {
  const core = await verifyCore(input, trust, deps);
  const { context: _context, ...result } = core;
  if (core.context === undefined) return result;
  const ext = await verifyExtended(core, input, trust, deps);
  return { ...result, extended: ext.extended, ...(ext.history ? { history: ext.history } : {}) };
}
