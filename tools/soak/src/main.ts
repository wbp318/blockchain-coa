// The soak test (plan P8.9). Three commands:
//
//   soak run    --api <url> --rpc <url> [--verify <url>] [--seal-rpc <url>]
//               [--records-per-day 10000] [--hours 72] [--eth-usd 2130] [--out <dir>]
//       Against a deployed lab, such as staging on the public test networks. The API key comes
//       from VCOA_SOAK_KEY (never a flag, so it stays out of shell history). Start it again with
//       the same --out to resume a run that stopped.
//
//   soak local  [--records 2000] [--records-per-day 10000] [--speed 100] [--block-seconds 2]
//       A whole lab on this computer, with arrivals `speed` times faster than real time.
//
//   soak report <dir> [--eth-usd 2130]
//       Rebuild report.md and report.json from a run's event log, at any time, even mid-run.
import { parseArgs } from "node:util";
import { readEvents } from "./events.ts";
import { startLocalLab } from "./local.ts";
import { runSoak, writeReport } from "./soak.ts";

const [command, ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    api: { type: "string" },
    verify: { type: "string" },
    rpc: { type: "string" },
    "seal-rpc": { type: "string" },
    "records-per-day": { type: "string", default: "10000" },
    hours: { type: "string", default: "72" },
    records: { type: "string", default: "2000" },
    speed: { type: "string", default: "100" },
    "block-seconds": { type: "string", default: "2" },
    "eth-usd": { type: "string", default: "2130" },
    "coa-delay": { type: "string", default: "600" },
    seed: { type: "string", default: "1" },
    poll: { type: "string" },
    "block-tag": { type: "string" },
    "pdf-kb": { type: "string", default: "2" },
    concurrency: { type: "string", default: "8" },
    out: { type: "string" },
  },
});

const n = (k: keyof typeof values) => Number(values[k]);
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
let stopping = false;
process.on("SIGINT", () => {
  if (stopping) process.exit(130);
  stopping = true;
  console.log("Stopping: no more arrivals; writing the report. Ctrl-C again to quit at once.");
});
const say = (m: string) => console.log(m);

if (command === "run") {
  const key = process.env["VCOA_SOAK_KEY"];
  if (!values.api || !values.rpc || !key) {
    console.error("soak run needs --api, --rpc, and the API key in VCOA_SOAK_KEY");
    process.exit(2);
  }
  const blockTag = values["block-tag"];
  if (blockTag !== undefined && blockTag !== "finalized" && blockTag !== "latest") {
    console.error("--block-tag is finalized or latest");
    process.exit(2);
  }
  const report = await runSoak({
    out: values.out ?? `soak-output/${stamp}`,
    mode: "network",
    api: values.api,
    ...(values.verify ? { verify: values.verify } : {}),
    key,
    rpc: values.rpc,
    ...(values["seal-rpc"] ? { sealRpc: values["seal-rpc"] } : {}),
    config: {
      recordsPerDay: n("records-per-day"),
      speed: 1,
      coaDelaySeconds: n("coa-delay"),
      hours: n("hours"),
      seed: n("seed"),
      ethUsd: n("eth-usd"),
    },
    pollSeconds: values.poll ? Number(values.poll) : 15,
    ...(blockTag ? { blockTag } : {}),
    pdfKb: n("pdf-kb"),
    concurrency: n("concurrency"),
    log: say,
    stopped: () => stopping,
  });
  summary(report);
} else if (command === "local") {
  const recordsPerDay = n("records-per-day");
  const speed = n("speed");
  const hours = n("records") / ((recordsPerDay * speed) / 86_400) / 3600;
  const lab = await startLocalLab({ blockSeconds: n("block-seconds"), log: say });
  try {
    const out = values.out ?? `soak-output/local-${stamp}`;
    const report = await runSoak({
      out,
      mode: "local",
      api: lab.api,
      key: lab.key,
      rpc: lab.rpc,
      chain: lab.chain,
      config: {
        recordsPerDay,
        speed,
        coaDelaySeconds: n("coa-delay"),
        hours,
        seed: n("seed"),
        ethUsd: n("eth-usd"),
      },
      pollSeconds: values.poll ? Number(values.poll) : 1,
      balanceSeconds: 30,
      drainSeconds: 120,
      pdfKb: n("pdf-kb"),
      concurrency: n("concurrency"),
      log: say,
      stopped: () => stopping,
    });
    summary(report);
    say(`Report: ${out}/report.md`);
  } finally {
    await lab.stop();
  }
} else if (command === "report") {
  const dir = positionals[0];
  if (!dir) {
    console.error("soak report <dir>");
    process.exit(2);
  }
  const report = writeReport(
    dir,
    readEvents(`${dir}/events.jsonl`),
    values["eth-usd"] === "2130" ? undefined : n("eth-usd"),
  );
  summary(report);
  say(`Report: ${dir}/report.md`);
} else {
  console.error("soak run | local | report  (see tools/soak/README.md)");
  process.exit(2);
}

function summary(r: ReturnType<typeof writeReport>) {
  const share = r.withinTarget.share;
  say(
    `${r.records.onChain} of ${r.records.queued} records on the chain, ${r.records.pending} pending, ${r.records.refused} refused; ` +
      `${share === null ? "–" : `${(share * 100).toFixed(1)}%`} within ${r.withinTarget.seconds} s; ` +
      `${r.transactions.count} transactions, ${r.transactions.recordsPerTx.mean?.toFixed(2) ?? "–"} records each.`,
  );
  if (r.balance && BigInt(r.balance.differenceWei) !== 0n)
    say(`The receipts and the signer's balance differ by ${r.balance.differenceWei} wei.`);
}
