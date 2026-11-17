// The audit package (spec 9.5, 9.7, scenario S7). A lab gives an auditor one zip of bundles, the
// COA files, evidence proofs, and a run of its audit log; this checks all of it against the chain,
// with nothing taken on trust from the lab:
//
// - the manifest lists every file with its SHA-256, and nothing else is in the package;
// - issuer.json is the document whose hash the issuer's registration names;
// - each COA and intake bundle passes verify() (6.7), a COA's evidence proofs included;
// - each evidence proof leads to a root recorded on-chain as an evidence root: the time the
//   listed files are proven to have existed, unchanged;
// - each run of the audit log is a whole hash chain (9.7) whose last entry is the one an hourly
//   checkpoint in the package committed (9.3), so no entry in it can have been rewritten since.
//
// Re-hashing the lab's raw data against the evidence manifests needs the files themselves, so it
// is the CLI's (`coa-verify audit --files`), not this module's.
import { z } from "zod";
import { parseJsonBytes } from "./canonical-json.ts";
import { recordHash, sha256Hex } from "./hash.ts";
import { verifyEvidenceProof } from "./merkle.ts";
import { EFFECTIVE, KIND } from "./registry.ts";
import { type Hash, HashSchema, TimestampSchema, timestampFromSeconds } from "./scalars.ts";
import {
  compareCodePoints,
  type EvidenceProof,
  EvidenceProofSchema,
  type IssuerRef,
  IssuerRefSchema,
  isManifestPath,
} from "./schemas.ts";
import { sameIssuer } from "./trust-policy.ts";
import { utf8DecodeStrict } from "./utf8.ts";
import {
  type TrustConfig,
  type Verdict,
  type VerificationResult,
  type VerifyDeps,
  verify,
} from "./verify.ts";

// ---------------------------------------------------------------- the audit log (9.7)

export const AUDIT_GENESIS: Hash = "0".repeat(64);

export const AuditLogEntrySchema = z.strictObject({
  seq: z.number().int().min(1),
  at: TimestampSchema,
  actor: z.string(),
  action: z.string(),
  subject: z.string(),
  data: z.record(z.string(), z.unknown()),
  prevHash: HashSchema,
  hash: HashSchema,
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

/** `SHA-256(JCS({ seq, at, actor, action, subject, data, prevHash }))` (9.7). */
export function auditEntryHash(e: Omit<AuditLogEntry, "hash">): Hash {
  return recordHash({
    seq: e.seq,
    at: e.at,
    actor: e.actor,
    action: e.action,
    subject: e.subject,
    data: e.data,
    prevHash: e.prevHash,
  });
}

// ---------------------------------------------------------------- the package (9.5)

export const AuditPackageManifestSchema = z.strictObject({
  type: z.literal("audit-package"),
  v: z.literal(1),
  createdAt: TimestampSchema,
  issuer: IssuerRefSchema,
  files: z.array(
    z.strictObject({
      path: z.string().refine(isManifestPath, "invalid path"),
      sha256: HashSchema,
    }),
  ),
});
export type AuditPackageManifest = z.infer<typeof AuditPackageManifestSchema>;

export type AuditOutcome = "pass" | "warn" | "fail";

export interface AuditItem {
  path: string;
  outcome: AuditOutcome;
  detail?: string;
  /** When the chain recorded what proves it. */
  recordedAt?: string;
}

export interface AuditPackageReport {
  /** VALID: everything checks, perhaps with warnings; ERROR: the chain could not be read. */
  verdict: "VALID" | "INVALID" | "ERROR";
  createdAt?: string;
  issuer?: IssuerRef;
  manifest: AuditItem;
  issuerDocument: AuditItem;
  coas: (AuditItem & { coaId: string; result: VerificationResult })[];
  intakes: (AuditItem & { intakeId: string; result: VerificationResult })[];
  evidence: (AuditItem & { leafHash: string; kind?: string; proof?: EvidenceProof })[];
  auditLog: (AuditItem & { first: number; last: number; checkpoint?: string })[];
  error?: string;
}

class ChainUnreadable extends Error {}

const AUDIT_FILE = /^audit-log\/([1-9][0-9]*)-([1-9][0-9]*)\.jsonl$/;
const CHECKPOINT_PATH = /^audit-log\/([1-9][0-9]*)-([1-9][0-9]*)$/;

function parse(bytes: Uint8Array | undefined): unknown {
  if (bytes === undefined) return undefined;
  try {
    return parseJsonBytes(bytes);
  } catch {
    return undefined;
  }
}

function outcomeOf(v: Verdict): AuditOutcome | "error" {
  if (v === "VALID") return "pass";
  if (v === "VALID_SUPERSEDED" || v === "REVOKED" || v === "PENDING") return "warn";
  if (v === "ERROR") return "error";
  return "fail";
}

/** Verify an audit package, given as its files by path. */
export async function verifyAuditPackage(
  files: ReadonlyMap<string, Uint8Array>,
  trust: TrustConfig,
  deps: VerifyDeps,
): Promise<AuditPackageReport> {
  const report: AuditPackageReport = {
    verdict: "VALID",
    manifest: { path: "manifest.json", outcome: "pass" },
    issuerDocument: { path: "issuer.json", outcome: "pass" },
    coas: [],
    intakes: [],
    evidence: [],
    auditLog: [],
  };
  const done = () => {
    const items: AuditItem[] = [
      report.manifest,
      report.issuerDocument,
      ...report.coas,
      ...report.intakes,
      ...report.evidence,
      ...report.auditLog,
    ];
    if (report.error !== undefined) report.verdict = "ERROR";
    else if (items.some((i) => i.outcome === "fail")) report.verdict = "INVALID";
    return report;
  };

  // The manifest: every file listed, with its hash, and nothing unlisted.
  const m = AuditPackageManifestSchema.safeParse(parse(files.get("manifest.json")));
  if (!m.success) {
    report.manifest = {
      path: "manifest.json",
      outcome: "fail",
      detail: files.has("manifest.json")
        ? "manifest.json is not an audit-package manifest"
        : "no manifest.json: this is not an audit package",
    };
    return done();
  }
  const manifest = m.data;
  report.createdAt = manifest.createdAt;
  report.issuer = manifest.issuer;
  const problems: string[] = [];
  if (!sameIssuer(manifest.issuer, trust.issuer)) {
    problems.push("the manifest names another issuer than the one being checked");
  }
  const listed = new Set<string>();
  for (const f of manifest.files) {
    if (listed.has(f.path)) problems.push(`${f.path}: listed twice`);
    listed.add(f.path);
    const bytes = files.get(f.path);
    if (bytes === undefined) problems.push(`${f.path}: is listed but missing`);
    else if (sha256Hex(bytes) !== f.sha256) problems.push(`${f.path}: its SHA-256 does not match`);
  }
  for (const path of [...files.keys()].sort(compareCodePoints)) {
    if (path !== "manifest.json" && !listed.has(path)) {
      problems.push(`${path}: not listed in the manifest`);
    }
  }
  if (problems.length > 0) {
    report.manifest = { path: "manifest.json", outcome: "fail", detail: problems.join("; ") };
  }

  try {
    let snap: Awaited<ReturnType<VerifyDeps["chain"]["snapshot"]>>;
    try {
      snap = await deps.chain.snapshot(trust.issuer.chainId, trust.issuer.registry);
    } catch (e) {
      throw new ChainUnreadable((e as Error).message);
    }
    const chainRead = async <T>(f: () => Promise<T>): Promise<T> => {
      try {
        return await f();
      } catch (e) {
        throw new ChainUnreadable((e as Error).message);
      }
    };

    // The issuer document the registration names (6.5).
    const doc = parse(files.get("issuer.json"));
    if (doc === undefined) {
      report.issuerDocument = { path: "issuer.json", outcome: "fail", detail: "no issuer.json" };
    } else {
      const info = await chainRead(() => snap.getIssuer(trust.issuer.issuerId));
      if (info === undefined || info.metadataHash !== recordHash(doc)) {
        report.issuerDocument = {
          path: "issuer.json",
          outcome: "fail",
          detail: "not the issuer metadata document whose hash the chain holds",
        };
      }
    }

    // Evidence proofs: each to a root recorded as an evidence root under the issuer.
    const proofs = new Map<string, EvidenceProof>();
    const sorted = [...files.keys()].sort(compareCodePoints);
    for (const path of sorted.filter((p) => /^evidence\/[^/]+\.json$/.test(p))) {
      const named = path.slice("evidence/".length, -".json".length);
      const p = EvidenceProofSchema.safeParse(parse(files.get(path)));
      if (!p.success) {
        report.evidence.push({
          path,
          leafHash: named,
          outcome: "fail",
          detail: "not an evidence proof",
        });
        continue;
      }
      const proof = p.data;
      const item: AuditPackageReport["evidence"][number] = {
        path,
        leafHash: proof.leafHash,
        kind: proof.leaf.kind,
        proof,
        outcome: "pass",
      };
      const why: string[] = [];
      if (named !== proof.leafHash) why.push("the file name is not its leaf hash");
      if (!sameIssuer(proof.leaf.issuer, trust.issuer)) why.push("the leaf names another issuer");
      const v = verifyEvidenceProof(proof);
      if (!v.ok) why.push(v.reason);
      const root = await chainRead(() => snap.getRecord(trust.issuer.issuerId, proof.root));
      if (
        root === undefined ||
        root.record.kind !== KIND.EvidenceRoot ||
        root.effective === EFFECTIVE.Void
      ) {
        why.push("its root is not recorded as an evidence root under this issuer");
      } else {
        item.recordedAt = timestampFromSeconds(root.record.recordedAt);
      }
      if (why.length > 0) {
        item.outcome = "fail";
        item.detail = why.join("; ");
      } else {
        proofs.set(proof.leafHash, proof);
      }
      report.evidence.push(item);
    }

    // Bundles, each verified as a verifier would (6.7).
    const folders = (prefix: string) => [
      ...new Set(sorted.filter((p) => p.startsWith(prefix)).map((p) => p.split("/")[1] as string)),
    ];
    for (const coaId of folders("coas/")) {
      const path = `coas/${coaId}/bundle.json`;
      const bundle = parse(files.get(path));
      const others = sorted.filter((p) => p.startsWith(`coas/${coaId}/`) && p !== path);
      const file = others.length === 1 ? files.get(others[0] as string) : undefined;
      const listedLeaves = (
        (bundle as { record?: { evidence?: { leaf?: unknown }[] } } | undefined)?.record
          ?.evidence ?? []
      ).map((e) => e.leaf);
      const evidenceProofs = listedLeaves.flatMap((h) => {
        const p = typeof h === "string" ? proofs.get(h) : undefined;
        return p === undefined ? [] : [p];
      });
      const result = await verify(
        {
          mode: "bundle",
          bundle,
          ...(file ? { file } : {}),
          ...(evidenceProofs.length > 0 ? { evidenceProofs } : {}),
        },
        trust,
        deps,
      );
      const o = outcomeOf(result.verdict);
      if (o === "error") throw new ChainUnreadable(result.error ?? "the chain could not be read");
      const named = (bundle as { record?: { coaId?: unknown } } | undefined)?.record?.coaId;
      const item: AuditPackageReport["coas"][number] = { path, coaId, outcome: o, result };
      if (named !== coaId) {
        item.outcome = "fail";
        item.detail = "the folder is not named for the COA in its bundle";
      } else if (o !== "pass") {
        item.detail = result.verdict;
      }
      report.coas.push(item);
    }
    for (const intakeId of folders("intakes/")) {
      const path = `intakes/${intakeId}/bundle.json`;
      const bundle = parse(files.get(path));
      const result = await verify({ mode: "bundle", bundle }, trust, deps);
      const o = outcomeOf(result.verdict);
      if (o === "error") throw new ChainUnreadable(result.error ?? "the chain could not be read");
      const named = (bundle as { record?: { intakeId?: unknown } } | undefined)?.record?.intakeId;
      const item: AuditPackageReport["intakes"][number] = { path, intakeId, outcome: o, result };
      if (named !== intakeId) {
        item.outcome = "fail";
        item.detail = "the folder is not named for the intake in its bundle";
      } else if (o !== "pass") {
        item.detail = result.verdict;
      }
      report.intakes.push(item);
    }

    // Runs of the audit log, each held to the checkpoints in the package.
    const checkpoints = [...proofs.values()].flatMap((p) => {
      if (p.leaf.kind !== "audit-log") return [];
      const entry = p.leaf.manifest[0];
      const c = entry ? CHECKPOINT_PATH.exec(entry.path) : null;
      return c
        ? [{ last: Number(c[2]), sha256: entry?.sha256 as string, leafHash: p.leafHash }]
        : [];
    });
    const recordedAt = new Map(report.evidence.map((e) => [e.leafHash, e.recordedAt]));
    for (const path of sorted.filter((p) => p.startsWith("audit-log/"))) {
      report.auditLog.push(
        checkLogRun(path, files.get(path) as Uint8Array, checkpoints, recordedAt),
      );
    }
  } catch (e) {
    if (!(e instanceof ChainUnreadable)) throw e;
    report.error = `the chain could not be read: ${e.message}`;
  }
  return done();
}

function checkLogRun(
  path: string,
  bytes: Uint8Array,
  checkpoints: { last: number; sha256: string; leafHash: string }[],
  recordedAt: Map<string, string | undefined>,
): AuditPackageReport["auditLog"][number] {
  const name = AUDIT_FILE.exec(path);
  const first = name ? Number(name[1]) : 0;
  const last = name ? Number(name[2]) : 0;
  const fail = (detail: string) => ({ path, first, last, outcome: "fail" as const, detail });
  if (!name || first > last) return fail("not named audit-log/<first>-<last>.jsonl");
  let text: string;
  try {
    text = utf8DecodeStrict(bytes);
  } catch {
    return fail("not UTF-8 text");
  }
  const lines = text.split("\n").filter((l) => l !== "");
  const entries: AuditLogEntry[] = [];
  for (const [i, line] of lines.entries()) {
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      return fail(`line ${i + 1}: not JSON`);
    }
    const e = AuditLogEntrySchema.safeParse(v);
    if (!e.success) return fail(`line ${i + 1}: not an audit-log entry`);
    entries.push(e.data);
  }
  if (entries.length !== last - first + 1) {
    return fail(`holds ${entries.length} entries, not ${last - first + 1}`);
  }
  for (const [i, e] of entries.entries()) {
    const seq = first + i;
    if (e.seq !== seq) return fail(`entry ${seq} is missing: found ${e.seq} in its place`);
    const { hash, ...rest } = e;
    if (auditEntryHash(rest) !== hash) return fail(`entry ${seq}: its hash does not match`);
    const prev = i === 0 ? (seq === 1 ? AUDIT_GENESIS : undefined) : entries[i - 1]?.hash;
    if (prev !== undefined && e.prevHash !== prev) {
      return fail(`entry ${seq}: its previous hash does not match entry ${seq - 1}`);
    }
  }
  // Every checkpoint inside the run must agree with it; the run is covered if one ends it.
  let covering: { leafHash: string } | undefined;
  for (const c of checkpoints) {
    if (c.last < first || c.last > last) continue;
    if (entries[c.last - first]?.hash !== c.sha256) {
      return fail(`entry ${c.last} is not the one its checkpoint committed: the log was rewritten`);
    }
    if (c.last === last) covering = c;
  }
  if (covering === undefined) {
    return {
      path,
      first,
      last,
      outcome: "warn",
      detail: `no checkpoint in the package covers entry ${last}, so these entries are not yet tamper-evident`,
    };
  }
  const at = recordedAt.get(covering.leafHash);
  return {
    path,
    first,
    last,
    outcome: "pass",
    checkpoint: covering.leafHash,
    ...(at ? { recordedAt: at } : {}),
  };
}
