// COA drafts (spec 6.2.1, 9.1). A draft is the lab's part of the record. The service adds the
// envelope, the coaId, the file, the intake link, the revision, and the supersession, so that
// none of them can disagree with what it holds.
import {
  assertProfile,
  CoaRecordSchema,
  checkResultsConsistency,
  type DraftIssue,
  type DraftValidation,
  type IssuerRef,
  type JurisdictionProfile,
  normalizeTrackingId,
  ProtocolError,
  SupersedesSchema,
  type Tracking,
  validateDocument,
  validateDraft,
} from "@vcoa/core";
import type { z } from "zod";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A superseding draft's reason, kept until approval (6.2.4). */
export const SupersessionSchema = SupersedesSchema.omit({ recordHash: true, coaId: true });
export type Supersession = z.infer<typeof SupersessionSchema>;

/** Members the service sets. A draft that carries one is refused rather than overridden. */
const SERVICE_SET: readonly (readonly string[])[] = [
  ["type"],
  ["v"],
  ["nonce"],
  ["issuer"],
  ["coaId"],
  ["file"],
  ["report", "revision"],
  ["report", "supersedes"],
  ["sample", "intake"],
];

/** Why a value cannot be a draft at all. Incompleteness is not here: that is a finding. */
export function draftShapeIssues(draft: unknown): string[] {
  if (!isObj(draft)) return ["the draft must be a JSON object"];
  try {
    assertProfile(draft);
  } catch (e) {
    if (e instanceof ProtocolError) return [`the draft is outside the JSON profile: ${e.message}`];
    throw e;
  }
  const issues: string[] = [];
  for (const k of ["report", "sample"]) {
    if (draft[k] !== undefined && !isObj(draft[k])) issues.push(`${k} must be an object`);
  }
  for (const path of SERVICE_SET) {
    let cur: unknown = draft;
    for (const p of path) cur = isObj(cur) ? cur[p] : undefined;
    if (cur !== undefined) issues.push(`${path.join(".")} is set by the service`);
  }
  return issues;
}

/** What the service knows about a COA, beyond its draft. */
export interface CoaFacts {
  coaId: string;
  issuer: IssuerRef;
  /** `sourceSha256`: stamped mode's original, before the QR code was added (6.8). */
  file?: { name: string; size: number; sha256: string; sourceSha256?: string };
  intake?: { recordHash: string; state: string; tracking?: Tracking };
  supersedes?: { recordHash: string; coaId: string; revision: number; supersession: Supersession };
  /** Another live COA already carries this file, which the registry would refuse (7.4). */
  fileUsedBy?: string;
  /** The lab's evidence leaves the draft links (6.4, 9.1), by leaf hash: their kind and state. */
  evidence?: Record<string, { kind: string; onChain: boolean }>;
}

/** The leaf hashes a draft's `evidence` names, for looking them up. */
export function linkedLeaves(draft: Obj): string[] {
  const list = draft["evidence"];
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => (isObj(e) && typeof e["leaf"] === "string" ? [e["leaf"]] : []));
}

/** The record the draft would become, with `nonce` the one to freeze. */
export function buildRecord(draft: Obj, f: CoaFacts, nonce: string): Obj {
  const report = isObj(draft["report"]) ? draft["report"] : {};
  const sample = isObj(draft["sample"]) ? draft["sample"] : {};
  const s = f.supersedes;
  return {
    ...draft,
    type: "coa",
    v: 1,
    nonce,
    issuer: f.issuer,
    coaId: f.coaId,
    report: {
      ...report,
      revision: s ? s.revision + 1 : 0,
      ...(s ? { supersedes: { recordHash: s.recordHash, coaId: s.coaId, ...s.supersession } } : {}),
    },
    sample: { ...sample, ...(f.intake ? { intake: { recordHash: f.intake.recordHash } } : {}) },
    ...(f.file
      ? {
          file: {
            name: f.file.name,
            mediaType: "application/pdf",
            size: f.file.size,
            sha256: f.file.sha256,
            ...(f.file.sourceSha256 ? { sourceSha256: f.file.sourceSha256 } : {}),
          },
        }
      : {}),
  };
}

export interface Findings {
  /** Schema problems: approval needs none. */
  schema: string[];
  /** The jurisdiction profile (9.9): errors block submission, warnings do not. */
  profile: DraftValidation;
  /** The intake, the file, and supersession. */
  links: DraftIssue[];
  /** Arithmetic checks on the results (6.7 `results.consistency`). Informational. */
  consistency: string[];
}

/** The tracking key as compared between a COA and its intake; null when it cannot be read. */
function trackingKey(t: unknown): string | undefined | null {
  if (!isObj(t)) return undefined;
  try {
    const id = normalizeTrackingId(t["scheme"] as Tracking["scheme"], String(t["id"]));
    return JSON.stringify([t["scheme"], t["jurisdiction"], id]);
  } catch {
    return null;
  }
}

export function draftFindings(
  draft: Obj,
  f: CoaFacts,
  profile: JurisdictionProfile,
): { findings: Findings; ready: boolean } {
  const record = buildRecord(draft, f, "0".repeat(32));
  const checked = validateDocument(CoaRecordSchema, record);
  const byProfile = validateDraft(profile, record);
  const links: DraftIssue[] = [];
  const error = (path: string, message: string) => links.push({ path, message, severity: "error" });
  const warn = (path: string, message: string) =>
    links.push({ path, message, severity: "warning" });

  if (f.intake === undefined) {
    warn("sample.intake", "no intake is linked; the approver will have to give a reason");
  } else {
    if (f.intake.state === "failed") error("sample.intake", "the intake was never recorded");
    if (f.intake.state === "revoked") warn("sample.intake", "the intake is revoked");
    const mine = trackingKey((record["sample"] as Obj)["tracking"]);
    const theirs = trackingKey(f.intake.tracking);
    // An unreadable key is the profile check's to report.
    if (mine !== null && theirs !== null && mine !== theirs) {
      error(
        "sample.tracking",
        "the intake has a different tracking key, so the two would not share a batch reference",
      );
    }
  }
  // Spec 6.3, "Records with no tracking key". Where the profile requires one, its error says so.
  if ((record["sample"] as Obj)["tracking"] === undefined && !profile.trackingSchemes.required) {
    warn(
      "sample.tracking",
      "no tracking ID: readers will see that this COA's batch history is unavailable, so they cannot tell how many samples and COAs the lab recorded for the batch",
    );
  }
  if (f.fileUsedBy !== undefined) error("file", `this file is already on COA ${f.fileUsedBy}`);

  // Evidence behind the report (6.4): each leaf the lab's own, of the kind stated, and once. A
  // leaf whose batch is not on-chain yet would be recorded after the COA, which verifiers flag.
  const linked = Array.isArray(draft["evidence"]) ? draft["evidence"] : [];
  const seen = new Set<string>();
  for (const [i, e] of linked.entries()) {
    if (!isObj(e) || typeof e["leaf"] !== "string") continue; // the schema check reports it
    const leaf = e["leaf"];
    if (seen.has(leaf)) {
      error(`evidence.${i}.leaf`, "this leaf is linked twice");
      continue;
    }
    seen.add(leaf);
    const known = f.evidence?.[leaf];
    if (known === undefined) {
      error(`evidence.${i}.leaf`, "no evidence leaf with this fingerprint in this lab");
      continue;
    }
    if (e["kind"] !== known.kind) {
      error(`evidence.${i}.kind`, `the leaf is of kind ${known.kind}`);
    }
    if (!known.onChain) {
      warn(
        `evidence.${i}.leaf`,
        "this leaf's batch is not on the blockchain yet; if the COA is recorded first, verifiers will warn that the evidence was recorded after it",
      );
    }
  }

  const consistency = checked.ok ? checkResultsConsistency(checked.value).issues : [];
  const ready =
    checked.ok && byProfile.errors.length === 0 && links.every((l) => l.severity !== "error");
  return {
    findings: { schema: checked.ok ? [] : checked.issues, profile: byProfile, links, consistency },
    ready,
  };
}

/** A superseding draft starts as the record it replaces, without what the service sets. */
export function draftFromRecord(record: Obj): Obj {
  const {
    type: _t,
    v: _v,
    nonce: _n,
    issuer: _i,
    coaId: _c,
    file: _f,
    report,
    sample,
    ...rest
  } = record;
  const { revision: _r, supersedes: _s, ...reportRest } = (report ?? {}) as Obj;
  const { intake: _in, ...sampleRest } = (sample ?? {}) as Obj;
  return { ...rest, report: reportRest, sample: sampleRest };
}
