// A soak run (plan P8.9): the driver sends records to the lab's API at the target rate while the
// chain watch reads what landed, then the run waits for the stragglers and writes the report.
// Everything goes through the event log first, so a run stopped by a crash or a reboot resumes
// where it left off when started again with the same output directory.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LabApi } from "./api.ts";
import { type Clock, Driver, realClock } from "./driver.ts";
import { type ChainRef, EVENTS_FILE, EventLog, type RunConfig } from "./events.ts";
import { buildReport, type Report, reportMarkdown } from "./report.ts";
import { ChainWatch, pollSeals, rpcClient } from "./watch.ts";

export interface SoakOptions {
  out: string;
  mode: "network" | "local";
  /** The base of the lab's API (/api/v1). */
  api: string;
  /** The lab's verification host (/public/v1); default the API's base. */
  verify?: string;
  /** An API key with intake:write, coa:write, coa:publish, and read; automatic publishing on. */
  key: string;
  rpc: string;
  /** The seal chain's endpoint, to measure what seals cost. */
  sealRpc?: string;
  /** Default: the lab's /public/v1/config. */
  chain?: ChainRef;
  config: RunConfig;
  pollSeconds?: number;
  balanceSeconds?: number;
  sealSeconds?: number;
  /** After the last arrival, how long to wait for records still pending (default 30 minutes). */
  drainSeconds?: number;
  blockTag?: "finalized" | "latest";
  concurrency?: number;
  pdfKb?: number;
  chunk?: number;
  clock?: Clock;
  log?: (message: string) => void;
  /** Stop early (Ctrl-C): no more arrivals and no waiting; the report covers what happened. */
  stopped?: () => boolean;
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function runSoak(o: SoakOptions): Promise<Report> {
  const clock = o.clock ?? realClock;
  const say = o.log ?? (() => {});
  mkdirSync(o.out, { recursive: true });
  const log = new EventLog(join(o.out, EVENTS_FILE));
  const client = rpcClient(o.rpc);
  const verify = (o.verify ?? o.api).replace(/\/+$/, "");

  let start = log.events.find((e) => e.type === "start");
  if (start === undefined) {
    const chain = o.chain ?? (await chainFromLab(verify));
    const rpcChain = await client.getChainId();
    if (rpcChain !== chain.chainId)
      throw new Error(`the RPC endpoint is chain ${rpcChain}, the lab's is ${chain.chainId}`);
    const probe = new ChainWatch({
      client,
      chain,
      fromBlock: 0,
      log: { events: [], emit: () => {} },
      ...(o.blockTag ? { blockTag: o.blockTag } : {}),
    });
    const now = clock.now();
    start = {
      type: "start",
      at: iso(now),
      run: Math.floor(Math.random() * 36 ** 6)
        .toString(36)
        .padStart(6, "0"),
      mode: o.mode,
      config: o.config,
      chain,
      fromBlock: await probe.head(),
      endsAt: iso(now + o.config.hours * 3_600_000),
    };
    log.emit(start);
    say(`Run ${start.run}: until ${start.endsAt}, output in ${o.out}`);
  } else {
    log.emit({ type: "resume", at: iso(clock.now()) });
    say(`Resuming run ${start.type === "start" ? start.run : ""}`);
  }
  if (start.type !== "start") throw new Error("unreachable");
  const { run, chain, fromBlock } = start;
  const endsAtMs = Date.parse(start.endsAt);
  const startMs = Date.parse(start.at);

  const api = new LabApi({ base: o.api, key: o.key });
  const driver = new Driver({
    api,
    log,
    run,
    config: start.config,
    endsAtMs,
    clock,
    ...(o.concurrency ? { concurrency: o.concurrency } : {}),
    ...(o.pdfKb ? { pdfKb: o.pdfKb } : {}),
    ...(o.stopped ? { stopped: o.stopped } : {}),
  });
  const watch = new ChainWatch({
    client,
    chain,
    fromBlock,
    log,
    clock,
    ...(o.chunk ? { chunk: o.chunk } : {}),
    ...(o.blockTag ? { blockTag: o.blockTag } : {}),
  });
  const sealClient = o.sealRpc ? rpcClient(o.sealRpc) : undefined;

  const pending = () => {
    const queued = new Set<string>();
    for (const e of log.events)
      if (e.type === "intake" || e.type === "coa") queued.add(e.recordHash);
    for (const e of log.events) if (e.type === "tx") for (const h of e.records) queued.delete(h);
    return queued.size;
  };

  let driving = true;
  const driven = driver.run().finally(() => {
    driving = false;
  });
  const pollMs = (o.pollSeconds ?? 15) * 1000;
  const drainMs = (o.drainSeconds ?? 1800) * 1000;
  let balanceAt = 0;
  let sealsAt = 0;
  let saidAt = 0;
  let hadSigner = watch.signer !== undefined;
  for (;;) {
    try {
      await watch.poll();
      const now = clock.now();
      if (
        watch.signer !== undefined &&
        (!hadSigner || now - balanceAt >= (o.balanceSeconds ?? 3600) * 1000)
      ) {
        await watch.balance();
        balanceAt = now;
        hadSigner = true;
      }
      if (sealClient && now - sealsAt >= (o.sealSeconds ?? 600) * 1000) {
        await pollSeals({ verify, client: sealClient, sinceMs: startMs, log, clock });
        sealsAt = now;
      }
    } catch (e) {
      say(`Chain read failed, will retry: ${e instanceof Error ? e.message : String(e)}`);
    }
    const now = clock.now();
    const left = pending();
    if (now - saidAt >= 60_000) {
      say(
        `${iso(now)}  queued ${count(log.events, "intake") + count(log.events, "coa")}, pending ${left}, scanned to block ${watch.scannedTo}`,
      );
      saidAt = now;
    }
    if (o.stopped?.()) break;
    if (!driving && (left === 0 || now >= Math.max(endsAtMs, startMs) + drainMs)) break;
    await clock.sleep(pollMs);
  }
  await driven;

  // A last balance reading, and the scan carried up to it, so the check covers the whole run.
  if (!o.stopped?.()) {
    try {
      await watch.balance();
      const last = log.events.findLast((e) => e.type === "balance");
      const until = clock.now() + drainMs;
      while (
        last &&
        last.type === "balance" &&
        watch.scannedTo < last.block &&
        clock.now() < until
      ) {
        await clock.sleep(pollMs);
        await watch.poll();
      }
      if (sealClient) await pollSeals({ verify, client: sealClient, sinceMs: startMs, log, clock });
    } catch (e) {
      say(`The last chain read failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  watch.flushClock();
  log.emit({
    type: "stop",
    at: iso(clock.now()),
    reason: o.stopped?.() ? "stopped" : clock.now() >= endsAtMs ? "finished" : "finished early",
  });
  return writeReport(o.out, log.events, o.config.ethUsd);
}

function count(events: readonly { type: string }[], type: string) {
  return events.filter((e) => e.type === type).length;
}

export function writeReport(
  out: string,
  events: Parameters<typeof buildReport>[0],
  ethUsd?: number,
): Report {
  const report = buildReport(events, ethUsd);
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, "report.md"), reportMarkdown(report));
  return report;
}

async function chainFromLab(verify: string): Promise<ChainRef> {
  const r = await fetch(`${verify}/public/v1/config`);
  if (!r.ok) throw new Error(`GET ${verify}/public/v1/config: HTTP ${r.status}`);
  const c = (await r.json()) as ChainRef;
  return { chainId: c.chainId, registry: c.registry.toLowerCase(), issuerId: c.issuerId };
}
