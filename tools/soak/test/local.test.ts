// A short soak run end to end (plan P8.9): a local chain mining a block a second, the API over HTTP
// with an API key, and the worker on a real clock. Every record the lab accepted reaches the chain,
// each COA after its own intake, the receipts account for every wei the signer spent, and the
// report rebuilt from the log alone is the one the run wrote.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readEvents, type SoakEvent } from "../src/events.ts";
import { type LocalLab, startLocalLab } from "../src/local.ts";
import { buildReport } from "../src/report.ts";
import { runSoak } from "../src/soak.ts";

let lab: LocalLab;
beforeAll(async () => {
  lab = await startLocalLab({ blockSeconds: 1, tickMs: 200 });
});
afterAll(async () => {
  await lab?.stop();
});

test("a short run: every record on the chain, intakes first, and the fees all accounted for", async () => {
  const out = mkdtempSync(join(tmpdir(), "vcoa-soak-test-"));
  const recordsPerDay = 10_000;
  const speed = 100;
  // About 70 arrivals at 11.6 a second; a COA waits 120 simulated seconds, 1.2 s here.
  const hours = 6 / 3600;
  const report = await runSoak({
    out,
    mode: "local",
    api: lab.api,
    key: lab.key,
    rpc: lab.rpc,
    chain: lab.chain,
    config: { recordsPerDay, speed, coaDelaySeconds: 120, hours, seed: 7, ethUsd: 2130 },
    pollSeconds: 0.5,
    balanceSeconds: 1,
    drainSeconds: 90,
  });

  expect(report.records.refused).toBe(0);
  expect(report.records.intakes).toBeGreaterThan(20);
  expect(report.records.coas).toBeGreaterThan(10);
  expect(report.records.pending).toBe(0);
  expect(report.records.onChain).toBe(report.records.queued);
  expect(report.records.other).toBe(0);
  expect(report.transactions.count).toBeGreaterThan(1);
  expect(report.transactions.gasPerRecord.mean).toBeGreaterThan(50_000);
  // A local chain has no layer-1 fee, so the receipts must match the balance to the wei.
  expect(report.transactions.l1Share).toBe(0);
  expect(report.balance).not.toBeNull();
  expect(report.balance?.differenceWei).toBe("0");
  expect(BigInt(report.balance?.spentWei ?? "0")).toBeGreaterThan(0n);

  const events = readEvents(join(out, "events.jsonl"));
  const blockOf = new Map<string, number>();
  for (const e of events) if (e.type === "tx") for (const h of e.records) blockOf.set(h, e.block);
  const intakeHash = new Map(
    events.flatMap((e) => (e.type === "intake" ? [[e.intakeId, e.recordHash] as const] : [])),
  );
  const coas = events.filter((e): e is Extract<SoakEvent, { type: "coa" }> => e.type === "coa");
  for (const c of coas) {
    const intakeBlock = blockOf.get(intakeHash.get(c.intakeId) as string) as number;
    expect(blockOf.get(c.recordHash)).toBeGreaterThan(intakeBlock);
  }
  // Request to block, with the chain's clock aligned to this computer's: Hardhat's block times
  // drift seconds from the wall clock, and uncorrected the median came out below zero.
  expect(report.toChain.n).toBe(report.records.queued);
  expect(events.some((e) => e.type === "clock")).toBe(true);
  expect(report.toChain.p50).toBeGreaterThan(0);
  expect(report.toChain.p50).toBeLessThan(30);
  expect(events.filter((e) => e.type === "api-error")).toEqual([]);

  // The report is the log's: rebuilt from the file alone, it is the same.
  expect(buildReport(events)).toEqual(report);
  expect(JSON.parse(readFileSync(join(out, "report.json"), "utf8"))).toEqual(report);
  expect(existsSync(join(out, "report.md"))).toBe(true);
  expect(readFileSync(join(out, "report.md"), "utf8")).toContain("This run was on a local chain");
});
