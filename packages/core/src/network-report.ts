// The regulator's view (spec 14.1, item 3): what a regulator can read from the chain about every
// licensed lab, with no database and no lab's results. A pure function from the logs the registry
// emitted for each lab to a report: records per lab over time, how long a sample takes to a report,
// how often a lab retests, supersedes and revokes, and which batches more than one lab sampled.
//
// What the chain holds is hashes, kinds, purposes, batch references, times, and who recorded them,
// so that is all this can say. It cannot say what a result was, and a batch reference only says
// two records are about one lot, not whose lot it is. A rate is a count of records, as of the
// registry's latest block, not a judgement on a lab: a lab that supersedes often may be a lab that
// corrects its mistakes (threat T6 notes the same of the history a COA shows).

import { decodeRegistryLog, KIND, ZERO_HASH } from "./registry.ts";
import type { Hash } from "./scalars.ts";
import type { Log } from "./schemas.ts";

export interface NetworkLab {
  issuerId: number;
  /** The lab's name as the regulator calls it; shown beside the id. */
  name?: string;
  /** Every log the registry emitted for this issuer (`RegistrySnapshot.logs`). */
  logs: readonly Log[];
}

export interface NetworkReportOptions {
  /** Count records recorded at or after this Unix time. */
  from?: number;
  /** Count records recorded before this Unix time. */
  to?: number;
  /**
   * The time the report is made, Unix seconds. With it, a month that is over is checked for
   * `silentMonths`; without it none is, since whether a month is over is not on the chain.
   */
  now?: number;
}

export interface MonthCount {
  /** UTC month, `YYYY-MM`. */
  month: string;
  intakes: number;
  coas: number;
  /** Statements the lab recorded that month, of any kind (lists, reports, acknowledgments). */
  statements: number;
}

export interface LabReport {
  issuerId: number;
  name?: string;
  records: {
    intakes: number;
    coas: number;
    evidenceRoots: number;
    statements: number;
    seals: number;
  };
  byMonth: MonthCount[];
  /**
   * Months that are over in which the lab recorded COAs and no Statement of any kind. A lab that
   * publishes a transparency report each month (14.3) records one, so a month listed here has no
   * report. A Statement is not necessarily a report, so a month not listed may still have none: it
   * is a place to ask, and `coa-verify transparency` is the check.
   */
  silentMonths: string[];
  coas: {
    total: number;
    /** COA records by their purpose code (1 compliance, 2 R&D, 3 retest, 4 QA, 5 regulatory, 255 other). */
    byPurpose: Record<string, number>;
    retests: number;
    /** Retests over COAs; null when there are none. */
    retestRate: number | null;
    /** COAs a later record has superseded, and over COAs. */
    superseded: number;
    supersessionRate: number | null;
    /** COAs the lab has revoked, and over COAs. */
    revoked: number;
    revocationRate: number | null;
  };
  /**
   * From the lab's latest sample record under a batch to its COA for the batch. Only COAs with a
   * batch reference and an earlier sample record at the same lab count; the rest are `unmatched`.
   */
  intakeToReport: {
    matched: number;
    unmatched: number;
    medianSeconds: number | null;
    p90Seconds: number | null;
  };
}

export interface SharedBatch {
  batchRef: Hash;
  /** The issuers that recorded a sample or a COA under it, ascending. */
  labs: number[];
  intakes: number;
  coas: number;
}

export interface NetworkReport {
  type: "network-report";
  v: 1;
  from?: number;
  to?: number;
  /** How many labs and registry events this was made from. */
  source: { labs: number; events: number };
  labs: LabReport[];
  batches: {
    /** Batches with a reference that a sample or COA was recorded under, in the window. */
    withReference: number;
    atMoreThanOneLab: number;
    /** Those batches, most labs first, at most 100. */
    shared: SharedBatch[];
  };
}

const month = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);
/** The Unix time a UTC month `YYYY-MM` ends. */
const monthEnd = (m: string) => Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1) / 1000;
const rate = (n: number, d: number): number | null =>
  d === 0 ? null : Math.round((n / d) * 10_000) / 10_000;

/** Nearest-rank percentile of an ascending list. */
function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

interface Rec {
  issuerId: number;
  hash: Hash;
  kind: number;
  purpose: number;
  batchRef: Hash;
  supersedes: Hash;
  at: number;
  block: number;
  index: number;
}

export function networkReport(
  labs: readonly NetworkLab[],
  opts: NetworkReportOptions = {},
): NetworkReport {
  const inWindow = (t: number) =>
    (opts.from === undefined || t >= opts.from) && (opts.to === undefined || t < opts.to);
  let events = 0;
  const all: Rec[] = [];
  // Records revoked, by issuer: a record hash is the lab's own, and two labs never share one.
  const revoked = new Set<string>();
  for (const lab of labs) {
    for (const log of lab.logs) {
      events++;
      const e = decodeRegistryLog(log);
      if (e.issuerId !== lab.issuerId) continue; // logs of another issuer are not this lab's
      if (e.name === "Recorded") {
        all.push({
          issuerId: lab.issuerId,
          hash: e.recordHash,
          kind: e.kind,
          purpose: e.purpose,
          batchRef: e.batchRef,
          supersedes: e.supersedes,
          at: e.blockTimestamp,
          block: e.blockNumber,
          index: e.logIndex,
        });
      } else if (e.name === "Revoked") {
        revoked.add(`${lab.issuerId}:${e.recordHash}`);
      }
    }
  }
  // Superseded: a later COA of the same lab names it. Whatever the window, since a COA recorded in
  // it may be superseded after it.
  const superseded = new Set<string>();
  for (const r of all)
    if (r.supersedes !== ZERO_HASH) superseded.add(`${r.issuerId}:${r.supersedes}`);

  const reports: LabReport[] = labs.map((lab) => {
    const mine = all
      .filter((r) => r.issuerId === lab.issuerId)
      .sort((a, b) => a.at - b.at || a.block - b.block || a.index - b.index);
    const counted = mine.filter((r) => inWindow(r.at));
    const kindCount = (k: number) => counted.filter((r) => r.kind === k).length;
    const coas = counted.filter((r) => r.kind === KIND.Coa);
    const months = new Map<string, MonthCount>();
    for (const r of counted) {
      if (r.kind !== KIND.Intake && r.kind !== KIND.Coa && r.kind !== KIND.Statement) continue;
      const m = month(r.at);
      const row = months.get(m) ?? { month: m, intakes: 0, coas: 0, statements: 0 };
      if (r.kind === KIND.Intake) row.intakes++;
      else if (r.kind === KIND.Coa) row.coas++;
      else row.statements++;
      months.set(m, row);
    }
    const byPurpose: Record<string, number> = {};
    for (const c of coas) byPurpose[String(c.purpose)] = (byPurpose[String(c.purpose)] ?? 0) + 1;
    const retests = coas.filter((c) => c.purpose === 3).length;
    const nSuperseded = coas.filter((c) => superseded.has(`${c.issuerId}:${c.hash}`)).length;
    const nRevoked = coas.filter((c) => revoked.has(`${c.issuerId}:${c.hash}`)).length;
    // The latest sample record under the batch at or before the COA: the sample it answers.
    const elapsed: number[] = [];
    let unmatched = 0;
    for (const c of coas) {
      const sample =
        c.batchRef === ZERO_HASH
          ? undefined
          : [...mine]
              .reverse()
              .find((r) => r.kind === KIND.Intake && r.batchRef === c.batchRef && r.at <= c.at);
      if (sample === undefined) unmatched++;
      else elapsed.push(c.at - sample.at);
    }
    elapsed.sort((a, b) => a - b);
    return {
      issuerId: lab.issuerId,
      ...(lab.name === undefined ? {} : { name: lab.name }),
      records: {
        intakes: kindCount(KIND.Intake),
        coas: coas.length,
        evidenceRoots: kindCount(KIND.EvidenceRoot),
        statements: kindCount(KIND.Statement),
        seals: kindCount(KIND.Seal),
      },
      byMonth: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
      silentMonths: [...months.values()]
        .filter(
          (m) =>
            m.coas > 0 &&
            m.statements === 0 &&
            opts.now !== undefined &&
            monthEnd(m.month) <= opts.now,
        )
        .map((m) => m.month)
        .sort(),
      coas: {
        total: coas.length,
        byPurpose,
        retests,
        retestRate: rate(retests, coas.length),
        superseded: nSuperseded,
        supersessionRate: rate(nSuperseded, coas.length),
        revoked: nRevoked,
        revocationRate: rate(nRevoked, coas.length),
      },
      intakeToReport: {
        matched: elapsed.length,
        unmatched,
        medianSeconds: percentile(elapsed, 50),
        p90Seconds: percentile(elapsed, 90),
      },
    };
  });

  // Batches that more than one lab recorded a sample or COA under: lab shopping made visible.
  const byBatch = new Map<Hash, { labs: Set<number>; intakes: number; coas: number }>();
  for (const r of all) {
    if (!inWindow(r.at) || r.batchRef === ZERO_HASH) continue;
    if (r.kind !== KIND.Intake && r.kind !== KIND.Coa) continue;
    const b = byBatch.get(r.batchRef) ?? { labs: new Set<number>(), intakes: 0, coas: 0 };
    b.labs.add(r.issuerId);
    if (r.kind === KIND.Intake) b.intakes++;
    else b.coas++;
    byBatch.set(r.batchRef, b);
  }
  const shared: SharedBatch[] = [...byBatch.entries()]
    .filter(([, b]) => b.labs.size > 1)
    .map(([batchRef, b]) => ({
      batchRef,
      labs: [...b.labs].sort((x, y) => x - y),
      intakes: b.intakes,
      coas: b.coas,
    }))
    .sort((a, b) => b.labs.length - a.labs.length || a.batchRef.localeCompare(b.batchRef));

  return {
    type: "network-report",
    v: 1,
    ...(opts.from === undefined ? {} : { from: opts.from }),
    ...(opts.to === undefined ? {} : { to: opts.to }),
    source: { labs: labs.length, events },
    labs: reports,
    batches: {
      withReference: byBatch.size,
      atMoreThanOneLab: shared.length,
      shared: shared.slice(0, 100),
    },
  };
}
