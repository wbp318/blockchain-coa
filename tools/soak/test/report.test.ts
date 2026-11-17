// The report from a hand-made event log: times to the chain against the target, fees with a
// layer-1 data fee, the balance check, the projection, and the statistics beneath them.
import { describe, expect, test } from "vitest";
import type { SoakEvent } from "../src/events.ts";
import { batchSizes, buildReport, reportMarkdown } from "../src/report.ts";
import { percentile, rng, summary } from "../src/stats.ts";
import { receiptFee } from "../src/watch.ts";

const T0 = Date.parse("2026-11-15T00:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const SIGNER = "0x00000000000000000000000000000000000000aa";
const GWEI = 1_000_000_000n;

function log(): SoakEvent[] {
  const events: SoakEvent[] = [
    {
      type: "start",
      at: at(0),
      run: "abc123",
      mode: "network",
      config: {
        recordsPerDay: 10_000,
        speed: 1,
        coaDelaySeconds: 600,
        hours: 1,
        seed: 1,
        ethUsd: 2000,
      },
      chain: {
        chainId: 84532,
        registry: "0x0000000000000000000000000000000000000011",
        issuerId: 7,
      },
      fromBlock: 100,
      endsAt: at(3600),
    },
  ];
  // Twenty records requested a second apart; each lands `delay` seconds later.
  for (let i = 0; i < 20; i++) {
    events.push({
      type: i % 2 === 0 ? "intake" : "coa",
      at: at(i + 0.2),
      sample: i,
      ...(i % 2 === 0 ? { intakeId: `I${i}` } : { coaId: `C${i}`, intakeId: `I${i - 1}` }),
      recordHash: `h${i}`,
      scheduledAt: at(i),
      requestedAt: at(i),
    } as SoakEvent);
  }
  events.push({
    type: "balance",
    at: at(1),
    address: SIGNER,
    block: 100,
    wei: (10n ** 18n).toString(),
  });
  // Ten transactions of two records each; the last record of all took 90 s.
  let spent = 0n;
  for (let k = 0; k < 10; k++) {
    const delay = k === 9 ? 89 : 8;
    const gas = 100_000n + 120_000n * 2n;
    const l2 = gas * (GWEI / 100n);
    const l1 = 20_000_000_000n;
    spent += l2 + l1;
    events.push({
      type: "tx",
      at: at(2 * k + 1 + delay + 1200),
      txHash: `0xt${k}`,
      block: 101 + k,
      blockTime: at(2 * k + 1 + delay),
      from: SIGNER,
      gasUsed: gas.toString(),
      effectiveGasPrice: (GWEI / 100n).toString(),
      l1Fee: l1.toString(),
      fee: (l2 + l1).toString(),
      records: [`h${2 * k}`, `h${2 * k + 1}`],
    });
  }
  events.push({ type: "scanned", at: at(1500), toBlock: 120 });
  events.push({
    type: "balance",
    at: at(1500),
    address: SIGNER,
    block: 120,
    wei: (10n ** 18n - spent).toString(),
  });
  events.push({
    type: "seal",
    at: at(1600),
    sealHash: "s1",
    chainId: 11155111,
    txHash: "0xs1",
    block: 5,
    blockTime: at(1590),
    gasUsed: "80000",
    l1Fee: "0",
    fee: (80_000n * GWEI).toString(),
  });
  events.push({ type: "stop", at: at(3600), reason: "finished" });
  return events;
}

describe("the report", () => {
  test("times to the chain, the target, fees with the layer-1 fee, and the balance check", () => {
    const r = buildReport(log());
    expect(r.records).toMatchObject({ intakes: 10, coas: 10, queued: 20, onChain: 20, pending: 0 });
    // The first record of each transaction waited 9 s, the second 8 s, except the last pair.
    expect(r.toChain.p50).toBe(9);
    expect(r.toChain.max).toBe(90);
    expect(r.withinTarget.share).toBeCloseTo(18 / 20);
    expect(r.withinTarget.met).toBe(false);
    expect(r.transactions.count).toBe(10);
    expect(r.transactions.recordsPerTx.mean).toBe(2);
    expect(r.transactions.gasPerRecord.mean).toBe(170_000);
    // 340,000 gas at 0.01 gwei plus 20 gwei of layer-1 fee, split over two records.
    const perRecord = (340_000 * 1e7 + 20e9) / 2;
    expect(r.transactions.feePerRecordWei.mean).toBeCloseTo(perRecord);
    expect(r.transactions.feePerRecordUsd.mean).toBeCloseTo((perRecord / 1e18) * 2000);
    expect(r.transactions.l1Share).toBeCloseTo(20e9 / (340_000 * 1e7 + 20e9));
    expect(r.balance?.differenceWei).toBe("0");
    expect(r.seals.count).toBe(1);
    expect(r.seals.meanFeeUsd).toBeCloseTo(80_000 * 1e9 * 1e-18 * 2000);
    expect(r.daily).toHaveLength(1);
    expect(r.daily[0]?.records).toBe(20);
    const md = reportMarkdown(r);
    expect(md).toContain("**not met**");
    expect(md).toContain("The receipts account for every wei.");
  });

  test("a fee the receipts do not show is reported", () => {
    const events = log();
    const last = events.findLast((e) => e.type === "balance");
    if (last?.type !== "balance") throw new Error("no balance");
    last.wei = (BigInt(last.wei) - 5n).toString();
    const r = buildReport(events);
    expect(r.balance?.differenceWei).toBe("5");
    expect(reportMarkdown(r)).toContain("They differ by 5 wei");
  });

  test("a record not seen on the chain is pending; another run's record is counted apart", () => {
    const events = log().filter((e) => !(e.type === "tx" && e.txHash === "0xt9"));
    const tx = events.find((e) => e.type === "tx");
    if (tx?.type !== "tx") throw new Error("no tx");
    tx.records.push("not-ours");
    const r = buildReport(events);
    expect(r.records.pending).toBe(2);
    expect(r.pendingSample).toEqual(["h18", "h19"]);
    expect(r.records.other).toBe(1);
    expect(r.withinTarget.met).toBe(true);
  });

  test("a transaction of evidence roots alone is a checkpoint: in the totals, not a record's cost", () => {
    const events = log();
    const stop = events.pop() as SoakEvent;
    const fee = 60_000n * (GWEI / 100n);
    events.push({
      type: "tx",
      at: at(1700),
      txHash: "0xcp",
      block: 119,
      blockTime: at(1690),
      from: SIGNER,
      gasUsed: "60000",
      effectiveGasPrice: (GWEI / 100n).toString(),
      l1Fee: "0",
      fee: fee.toString(),
      records: ["root"],
      kinds: [3],
    });
    events.push(stop);
    const base = buildReport(log());
    const r = buildReport(events);
    expect(r.records).toMatchObject({ evidenceRoots: 1, other: 0, onChain: 20 });
    expect(r.checkpoints).toMatchObject({ count: 1, totalFeeWei: fee.toString(), meanGas: 60_000 });
    // Not in what a record costs, nor in the projection's sizes: only in what was paid.
    expect(r.transactions.count).toBe(base.transactions.count);
    expect(r.transactions.gasPerRecord).toEqual(base.transactions.gasPerRecord);
    expect(r.projection.bySize).toEqual(base.projection.bySize);
    expect(BigInt(r.transactions.totalFeeWei) - BigInt(base.transactions.totalFeeWei)).toBe(fee);
    expect(r.daily[0]).toMatchObject({ records: 20, transactions: 11 });
    // A month of them, one an hour.
    const monthly = (Number(fee) / 1e18) * 2000 * 24 * (365.25 / 12);
    for (const row of r.projection.rows) expect(row.monthlyCheckpointsUsd).toBeCloseTo(monthly);
    expect(base.projection.rows[0]?.monthlyCheckpointsUsd).toBeNull();
    const md = reportMarkdown(r);
    expect(md).toContain("1 transactions carried only evidence roots");
    expect(md).toContain("A month, hourly checkpoints");
  });

  test("an evidence root among a run's records is the service's, not another run's", () => {
    const events = log();
    const tx = events.find((e) => e.type === "tx");
    if (tx?.type !== "tx") throw new Error("no tx");
    tx.records.push("root");
    tx.kinds = [1, 2, 3];
    const r = buildReport(events);
    expect(r.records).toMatchObject({ evidenceRoots: 1, other: 0 });
  });

  test("the projection weighs each volume's batch sizes against the run's own, and never extrapolates", () => {
    const events = log();
    // Transactions of 1, 1, 1, 2, 2, 2, 3, 3, 3, 4 records using 30,000 + 100,000 gas a record and
    // a layer-1 fee of 2 + 1 gwei a record; the gas price swings with the load.
    const sizes = [1, 1, 1, 2, 2, 2, 3, 3, 3, 4];
    let i = 0;
    for (const e of events) {
      if (e.type !== "tx") continue;
      const k = sizes[i++] as number;
      e.records = Array.from({ length: k }, (_, j) => `x${i}-${j}`);
      e.gasUsed = String(30_000 + 100_000 * k);
      e.effectiveGasPrice = String(i <= 5 ? 3e7 : 1e7);
      e.l1Fee = String((2 + k) * 1e9);
      e.fee = String((30_000 + 100_000 * k) * Number(e.effectiveGasPrice) + (2 + k) * 1e9);
    }
    const r = buildReport(events);
    expect(r.projection.bySize.map((b) => [b.records, b.transactions, b.meanGas])).toEqual([
      [1, 3, 130_000],
      [2, 3, 230_000],
      [3, 3, 330_000],
      [4, 1, 430_000],
    ]);
    // Nearest-rank median of five at 1e7 and five at 3e7: the lower.
    expect(r.projection.gasPriceWei).toBe(1e7);
    // At 2,000 a day, 0.116 records arrive while the first waits: sizes 1 and 2 are common, both
    // seen 3 times.
    const row = r.projection.rows.find((x) => x.recordsPerDay === 2_000);
    const mix = batchSizes((2_000 / 86_400) * 5);
    const [p1, p2] = [mix[0]?.[1] as number, mix[1]?.[1] as number];
    expect(row?.recordsPerTx).toBeCloseTo(1 + (2_000 / 86_400) * 5);
    expect(row?.covered).toBe(true);
    const k = (p1 + 2 * p2) / (p1 + p2);
    const gas = (p1 * 130_000 + p2 * 230_000) / (p1 + p2);
    const l1 = (p1 * 3e9 + p2 * 4e9) / (p1 + p2);
    expect(row?.gasPerRecord).toBeCloseTo(gas / k);
    expect(row?.perRecordUsd).toBeCloseTo(((gas * 1e7 + l1) / k / 1e18) * 2000);
    expect(row?.monthlyUsd).toBeCloseTo((row?.perRecordUsd ?? 0) * 2_000 * 30.4375);
    expect(row?.monthlySealsUsd).toBeCloseTo(80_000 * 1e9 * 1e-18 * 2000 * 30.4375);
    // At 10,000 a day, size 4 is 1.8% of transactions and this run saw it once: not projected.
    const busy = r.projection.rows.find((x) => x.recordsPerDay === 10_000);
    expect(busy).toMatchObject({ covered: false, gasPerRecord: null, perRecordUsd: null });
    expect(reportMarkdown(r)).toContain("not seen in this run");
  });

  test("batch sizes: one plus a Poisson count, everything from 50 up in the last", () => {
    for (const mu of [0, 0.0116, 0.58, 5, 60]) {
      const mix = batchSizes(mu);
      expect(mix).toHaveLength(50);
      expect(mix.reduce((a, [, p]) => a + p, 0)).toBeCloseTo(1, 9);
    }
    const small = batchSizes(0.58);
    expect(small.reduce((a, [k, p]) => a + k * p, 0)).toBeCloseTo(1.58, 6);
    expect(batchSizes(60).at(-1)?.[1]).toBeGreaterThan(0.9);
  });

  test("block times are corrected by the chain's clock offset", () => {
    const events = log();
    events.splice(events.length - 1, 0, {
      type: "clock",
      at: at(1500),
      samples: 100,
      offsetMs: 5000,
    });
    const r = buildReport(events);
    // The chain ran 5 s ahead, so each record took 5 s less than its block time says.
    expect(r.clockOffsetSeconds).toBe(5);
    expect(r.toChain.p50).toBe(4);
    expect(r.toChain.max).toBe(85);
    expect(reportMarkdown(r)).toContain("ran 5 s ahead of this computer's clock");
  });

  test("a local run shows gas, and no dollar figure", () => {
    const events = log();
    const s = events[0];
    if (s?.type !== "start") throw new Error("no start");
    s.mode = "local";
    const r = buildReport(events);
    expect(r.projection.rows.every((row) => row.perRecordUsd === null)).toBe(true);
    expect(r.projection.rows.every((row) => row.monthlySealsUsd === null)).toBe(true);
    const md = reportMarkdown(r);
    expect(md).toContain("This run was on a local chain");
    expect(md).not.toMatch(/\$[0-9]|[0-9]¢/);
  });

  test("a different ETH price rescales every dollar figure", () => {
    const a = buildReport(log());
    const b = buildReport(log(), 4000);
    expect(b.transactions.totalFeeUsd).toBeCloseTo(a.transactions.totalFeeUsd * 2);
  });
});

describe("receipt fees", () => {
  test("gas at the effective price, plus the layer-1 data fee and the operator fee", () => {
    const base = { from: SIGNER, blockNumber: "0x1", logs: [], status: "0x1" };
    expect(receiptFee({ ...base, gasUsed: "0x64", effectiveGasPrice: "0x3" })).toEqual({
      fee: 300n,
      l1Fee: 0n,
    });
    expect(
      receiptFee({ ...base, gasUsed: "0x64", effectiveGasPrice: "0x3", l1Fee: "0x10" }).fee,
    ).toBe(316n);
    expect(
      receiptFee({
        ...base,
        gasUsed: "0xf4240",
        effectiveGasPrice: "0x0",
        operatorFeeScalar: "0x2",
        operatorFeeConstant: "0x5",
      }).fee,
    ).toBe(7n);
  });
});

describe("statistics", () => {
  test("nearest-rank percentiles and a summary", () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile(v, 100)).toBe(100);
    expect(percentile([], 50)).toBeUndefined();
    expect(summary([3, 1, 2])).toMatchObject({ n: 3, mean: 2, p50: 2, max: 3 });
  });

  test("the seeded generator repeats itself and stays in [0, 1)", () => {
    const a = rng(42);
    const b = rng(42);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});
