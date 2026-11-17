// The soak report (plan P8.9), rebuilt from the event log alone: how long records took to reach the
// chain against the target of spec 9.3 and 11, what they cost (spec 8.3, 8.6), whether the
// receipts account for every wei the signer spent, and what a month costs at other volumes.
import type { ChainRef, RunConfig, SoakEvent, Step } from "./events.ts";
import { mean, percentile, type Summary, summary } from "./stats.ts";

/** The worker's batching (spec 9.3): up to 50 records, or what waits once the oldest is 5 s old. */
const MAX_BATCH = 50;
const BATCH_WAIT_SECONDS = 5;
const DAYS_A_MONTH = 30.4375;
const TARGET_SECONDS = 60;
const TARGET_SHARE = 0.95;

export interface ProjectionRow {
  recordsPerDay: number;
  /** Records a transaction carries on average at that volume, from the worker's batching. */
  recordsPerTx: number;
  /**
   * Whether this run saw every batch size that volume makes often (1% of transactions or more),
   * at least 3 transactions of each. If not, the row is not projected: nothing is extrapolated.
   */
  covered: boolean;
  gasPerRecord: number | null;
  /** Dollar figures: null for a local run, whose fees mean nothing. */
  perRecordUsd: number | null;
  monthlyUsd: number | null;
  monthlySealsUsd: number | null;
  /** The hourly audit-log checkpoint, a transaction an hour, at the run's average one. */
  monthlyCheckpointsUsd: number | null;
}

export interface Report {
  run: string;
  mode: "network" | "local";
  chain: ChainRef;
  config: RunConfig;
  startedAt: string;
  endedAt: string;
  /** Wall-clock hours from start to the last event. */
  hours: number;
  resumes: number;
  records: {
    intakes: number;
    coas: number;
    /** Intakes and COAs the lab accepted: each one record queued for the chain. */
    queued: number;
    /** Of those, recorded in a finalized block. */
    onChain: number;
    /** Queued but not seen in a finalized block when the report was made. */
    pending: number;
    /**
     * Evidence roots (kind 3) the service recorded: the hourly audit-log checkpoint, and evidence
     * batches if anything submitted evidence.
     */
    evidenceRoots: number;
    /** Records of this issuer the run did not make (another run, a person in the console). */
    other: number;
    /** Records the lab refused, or that failed after every retry. */
    refused: number;
  };
  /**
   * How far the chain's clock ran from this computer's (median of the clock readings), and so
   * what was taken off each block's timestamp before comparing it with request times.
   */
  clockOffsetSeconds: number;
  /** Seconds from the request that queued a record to its block's timestamp, clocks aligned. */
  toChain: Summary;
  withinTarget: { seconds: number; share: number | null; target: number; met: boolean | null };
  /** Seconds from the request to the moment the run saw the record's block final. */
  toFinal: Summary;
  /** Seconds each arrival waited for a free request slot; large values mean the driver fell behind. */
  driverLag: Summary;
  api: Partial<
    Record<Step, { retries: number; refused: number; statuses: Record<string, number> }>
  >;
  transactions: {
    count: number;
    recordsPerTx: Summary;
    gasPerRecord: Summary;
    feePerRecordWei: Summary;
    feePerRecordUsd: Summary;
    totalFeeWei: string;
    totalFeeUsd: number;
    /** The layer-1 data fee's share of everything paid (OP Stack chains). */
    l1Share: number | null;
  };
  daily: { day: string; records: number; transactions: number; feeWei: string; feeUsd: number }[];
  balance: {
    address: string;
    fromBlock: number;
    toBlock: number;
    spentWei: string;
    receiptsWei: string;
    /** spent − receipts: zero when the receipts account for every wei. */
    differenceWei: string;
  } | null;
  seals: { count: number; totalFeeWei: string; meanFeeUsd: number | null; meanGas: number | null };
  /**
   * Transactions that carried only evidence roots. Their fees are in the totals and the balance
   * check, but not in the per-record figures: they come once an hour whatever the volume.
   */
  checkpoints: {
    count: number;
    totalFeeWei: string;
    meanFeeUsd: number | null;
    meanGas: number | null;
  };
  projection: {
    /** The run's transactions by the records each carried: their average gas and layer-1 fee. */
    bySize: { records: number; transactions: number; meanGas: number; meanL1Wei: number }[];
    /** The median effective gas price of the run, in wei: what the rows price gas at. */
    gasPriceWei: number | null;
    rows: ProjectionRow[];
  };
  /** Up to 20 record hashes still pending, to look up. */
  pendingSample: string[];
}

const toUsd = (wei: number, ethUsd: number) => (wei / 1e18) * ethUsd;

/** An evidence root's kind on-chain (spec 7.2). */
const KIND_EVIDENCE_ROOT = 3;
const CHECKPOINTS_A_DAY = 24;

/**
 * The share of transactions carrying k records, for k = 1 to 50, when `mu` more records arrive on
 * average while the first waits: 1 + Poisson(mu), with everything from 50 up in the last.
 */
export function batchSizes(mu: number): [number, number][] {
  const out: [number, number][] = [];
  let pk = Math.exp(-mu);
  let rest = 1;
  for (let k = 1; k < MAX_BATCH; k++) {
    out.push([k, pk]);
    rest -= pk;
    pk = (pk * mu) / k;
  }
  out.push([MAX_BATCH, Math.max(0, rest)]);
  return out;
}

export function buildReport(events: readonly SoakEvent[], ethUsd?: number): Report {
  const start = events.find((e) => e.type === "start");
  if (start === undefined || start.type !== "start") throw new Error("the log has no start event");
  const price = ethUsd ?? start.config.ethUsd;
  const last = events[events.length - 1] as SoakEvent;

  const queued = new Map<string, { requestedMs: number; scheduledMs: number }>();
  let intakes = 0;
  let coas = 0;
  let refused = 0;
  const lag: number[] = [];
  const api: Report["api"] = {};
  const txs: Extract<SoakEvent, { type: "tx" }>[] = [];
  const balances: Extract<SoakEvent, { type: "balance" }>[] = [];
  const seals: Extract<SoakEvent, { type: "seal" }>[] = [];
  let scannedTo = start.fromBlock;
  let resumes = 0;
  const offsets: number[] = [];

  for (const e of events) {
    switch (e.type) {
      case "intake":
      case "coa": {
        if (e.type === "intake") intakes++;
        else coas++;
        const requestedMs = Date.parse(e.requestedAt);
        const scheduledMs = Date.parse(e.scheduledAt);
        queued.set(e.recordHash, { requestedMs, scheduledMs });
        lag.push(Math.max(0, (requestedMs - scheduledMs) / 1000));
        break;
      }
      case "api-error": {
        const s = api[e.step] ?? { retries: 0, refused: 0, statuses: {} };
        api[e.step] = s;
        if (e.final) {
          s.refused++;
          refused++;
        } else s.retries++;
        const k = e.status === null ? "network" : String(e.status);
        s.statuses[k] = (s.statuses[k] ?? 0) + 1;
        break;
      }
      case "tx":
        txs.push(e);
        break;
      case "balance":
        balances.push(e);
        break;
      case "seal":
        seals.push(e);
        break;
      case "scanned":
        scannedTo = Math.max(scannedTo, e.toBlock);
        break;
      case "resume":
        resumes++;
        break;
      case "clock":
        offsets.push(e.offsetMs);
        break;
    }
  }

  const offsetMs = percentile(offsets, 50) ?? 0;
  const toChain: number[] = [];
  const toFinal: number[] = [];
  const onChain = new Set<string>();
  let other = 0;
  let evidenceRoots = 0;
  const rootOnly: Extract<SoakEvent, { type: "tx" }>[] = [];
  const perRecordGas: number[] = [];
  const perRecordFee: number[] = [];
  const perTxRecords: number[] = [];
  const bySize = new Map<number, { gas: number[]; l1: number[] }>();
  const prices: number[] = [];
  const days = new Map<string, { records: number; transactions: number; feeWei: bigint }>();
  let total = 0n;
  let l1 = 0n;
  for (const t of txs) {
    const n = t.records.length;
    if (n === 0) continue;
    const fee = BigInt(t.fee);
    total += fee;
    l1 += BigInt(t.l1Fee);
    const isRoot = (i: number) => t.kinds?.[i] === KIND_EVIDENCE_ROOT;
    const day = t.blockTime.slice(0, 10);
    const d = days.get(day) ?? { records: 0, transactions: 0, feeWei: 0n };
    d.transactions++;
    d.feeWei += fee;
    days.set(day, d);
    if (t.records.every((_, i) => isRoot(i))) {
      evidenceRoots += n;
      rootOnly.push(t);
      continue;
    }
    d.records += n;
    perTxRecords.push(n);
    const size = bySize.get(n) ?? { gas: [], l1: [] };
    size.gas.push(Number(t.gasUsed));
    size.l1.push(Number(t.l1Fee));
    bySize.set(n, size);
    prices.push(Number(t.effectiveGasPrice));
    const blockMs = Date.parse(t.blockTime) - offsetMs;
    const seenMs = Date.parse(t.at);
    for (const [i, h] of t.records.entries()) {
      perRecordGas.push(Number(t.gasUsed) / n);
      perRecordFee.push(Number(fee) / n);
      const q = queued.get(h);
      if (q === undefined) {
        if (isRoot(i)) evidenceRoots++;
        else other++;
        continue;
      }
      if (onChain.has(h)) continue;
      onChain.add(h);
      toChain.push((blockMs - q.requestedMs) / 1000);
      toFinal.push((seenMs - q.requestedMs) / 1000);
    }
  }
  const pending = [...queued.keys()].filter((h) => !onChain.has(h));
  const within = toChain.filter((s) => s <= TARGET_SECONDS).length;
  const share = toChain.length === 0 ? null : within / toChain.length;

  // The balance check: the first and last readings the chain scan has fully covered.
  let balance: Report["balance"] = null;
  const signer = txs[0]?.from;
  const covered = balances
    .filter((b) => b.address === signer && b.block <= scannedTo)
    .sort((a, b) => a.block - b.block);
  const b0 = covered[0];
  const b1 = covered[covered.length - 1];
  if (b0 !== undefined && b1 !== undefined && b1.block > b0.block) {
    const spent = BigInt(b0.wei) - BigInt(b1.wei);
    const receipts = txs
      .filter((t) => t.from === signer && t.block > b0.block && t.block <= b1.block)
      .reduce((s, t) => s + BigInt(t.fee), 0n);
    balance = {
      address: b0.address,
      fromBlock: b0.block,
      toBlock: b1.block,
      spentWei: spent.toString(),
      receiptsWei: receipts.toString(),
      differenceWei: (spent - receipts).toString(),
    };
  }

  const sealTotal = seals.reduce((s, e) => s + BigInt(e.fee), 0n);
  const sealMean = mean(seals.map((s) => Number(s.fee)));
  const checkpointMean = mean(rootOnly.map((t) => Number(t.fee)));
  // The projection. What a record costs depends on how many share its transaction, which the
  // volume sets through the worker's batching: the first record opens a window of 5 s and the
  // arrivals in it join, so a transaction carries 1 + Poisson(rate x 5 s) records, up to 50. Each
  // volume's mix of sizes is weighed against this run's own transactions of those sizes, gas and
  // layer-1 fee apart, and gas is priced at the run's median gas price, so the gas price's swings
  // under load do not leak in. A size the run did not see is never extrapolated.
  const local = start.mode === "local";
  const gasPrice = percentile(prices, 50) ?? null;
  const rows: ProjectionRow[] = [];
  for (const v of [200, 2_000, 10_000]) {
    const mix = batchSizes((v / 86_400) * BATCH_WAIT_SECONDS);
    const recordsPerTx = mix.reduce((a, [k, pk]) => a + k * pk, 0);
    const often = mix.filter(([, pk]) => pk >= 0.01);
    const covered =
      gasPrice !== null && often.every(([k]) => (bySize.get(k)?.gas.length ?? 0) >= 3);
    let gasPerRecord: number | null = null;
    let perRecordUsd: number | null = null;
    if (covered) {
      const w = often.reduce((a, [, pk]) => a + pk, 0);
      const kMean = often.reduce((a, [k, pk]) => a + k * pk, 0) / w;
      const at = (k: number) => bySize.get(k) as { gas: number[]; l1: number[] };
      const gas = often.reduce((a, [k, pk]) => a + pk * (mean(at(k).gas) as number), 0) / w;
      const l1w = often.reduce((a, [k, pk]) => a + pk * (mean(at(k).l1) as number), 0) / w;
      gasPerRecord = gas / kMean;
      if (!local) perRecordUsd = toUsd((gas * (gasPrice as number) + l1w) / kMean, price);
    }
    rows.push({
      recordsPerDay: v,
      recordsPerTx,
      covered,
      gasPerRecord,
      perRecordUsd,
      monthlyUsd: perRecordUsd === null ? null : perRecordUsd * v * DAYS_A_MONTH,
      monthlySealsUsd:
        local || sealMean === undefined ? null : toUsd(sealMean, price) * DAYS_A_MONTH,
      monthlyCheckpointsUsd:
        local || checkpointMean === undefined
          ? null
          : toUsd(checkpointMean, price) * CHECKPOINTS_A_DAY * DAYS_A_MONTH,
    });
  }

  return {
    run: start.run,
    mode: start.mode,
    chain: start.chain,
    config: start.config,
    startedAt: start.at,
    endedAt: last.at,
    hours: (Date.parse(last.at) - Date.parse(start.at)) / 3_600_000,
    resumes,
    records: {
      intakes,
      coas,
      queued: queued.size,
      onChain: onChain.size,
      pending: pending.length,
      evidenceRoots,
      other,
      refused,
    },
    clockOffsetSeconds: offsetMs / 1000,
    toChain: summary(toChain),
    withinTarget: {
      seconds: TARGET_SECONDS,
      share,
      target: TARGET_SHARE,
      met: share === null ? null : share >= TARGET_SHARE,
    },
    toFinal: summary(toFinal),
    driverLag: summary(lag),
    api,
    transactions: {
      count: perTxRecords.length,
      recordsPerTx: summary(perTxRecords),
      gasPerRecord: summary(perRecordGas),
      feePerRecordWei: summary(perRecordFee),
      feePerRecordUsd: summary(perRecordFee.map((w) => toUsd(w, price))),
      totalFeeWei: total.toString(),
      totalFeeUsd: toUsd(Number(total), price),
      l1Share: total === 0n ? null : Number(l1) / Number(total),
    },
    daily: [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, d]) => ({
        day,
        records: d.records,
        transactions: d.transactions,
        feeWei: d.feeWei.toString(),
        feeUsd: toUsd(Number(d.feeWei), price),
      })),
    balance,
    seals: {
      count: seals.length,
      totalFeeWei: sealTotal.toString(),
      meanFeeUsd: sealMean === undefined ? null : toUsd(sealMean, price),
      meanGas: mean(seals.map((s) => Number(s.gasUsed))) ?? null,
    },
    checkpoints: {
      count: rootOnly.length,
      totalFeeWei: rootOnly.reduce((s, t) => s + BigInt(t.fee), 0n).toString(),
      meanFeeUsd: checkpointMean === undefined ? null : toUsd(checkpointMean, price),
      meanGas: mean(rootOnly.map((t) => Number(t.gasUsed))) ?? null,
    },
    projection: {
      bySize: [...bySize.entries()]
        .sort(([a], [b]) => a - b)
        .map(([records, z]) => ({
          records,
          transactions: z.gas.length,
          meanGas: mean(z.gas) as number,
          meanL1Wei: mean(z.l1) as number,
        })),
      gasPriceWei: gasPrice,
      rows,
    },
    pendingSample: pending.slice(0, 20),
  };
}

const num = (v: number | undefined, digits = 1) =>
  v === undefined ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: digits });
const usd = (v: number | null | undefined) =>
  v === null || v === undefined
    ? "–"
    : v < 0.01
      ? `${(v * 100).toLocaleString("en-US", { maximumSignificantDigits: 3 })}¢`
      : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const eth = (wei: string | number) =>
  `${(Number(wei) / 1e18).toLocaleString("en-US", { maximumSignificantDigits: 4 })} ETH`;
const pct = (v: number | null) => (v === null ? "–" : `${(v * 100).toFixed(1)}%`);
const secs = (s: Summary) =>
  `${num(s.p50)} s median, ${num(s.p95)} s at the 95th percentile, ${num(s.p99)} s at the 99th, ${num(s.max)} s at most`;

export function reportMarkdown(r: Report): string {
  const lines: string[] = [];
  const simulated = r.config.speed !== 1;
  const local = r.mode === "local";
  lines.push(`# Soak test ${r.run}`);
  lines.push("");
  lines.push(
    `${r.mode === "local" ? "A local chain" : `Chain ${r.chain.chainId}`}, registry ${r.chain.registry}, issuer ${r.chain.issuerId}. ` +
      `From ${r.startedAt} to ${r.endedAt} (${num(r.hours, 2)} hours${r.resumes > 0 ? `, resumed ${r.resumes} times` : ""}). ` +
      `Target ${num(r.config.recordsPerDay, 0)} records a day${simulated ? `, arrivals ${r.config.speed} times faster than real time` : ""}${local ? "." : `; ETH at $${num(r.config.ethUsd, 2)} for every dollar figure.`}`,
  );
  if (r.mode === "local") {
    lines.push("");
    lines.push(
      "This run was on a local chain: the gas figures and the timings of the API and the worker are real, but the fees are the local chain's and say nothing about a public network's.",
    );
  }
  lines.push("");
  lines.push("## Records");
  lines.push("");
  lines.push("| | Count |");
  lines.push("|---|---|");
  lines.push(`| Intakes recorded by the lab | ${r.records.intakes} |`);
  lines.push(`| COAs approved | ${r.records.coas} |`);
  lines.push(`| On the chain, in a finalized block | ${r.records.onChain} |`);
  lines.push(`| Still pending | ${r.records.pending} |`);
  lines.push(`| Refused or failed after every retry | ${r.records.refused} |`);
  lines.push(
    `| Evidence roots: the hourly audit-log checkpoint, and evidence batches | ${r.records.evidenceRoots} |`,
  );
  lines.push(`| Other records of this issuer seen | ${r.records.other} |`);
  lines.push("");
  lines.push("## Time to the chain");
  lines.push("");
  lines.push(`From the request that queued a record to its block: ${secs(r.toChain)}.`);
  lines.push("");
  lines.push(
    Math.abs(r.clockOffsetSeconds) < 1
      ? "The chain's clock and this computer's agreed to within a second."
      : `The chain's block times ran ${num(Math.abs(r.clockOffsetSeconds), 1)} s ${r.clockOffsetSeconds > 0 ? "ahead of" : "behind"} this computer's clock, measured against the newest block throughout the run; the times above are corrected for it.`,
  );
  lines.push("");
  lines.push(
    `Within ${r.withinTarget.seconds} seconds: ${pct(r.withinTarget.share)} (target ${pct(r.withinTarget.target)}, spec 9.3): ` +
      `${r.withinTarget.met === null ? "nothing recorded" : r.withinTarget.met ? "met" : "**not met**"}.`,
  );
  lines.push("");
  lines.push(
    `To a finalized block, as this run saw it (it looks every few seconds, so this is an upper bound): ${secs(r.toFinal)}.`,
  );
  lines.push("");
  lines.push(
    `The driver's own lag, waiting for a free request: ${num(r.driverLag.p95, 2)} s at the 95th percentile, ${num(r.driverLag.max, 2)} s at most.`,
  );
  lines.push("");
  lines.push("## Cost");
  lines.push("");
  const t = r.transactions;
  lines.push("| | |");
  lines.push("|---|---|");
  lines.push(
    `| Transactions | ${t.count}${r.checkpoints.count > 0 ? `, and ${r.checkpoints.count} carrying only evidence roots (below)` : ""} |`,
  );
  lines.push(
    `| Records a transaction | ${num(t.recordsPerTx.mean, 2)} on average, ${num(t.recordsPerTx.max, 0)} at most |`,
  );
  lines.push(
    `| Gas a record | ${num(t.gasPerRecord.mean, 0)} on average, ${num(t.gasPerRecord.p95, 0)} at the 95th percentile |`,
  );
  if (!local) {
    lines.push(
      `| Fee a record | ${usd(t.feePerRecordUsd.mean)} on average (${eth(t.feePerRecordWei.mean ?? 0)}), ${usd(t.feePerRecordUsd.p95)} at the 95th percentile, ${usd(t.feePerRecordUsd.max)} at most |`,
    );
    lines.push(`| Total paid | ${usd(t.totalFeeUsd)} (${eth(t.totalFeeWei)}) |`);
    lines.push(`| Layer-1 data fee's share | ${pct(t.l1Share)} |`);
  }
  lines.push("");
  if (!local && r.daily.length > 0) {
    lines.push("| Day (UTC) | Records | Transactions | Paid |");
    lines.push("|---|---|---|---|");
    for (const d of r.daily) {
      lines.push(
        `| ${d.day} | ${d.records} | ${d.transactions} | ${usd(d.feeUsd)} (${eth(d.feeWei)}) |`,
      );
    }
    lines.push("");
  }
  if (r.balance) {
    const b = r.balance;
    const exact = BigInt(b.differenceWei) === 0n;
    lines.push(
      `The signer ${b.address} spent ${eth(b.spentWei)} between blocks ${b.fromBlock} and ${b.toBlock}; the receipts of its transactions in that range add up to ${eth(b.receiptsWei)}. ` +
        (exact
          ? "The receipts account for every wei."
          : `**They differ by ${b.differenceWei} wei**: a fee the receipts do not show, or another transaction from the signer.`),
    );
  } else {
    lines.push(
      "No balance check: it needs two balance readings, after the first transaction, inside the scanned blocks.",
    );
  }
  lines.push("");
  lines.push("## Seals");
  lines.push("");
  lines.push(
    r.seals.count === 0
      ? "No seal was recorded during the run, or the run was not given the seal chain."
      : `${r.seals.count} seals recorded during the run, ${local ? "" : `${usd(r.seals.meanFeeUsd)} `}each on average (${num(r.seals.meanGas ?? undefined, 0)} gas), ${eth(r.seals.totalFeeWei)} in all.`,
  );
  lines.push("");
  lines.push("## Audit-log checkpoints");
  lines.push("");
  const c = r.checkpoints;
  lines.push(
    c.count === 0
      ? "No transaction carried only evidence roots during the run."
      : `${c.count} transactions carried only evidence roots, the hourly audit-log checkpoint's (spec 9.3), ${local ? "" : `${usd(c.meanFeeUsd)} `}each on average (${num(c.meanGas ?? undefined, 0)} gas), ${eth(c.totalFeeWei)} in all. They are in the totals and the balance check above, not in the figures a record: one comes each hour the lab is active, whatever its volume.`,
  );
  lines.push("");
  lines.push("## A month at other volumes");
  lines.push("");
  const p = r.projection;
  lines.push(
    `At each volume the worker's batching (up to ${MAX_BATCH} records, or what arrives while the first waits ${BATCH_WAIT_SECONDS} s) gives a mix of transaction sizes. Each row weighs that mix against this run's own transactions of the same sizes; a volume whose common sizes this run did not see at least 3 times each is not projected, never extrapolated.`,
  );
  lines.push("");
  lines.push("| Records a transaction | Transactions | Gas each, on average |");
  lines.push("|---|---|---|");
  for (const b of p.bySize.slice(0, 12)) {
    lines.push(`| ${b.records} | ${b.transactions} | ${num(b.meanGas, 0)} |`);
  }
  if (p.bySize.length > 12) lines.push(`| ... | ${p.bySize.length - 12} more sizes | |`);
  lines.push("");
  const notSeen = "not seen in this run";
  if (local) {
    lines.push("| Records a day | Records a transaction | Gas a record |");
    lines.push("|---|---|---|");
    for (const row of p.rows) {
      lines.push(
        `| ${num(row.recordsPerDay, 0)} | ${num(row.recordsPerTx, 2)} | ${row.covered ? num(row.gasPerRecord ?? undefined, 0) : notSeen} |`,
      );
    }
  } else {
    lines.push(
      `Gas is priced at the run's median effective gas price, ${num((p.gasPriceWei ?? 0) / 1e9, 6)} gwei; the daily seal and the hourly checkpoint at the run's average ones.`,
    );
    lines.push("");
    lines.push(
      "| Records a day | Records a transaction | Gas a record | A record | A month, records | A month, daily seals | A month, hourly checkpoints |",
    );
    lines.push("|---|---|---|---|---|---|---|");
    for (const row of p.rows) {
      lines.push(
        row.covered
          ? `| ${num(row.recordsPerDay, 0)} | ${num(row.recordsPerTx, 2)} | ${num(row.gasPerRecord ?? undefined, 0)} | ${usd(row.perRecordUsd)} | ${usd(row.monthlyUsd)} | ${usd(row.monthlySealsUsd)} | ${usd(row.monthlyCheckpointsUsd)} |`
          : `| ${num(row.recordsPerDay, 0)} | ${num(row.recordsPerTx, 2)} | ${notSeen} | | | ${usd(row.monthlySealsUsd)} | ${usd(row.monthlyCheckpointsUsd)} |`,
      );
    }
  }
  lines.push("");
  const steps = Object.entries(r.api);
  if (steps.length > 0) {
    lines.push("## API errors");
    lines.push("");
    lines.push("| Step | Retried | Given up | Statuses |");
    lines.push("|---|---|---|---|");
    for (const [step, s] of steps) {
      const st = Object.entries(s.statuses)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ");
      lines.push(`| ${step} | ${s.retries} | ${s.refused} | ${st} |`);
    }
    lines.push("");
  }
  if (r.pendingSample.length > 0) {
    lines.push("## Pending records");
    lines.push("");
    for (const h of r.pendingSample) lines.push(`- ${h}`);
    lines.push("");
  }
  return lines.join("\n");
}
