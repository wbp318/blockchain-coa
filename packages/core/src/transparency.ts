// Transparency reports (spec 14.3). Each month a lab publishes what it did: its COAs by purpose and
// result, pass and fail by panel, how flower potency fell, how many were retests and reissues.
// The report comes with a commitment: a Merkle tree (RFC 6962, as the evidence roots in 6.4) with
// one leaf for each COA the lab recorded that month, carrying the COA's record hash and its outcome
// flags, whose root the lab records as a `Statement`. So:
//   - nothing can be left out: the leaves must be as many as the COA records the chain shows for
//     the month, and each must be one of them (`auditTransparency`);
//   - a COA is counted as what it was: whoever holds a COA can recompute its flags from the record
//     and check them against its leaf, with an inclusion proof to the recorded root.
// The lab's figures come from the leaves, so the lab cannot publish a rate its leaves do not give.
// A report says what the lab recorded, not that its results were right.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { canonicalBytes, canonicalize } from "./canonical-json.ts";
import { purposeFromCode } from "./codes.ts";
import { recordHash } from "./hash.ts";
import { hashLeaf, MerkleTree, verifyInclusion } from "./merkle.ts";
import type { Hash } from "./scalars.ts";
import { HashSchema } from "./scalars.ts";
import {
  type CoaRecord,
  type IssuerRef,
  IssuerRefSchema,
  PANEL_CODES,
  PURPOSES,
} from "./schemas.ts";

/** What a leaf says about a COA: enough to count it, and for its holder to check it. */
export interface OutcomeFlags {
  /** The report's overall result. */
  result: "pass" | "fail" | "none";
  purpose: (typeof PURPOSES)[number];
  matrix: string;
  /** This COA supersedes an earlier one. */
  reissue: boolean;
  /** Each panel the COA carries and its status, in panel-code order. */
  panels: { code: string; status: "pass" | "fail" | "tested" | "not-tested" }[];
  /** Flower only: the band its total THC fell in (percent by mass). */
  thcBand?: string | undefined;
}

export interface TransparencyLeaf {
  recordHash: Hash;
  flags: OutcomeFlags;
}

/** Bands for the potency distribution, in percent total THC: lower bound inclusive. */
export const THC_BANDS = ["<10", "10-15", "15-20", "20-25", "25-30", "30+"] as const;

/** The band a total THC percentage falls in. Never rounds: 19.99 is in 15-20. */
export function thcBand(percent: number): string {
  if (percent < 10) return "<10";
  if (percent < 15) return "10-15";
  if (percent < 20) return "15-20";
  if (percent < 25) return "20-25";
  if (percent < 30) return "25-30";
  return "30+";
}

/** A COA's outcome flags, from its record alone: anyone holding the record gets the same. */
export function outcomeFlags(record: CoaRecord): OutcomeFlags {
  const panels: OutcomeFlags["panels"] = [];
  for (const code of PANEL_CODES) {
    const p = record.results.panels.find((x) => x.code === code);
    if (p !== undefined) panels.push({ code, status: p.status });
  }
  const flags: OutcomeFlags = {
    result: record.report.result,
    purpose: record.report.purpose,
    matrix: record.sample.matrix,
    reissue: record.report.supersedes !== undefined,
    panels,
  };
  const thc = record.results.summary?.totalThc;
  // Percent only: a figure in another unit is not banded rather than guessed at.
  if (record.sample.matrix === "flower" && thc !== undefined && thc.unit === "%") {
    const n = Number(thc.value);
    if (Number.isFinite(n) && n >= 0) flags.thcBand = thcBand(n);
  }
  return flags;
}

const leafData = (l: TransparencyLeaf): Uint8Array => canonicalBytes(l);

/** The leaves in a fixed order (by record hash), whatever order they were given in. */
export function sortLeaves(leaves: readonly TransparencyLeaf[]): TransparencyLeaf[] {
  return [...leaves].sort((a, b) => a.recordHash.localeCompare(b.recordHash));
}

/** The commitment's root: the RFC 6962 root over the leaves in order. */
export function transparencyRoot(leaves: readonly TransparencyLeaf[]): Hash {
  return bytesToHex(new MerkleTree(sortLeaves(leaves).map(leafData)).root);
}

export interface TransparencyReport {
  type: "transparency-report";
  v: 1;
  issuer: IssuerRef;
  /** The UTC month, `YYYY-MM`, by the block time of each COA's record. */
  period: string;
  counts: {
    coas: number;
    byPurpose: Record<string, number>;
    byResult: { pass: number; fail: number; none: number };
    retests: number;
    /** COAs that supersede an earlier one. */
    reissues: number;
  };
  /** Per panel, in panel-code order, how many COAs carried each status. */
  panels: { code: string; pass: number; fail: number; tested: number; notTested: number }[];
  /** Flower COAs with a total THC in percent, by band, in band order, none empty. */
  potency: { flower: number; bands: { band: string; count: number }[] };
  commitment: { leaves: number; root: Hash };
}

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The Unix times a UTC month begins and ends (the next month's start), or undefined. */
export function periodBounds(period: string): { from: number; to: number } | undefined {
  const m = PERIOD_RE.exec(period);
  if (m === null) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return { from: Date.UTC(y, mo - 1, 1) / 1000, to: Date.UTC(y, mo, 1) / 1000 };
}

/** The UTC month a Unix time falls in. */
export const periodOf = (t: number): string => new Date(t * 1000).toISOString().slice(0, 7);

/** The figures a set of leaves gives, which is all a lab may publish. */
export function figures(
  leaves: readonly TransparencyLeaf[],
): Omit<TransparencyReport, "type" | "v" | "issuer" | "period" | "commitment"> {
  const byPurpose: Record<string, number> = {};
  const byResult = { pass: 0, fail: 0, none: 0 };
  const panels = new Map<string, TransparencyReport["panels"][number]>();
  const bands: Record<string, number> = {};
  let flower = 0;
  let reissues = 0;
  for (const { flags } of leaves) {
    byPurpose[flags.purpose] = (byPurpose[flags.purpose] ?? 0) + 1;
    byResult[flags.result]++;
    if (flags.reissue) reissues++;
    for (const { code, status } of flags.panels) {
      const p = panels.get(code) ?? { code, pass: 0, fail: 0, tested: 0, notTested: 0 };
      if (status === "not-tested") p.notTested++;
      else p[status]++;
      panels.set(code, p);
    }
    if (flags.thcBand !== undefined) {
      flower++;
      bands[flags.thcBand] = (bands[flags.thcBand] ?? 0) + 1;
    }
  }
  return {
    counts: {
      coas: leaves.length,
      byPurpose: Object.fromEntries(
        Object.entries(byPurpose).sort(([a], [b]) => a.localeCompare(b)),
      ),
      byResult,
      retests: byPurpose["retest"] ?? 0,
      reissues,
    },
    panels: [...panels.values()].sort((a, b) => a.code.localeCompare(b.code)),
    potency: {
      flower,
      bands: THC_BANDS.filter((b) => bands[b] !== undefined).map((band) => ({
        band,
        count: bands[band] as number,
      })),
    },
  };
}

/** The report for a month, from its leaves: the figures and the commitment. At least one COA. */
export function transparencyReport(
  issuer: IssuerRef,
  period: string,
  leaves: readonly TransparencyLeaf[],
): TransparencyReport {
  if (periodBounds(period) === undefined) throw new Error(`a period is YYYY-MM, not ${period}`);
  const sorted = sortLeaves(leaves);
  return {
    type: "transparency-report",
    v: 1,
    issuer: {
      chainId: issuer.chainId,
      registry: issuer.registry.toLowerCase() as IssuerRef["registry"],
      issuerId: issuer.issuerId,
    },
    period,
    ...figures(sorted),
    commitment: { leaves: sorted.length, root: transparencyRoot(sorted) },
  };
}

/** The hash the lab records, with kind `Statement`, to vouch for the report. */
export const transparencyReportHash = (doc: TransparencyReport): Hash => recordHash(doc);

export const TransparencyReportSchema = z.strictObject({
  type: z.literal("transparency-report"),
  v: z.literal(1),
  issuer: IssuerRefSchema,
  period: z.string().regex(PERIOD_RE),
  counts: z.strictObject({
    coas: z.number().int().min(0),
    byPurpose: z.record(z.string(), z.number().int().min(0)),
    byResult: z.strictObject({
      pass: z.number().int().min(0),
      fail: z.number().int().min(0),
      none: z.number().int().min(0),
    }),
    retests: z.number().int().min(0),
    reissues: z.number().int().min(0),
  }),
  panels: z.array(
    z.strictObject({
      code: z.string().min(1).max(64),
      pass: z.number().int().min(0),
      fail: z.number().int().min(0),
      tested: z.number().int().min(0),
      notTested: z.number().int().min(0),
    }),
  ),
  potency: z.strictObject({
    flower: z.number().int().min(0),
    bands: z.array(
      z.strictObject({ band: z.string().min(1).max(16), count: z.number().int().min(0) }),
    ),
  }),
  commitment: z.strictObject({ leaves: z.number().int().min(1), root: HashSchema }),
});

const PanelStatus = z.enum(["pass", "fail", "tested", "not-tested"]);
export const TransparencyLeafSchema = z.strictObject({
  recordHash: HashSchema,
  flags: z.strictObject({
    result: z.enum(["pass", "fail", "none"]),
    purpose: z.enum(PURPOSES),
    matrix: z.string().min(1).max(64),
    reissue: z.boolean(),
    panels: z.array(z.strictObject({ code: z.string().min(1).max(64), status: PanelStatus })),
    thcBand: z.enum(THC_BANDS).optional(),
  }),
});

/** A COA's proof that its leaf is in a month's report: the leaf, where it sits, and the path. */
export interface TransparencyProof {
  type: "transparency-proof";
  v: 1;
  period: string;
  leaf: TransparencyLeaf;
  index: number;
  size: number;
  path: Hash[];
  root: Hash;
}

export const TransparencyProofSchema = z.strictObject({
  type: z.literal("transparency-proof"),
  v: z.literal(1),
  period: z.string().regex(PERIOD_RE),
  leaf: TransparencyLeafSchema,
  index: z.number().int().min(0),
  size: z.number().int().min(1),
  path: z.array(HashSchema).max(64),
  root: HashSchema,
});

/** The proof for one COA's leaf, or undefined if the report does not count it. */
export function transparencyProof(
  period: string,
  leaves: readonly TransparencyLeaf[],
  hash: Hash,
): TransparencyProof | undefined {
  const sorted = sortLeaves(leaves);
  const index = sorted.findIndex((l) => l.recordHash === hash);
  if (index < 0) return undefined;
  const tree = new MerkleTree(sorted.map(leafData));
  return {
    type: "transparency-proof",
    v: 1,
    period,
    leaf: sorted[index] as TransparencyLeaf,
    index,
    size: sorted.length,
    path: tree.proof(index).map(bytesToHex),
    root: bytesToHex(tree.root),
  };
}

/** Whether the path leads from the proof's leaf to its root. Says nothing of whether the root is recorded. */
export function verifyTransparencyProof(p: TransparencyProof): boolean {
  return verifyInclusion(
    hashLeaf(leafData(p.leaf)),
    p.index,
    p.size,
    p.path.map((h) => hexToBytes(h)),
    hexToBytes(p.root),
  );
}

/** A COA record the chain shows for the month, as the auditor reads it from the registry's logs. */
export interface ChainCoa {
  recordHash: Hash;
  /** The on-chain purpose code (7.2). */
  purpose: number;
  /** The record this one supersedes, or the zero hash. */
  supersedes: Hash;
}

/**
 * Every way a report fails to be what it commits to. `chainCoas` are the COA records the lab's
 * registry shows for the month (the auditor reads them from the chain, not from the lab); `leaves`
 * are what the lab serves. An empty list means: the leaves rebuild the root, they are exactly the
 * month's COAs, and the figures are the leaves' (and, for purpose, retests and reissues, the
 * chain's own).
 */
export function auditTransparency(
  doc: TransparencyReport,
  leaves: readonly TransparencyLeaf[],
  chainCoas: readonly ChainCoa[],
): string[] {
  const problems: string[] = [];
  const sorted = sortLeaves(leaves);
  if (new Set(sorted.map((l) => l.recordHash)).size !== sorted.length)
    problems.push("a COA is counted twice");
  if (sorted.length !== doc.commitment.leaves)
    problems.push(
      `the report commits to ${doc.commitment.leaves} leaves but ${sorted.length} were served`,
    );
  if (sorted.length > 0 && transparencyRoot(sorted) !== doc.commitment.root)
    problems.push("the leaves do not rebuild the committed root");
  const onChain = new Map(chainCoas.map((c) => [c.recordHash, c]));
  if (sorted.length !== chainCoas.length)
    problems.push(
      `the chain shows ${chainCoas.length} COAs for ${doc.period} and the report counts ${sorted.length}`,
    );
  for (const l of sorted)
    if (!onChain.has(l.recordHash))
      problems.push(`${l.recordHash} is not a COA the chain shows for ${doc.period}`);
  const counted = new Set(sorted.map((l) => l.recordHash));
  for (const c of chainCoas)
    if (!counted.has(c.recordHash))
      problems.push(`${c.recordHash} is on the chain for ${doc.period} and not in the report`);
  // The figures are the leaves'.
  const own = figures(sorted);
  // Compared by their canonical form: the same figures in another key order are the same figures.
  if (
    canonicalize({ counts: doc.counts, panels: doc.panels, potency: doc.potency }) !==
    canonicalize(own)
  )
    problems.push("the report's figures are not those of its leaves");
  // And where the chain says it too, the chain's.
  const chainPurposes: Record<string, number> = {};
  for (const c of chainCoas) {
    const name = purposeFromCode(c.purpose) ?? String(c.purpose);
    chainPurposes[name] = (chainPurposes[name] ?? 0) + 1;
  }
  const leafPurposes = own.counts.byPurpose;
  if (
    JSON.stringify(Object.entries(chainPurposes).sort()) !==
    JSON.stringify(Object.entries(leafPurposes).sort())
  )
    problems.push("the leaves' purposes are not the purposes recorded on the chain");
  const chainReissues = chainCoas.filter((c) => !/^0+$/.test(c.supersedes)).length;
  if (chainReissues !== own.counts.reissues)
    problems.push("the leaves' reissues are not those recorded on the chain");
  return problems;
}
