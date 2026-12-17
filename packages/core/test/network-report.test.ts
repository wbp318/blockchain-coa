import { describe, expect, test } from "vitest";
import {
  encodeRegistryLog,
  KIND,
  type Log,
  networkReport,
  type RegistryEvent,
  ZERO_HASH,
} from "../src/index.ts";

const DAY = 86400;
const T = Date.UTC(2026, 10, 2) / 1000; // 2 November 2026
const SIGNER = `0x${"22".repeat(20)}` as const;
const h = (n: number) => n.toString(16).padStart(2, "0").repeat(32);
const B1 = h(0xb1);
const B2 = h(0xb2);

let n = 0;
const log = (e: RegistryEvent, at: number): Log =>
  encodeRegistryLog(e, { blockNumber: 100 + n, logIndex: n++, blockTimestamp: at });
const recorded = (
  issuerId: number,
  hash: string,
  kind: number,
  at: number,
  more: { purpose?: number; batchRef?: string; supersedes?: string } = {},
) =>
  log(
    {
      name: "Recorded",
      issuerId,
      recordHash: hash,
      batchRef: more.batchRef ?? ZERO_HASH,
      kind,
      purpose: more.purpose ?? 1,
      fileHash: kind === KIND.Coa ? h(0xf0) : ZERO_HASH,
      supersedes: more.supersedes ?? ZERO_HASH,
      signer: SIGNER,
    },
    at,
  );
const revoked = (issuerId: number, hash: string, at: number) =>
  log(
    { name: "Revoked", issuerId, recordHash: hash, reasonCode: 1, reasonHash: h(0xee), by: SIGNER },
    at,
  );

function world() {
  // Lab 1: a sample, a COA a day later, a retest that supersedes it, and a COA with no sample that
  // the lab revoked. Lab 2: the same batch, tested later. Lab 3: nothing.
  const lab1 = [
    recorded(1, h(1), KIND.Intake, T, { batchRef: B1 }),
    recorded(1, h(2), KIND.Coa, T + DAY, { batchRef: B1 }),
    recorded(1, h(3), KIND.Coa, T + 10 * DAY, { batchRef: B1, purpose: 3, supersedes: h(2) }),
    recorded(1, h(4), KIND.Coa, T + 40 * DAY, { batchRef: B2 }),
    revoked(1, h(4), T + 41 * DAY),
    recorded(1, h(5), KIND.Statement, T + 42 * DAY),
  ];
  const lab2 = [
    recorded(2, h(11), KIND.Intake, T + 5 * DAY, { batchRef: B1 }),
    recorded(2, h(12), KIND.Coa, T + 7 * DAY, { batchRef: B1 }),
  ];
  return [
    { issuerId: 1, name: "Lab One", logs: lab1 },
    { issuerId: 2, logs: lab2 },
    { issuerId: 3, logs: [] },
  ];
}

describe("the regulator's report (14.1)", () => {
  test("counts each lab's records by kind and by month", () => {
    const r = networkReport(world());
    const [one, two, three] = r.labs;
    expect(one).toMatchObject({
      issuerId: 1,
      name: "Lab One",
      records: { intakes: 1, coas: 3, evidenceRoots: 0, statements: 1, seals: 0 },
    });
    expect(one?.byMonth).toEqual([
      { month: "2026-11", intakes: 1, coas: 2, statements: 0 },
      { month: "2026-12", intakes: 0, coas: 1, statements: 1 },
    ]);
    expect(two?.records).toMatchObject({ intakes: 1, coas: 1 });
    expect(three?.records).toEqual({
      intakes: 0,
      coas: 0,
      evidenceRoots: 0,
      statements: 0,
      seals: 0,
    });
    expect(three?.coas.retestRate).toBeNull();
    expect(r.source).toEqual({ labs: 3, events: 8 });
  });

  test("a month that is over with COAs and no Statement is named; one with a Statement, or not over, is not", () => {
    const after = Date.UTC(2027, 0, 5) / 1000;
    const [one, two] = networkReport(world(), { now: after }).labs;
    // Lab 1 recorded a Statement in December and none in November; lab 2 recorded none at all.
    expect(one?.silentMonths).toEqual(["2026-11"]);
    expect(two?.silentMonths).toEqual(["2026-11"]);
    // In the middle of December, December is not over and so is not named.
    const mid = networkReport(world(), { now: Date.UTC(2026, 11, 20) / 1000 }).labs[0];
    expect(mid?.silentMonths).toEqual(["2026-11"]);
    // Without a time, nothing is named: whether a month is over is not on the chain.
    expect(networkReport(world()).labs[0]?.silentMonths).toEqual([]);
  });

  test("retests, supersession and revocation, each over the lab's COAs", () => {
    const one = networkReport(world()).labs[0];
    expect(one?.coas).toEqual({
      total: 3,
      byPurpose: { "1": 2, "3": 1 },
      retests: 1,
      retestRate: 0.3333,
      superseded: 1, // the first COA, by the retest
      supersessionRate: 0.3333,
      revoked: 1,
      revocationRate: 0.3333,
    });
  });

  test("time from the latest sample under a batch to its COA; a COA with no sample is unmatched", () => {
    const [one, two] = networkReport(world()).labs;
    // Lab 1: one day (first COA) and ten days (the retest, from the same sample); the third has none.
    expect(one?.intakeToReport).toEqual({
      matched: 2,
      unmatched: 1,
      medianSeconds: DAY,
      p90Seconds: 10 * DAY,
    });
    expect(two?.intakeToReport).toEqual({
      matched: 1,
      unmatched: 0,
      medianSeconds: 2 * DAY,
      p90Seconds: 2 * DAY,
    });
  });

  test("a batch two labs recorded under is shown, with who", () => {
    const { batches } = networkReport(world());
    expect(batches.withReference).toBe(2);
    expect(batches.atMoreThanOneLab).toBe(1);
    expect(batches.shared).toEqual([{ batchRef: B1, labs: [1, 2], intakes: 2, coas: 3 }]);
  });

  test("a window counts only records recorded in it, and a supersession later still counts", () => {
    const r = networkReport(world(), { from: T, to: T + 2 * DAY });
    const one = r.labs[0];
    expect(one?.records).toMatchObject({ intakes: 1, coas: 1 });
    expect(one?.coas.superseded).toBe(1); // superseded on day 10, after the window
    expect(r.batches.atMoreThanOneLab).toBe(0); // lab 2 recorded on day 5
    expect(r).toMatchObject({ from: T, to: T + 2 * DAY });
  });

  test("logs of another issuer are not a lab's, and the report holds no result and is stable", () => {
    const w = world();
    const mixed = [{ issuerId: 3, logs: [...(w[0]?.logs ?? [])] }, ...w.slice(1, 2)];
    expect(networkReport(mixed as never).labs[0]?.records.coas).toBe(0);
    const a = networkReport(world());
    expect(JSON.stringify(a)).toBe(JSON.stringify(networkReport(world())));
    expect(JSON.stringify(a)).not.toMatch(/result|analyte/i);
  });
});
