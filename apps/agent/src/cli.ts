// The coa-agent command line (spec 9.6; plan P9.3).
//
// The API key is read from the environment (COA_AGENT_KEY) or from a file (--key-file), never from
// a command-line option, which other users of the computer can see in its process list.
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { EVIDENCE_KINDS } from "@vcoa/core";
import { AgentApi } from "./api.ts";
import { sha256Text } from "./files.ts";
import { lineLog } from "./log.ts";
import { Notarizer } from "./notarize.ts";
import { qualify } from "./qualify/qualify.ts";
import { reportMarkdown } from "./qualify/report.ts";
import { AGENT_VERSION } from "./version.ts";
import { CoaWatcher } from "./watch-coas.ts";

export const USAGE = `coa-agent ${AGENT_VERSION}: the bridge from a lab's instruments and LIMS to its Verified COA service.

Usage:
  coa-agent watch-coas <dir> [--once] [--settle <s>] [--interval <s>]
      Upload each PDF dropped in <dir> with its same-named JSON sidecar as a draft COA, then
      move both to <dir>/processed (or <dir>/failed, with the reason). Runs until stopped.
  coa-agent notarize <dir> [--watch] [--kind <kind>] [--instrument <name>] [--sample-ids <re>]
                     [--settle <s>] [--interval <s>] [--dry-run]
      Hash each run in an instrument's data folder (each folder or file directly in <dir>) once
      it has been still for the settle time, and submit its manifest (path, size, SHA-256) as
      an evidence leaf. File contents never leave this computer.
  coa-agent qualify --api <url> --organization <id> --email <email> [--rpc <url>]...
                    [--verifier-hash <hash>] [--name <name>] [--title <title>] [--out <dir>]
      The qualification run: take a test sample through intake, a COA, a correction, and a
      withdrawal on this lab's deployment, check each on the chain, and write a dated report
      (qualification-<run>.md and .json). Signs in as you: the password comes from
      COA_QUALIFY_PASSWORD or is asked for, and codes from your authenticator are asked for.
      Needs the receiver, publisher, approver, and auditor roles.

Options:
  --api <url>          The lab's API, e.g. https://api.lab.example (or COA_AGENT_API)
  --key-file <path>    A file holding the API key (or COA_AGENT_KEY)
  --state-dir <dir>    Where the agent keeps its state and spool (default %LOCALAPPDATA%\\coa-agent)
  --settle <seconds>   How long files must be still (notarize 600, watch-coas 30)
  --interval <seconds> Time between passes (notarize --watch 60, watch-coas 15)
  --once               watch-coas: one pass, then exit
  --watch              notarize: keep going, a pass every interval
  --kind <kind>        notarize: ${EVIDENCE_KINDS.filter((k) => k !== "audit-log").join(", ")} (default raw-data)
  --instrument <name>  notarize: the instrument, recorded in each leaf
  --sample-ids <re>    notarize: a regular expression for the lab sample IDs in each file path
                       of a run; its first group, or the whole match, is an ID. The IDs go in
                       the leaf, so the console finds the evidence by sample. E.g. "(L\\d{6})"
  --dry-run            notarize: print the manifests it would send; send and remember nothing
  --organization <id>  qualify: the organization ID you sign in with
  --email <email>      qualify: your email
  --rpc <url>          qualify: a chain endpoint to check with; give two, from different
                       providers (default: those the deployment suggests)
  --verifier-hash <h>  qualify: the verifier build hash in the release notes
  --jurisdiction <j>   qualify: the tracking jurisdiction, e.g. US-TX, if the profile and the
                       lab's licences give none
  --name, --title      qualify: your name and title, for the test COA's approval line
  --out <dir>          qualify: where to write the report (default: this folder)
  --dev                qualify, development only: http://localhost hosts and one chain endpoint
  --version, --help

Exit codes: 0 done, 1 something was refused or failed, 2 usage error.`;

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  env: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
  /** Waits between passes; resolves early when `signal` is aborted. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Aborted to stop a watch after the pass in progress. */
  signal?: AbortSignal;
  /** Retry waits inside the API client (tests make them instant). */
  backoffMs?: number;
  /** A question for the person at the keyboard; `hidden` for a password. */
  ask?: (prompt: string, hidden: boolean) => Promise<string>;
}

class UsageError extends Error {}

const OPTIONS = {
  api: { type: "string" },
  "key-file": { type: "string" },
  "state-dir": { type: "string" },
  settle: { type: "string" },
  interval: { type: "string" },
  once: { type: "boolean" },
  watch: { type: "boolean" },
  kind: { type: "string" },
  instrument: { type: "string" },
  "sample-ids": { type: "string" },
  "dry-run": { type: "boolean" },
  organization: { type: "string" },
  email: { type: "string" },
  rpc: { type: "string", multiple: true },
  "verifier-hash": { type: "string" },
  jurisdiction: { type: "string" },
  name: { type: "string" },
  title: { type: "string" },
  out: { type: "string" },
  dev: { type: "boolean" },
  "record-timeout": { type: "string" },
  version: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

/**
 * The key goes with every request, so the API is reached over HTTPS; plain HTTP only to this
 * computer, as in development (spec 9.6).
 */
function checkApiAddress(base: string): void {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new UsageError(`--api is not a URL: ${base}`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "https:" || (url.protocol === "http:" && local)) return;
  throw new UsageError(
    `the API must be https:// (plain http:// only to this computer), so the key never crosses a network in the clear: ${base}`,
  );
}

/** `--sample-ids`: a regular expression for the lab sample IDs in a run's file paths. */
function samplePattern(v: string): RegExp {
  let re: RegExp;
  try {
    re = new RegExp(v, "u");
  } catch (e) {
    throw new UsageError(`--sample-ids is not a regular expression: ${(e as Error).message}`);
  }
  if (re.test("")) throw new UsageError("--sample-ids matches nothing at all; it must match an ID");
  return re;
}

function seconds(v: string | undefined, fallback: number, name: string): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`--${name} takes a number of seconds`);
  return n;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal?.aborted) return done();
    const t = setTimeout(done, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        done();
      },
      { once: true },
    );
  });

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`coa-agent: ${e.message}`);
      io.err("Run coa-agent --help for usage.");
      return 2;
    }
    io.err(`coa-agent: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values: v, positionals } = parsed;
  if (v.version) {
    io.out(AGENT_VERSION);
    return 0;
  }
  if (v.help || positionals.length === 0) {
    io.out(USAGE);
    return v.help ? 0 : 2;
  }
  const [command, dirArg, ...extra] = positionals;
  const QUALIFY_FLAGS = [
    "organization",
    "email",
    "rpc",
    "verifier-hash",
    "jurisdiction",
    "name",
    "title",
    "out",
    "dev",
    "record-timeout",
  ];
  if (command === "qualify") {
    if (dirArg !== undefined) throw new UsageError(`unexpected ${[dirArg, ...extra].join(" ")}`);
    return qualifyCommand(v, io);
  }
  for (const f of QUALIFY_FLAGS) {
    if (v[f as keyof typeof v] !== undefined) throw new UsageError(`--${f} is for qualify`);
  }
  if (command !== "watch-coas" && command !== "notarize") {
    throw new UsageError(`unknown command ${command}`);
  }
  if (dirArg === undefined) throw new UsageError(`${command} needs a folder`);
  if (extra.length > 0) throw new UsageError(`unexpected ${extra.join(" ")}`);
  const only = (flag: string, cmd: string) => {
    if (v[flag as keyof typeof v] !== undefined && command !== cmd) {
      throw new UsageError(`--${flag} is for ${cmd}`);
    }
  };
  only("once", "watch-coas");
  for (const f of ["watch", "kind", "instrument", "sample-ids", "dry-run"]) only(f, "notarize");

  const dir = resolve(dirArg);
  const s = await stat(dir).catch(() => undefined);
  if (!s?.isDirectory()) throw new UsageError(`${dirArg} is not a folder`);
  const now = io.now ?? Date.now;
  const log = lineLog(io.out, now);
  const sleep = io.sleep ?? defaultSleep;
  const dryRun = v["dry-run"] === true;

  let api: AgentApi | undefined;
  if (!dryRun) {
    const base = v.api ?? io.env["COA_AGENT_API"];
    if (!base) throw new UsageError("say where the API is: --api <url> or COA_AGENT_API");
    checkApiAddress(base);
    let key = io.env["COA_AGENT_KEY"];
    if (v["key-file"] !== undefined) {
      key = (
        await readFile(v["key-file"], "utf8").catch(() => {
          throw new UsageError(`cannot read the key file ${v["key-file"]}`);
        })
      ).trim();
    }
    if (!key) throw new UsageError("no API key: set COA_AGENT_KEY or use --key-file <path>");
    api = new AgentApi({
      base,
      key,
      ...(io.fetch ? { fetch: io.fetch } : {}),
      ...(io.backoffMs === undefined ? {} : { backoffMs: io.backoffMs }),
    });
  }

  if (command === "watch-coas") {
    const watcher = new CoaWatcher({
      dir,
      api: api as AgentApi,
      settleSeconds: seconds(v.settle, 30, "settle"),
      now,
      log,
    });
    const interval = seconds(v.interval, 15, "interval") * 1000;
    log("info", "watching for COAs", { dir });
    let failed = false;
    for (;;) {
      const r = await watcher.pass();
      failed ||= r.failed.length > 0;
      if (v.once || io.signal?.aborted) return failed ? 1 : 0;
      await sleep(interval, io.signal);
      if (io.signal?.aborted) return 0;
    }
  }

  const kind = v.kind ?? "raw-data";
  if (!(EVIDENCE_KINDS as readonly string[]).includes(kind) || kind === "audit-log") {
    throw new UsageError(
      `--kind is one of ${EVIDENCE_KINDS.filter((k) => k !== "audit-log").join(", ")}`,
    );
  }
  const stateRoot =
    v["state-dir"] ??
    (io.env["LOCALAPPDATA"]
      ? join(io.env["LOCALAPPDATA"], "coa-agent")
      : join(homedir(), ".coa-agent"));
  // One state folder per data folder; Windows paths compare without case.
  const id = sha256Text(process.platform === "win32" ? dir.toLowerCase() : dir).slice(0, 16);
  const notarizer = new Notarizer({
    dir,
    stateDir: join(stateRoot, `notarize-${id}`),
    ...(api ? { api } : {}),
    kind,
    ...(v.instrument === undefined ? {} : { instrument: v.instrument }),
    ...(v["sample-ids"] === undefined ? {} : { sampleIds: samplePattern(v["sample-ids"]) }),
    host: hostname(),
    software: `coa-agent/${AGENT_VERSION}`,
    settleSeconds: seconds(v.settle, 600, "settle"),
    now,
    log,
    dryRun,
    print: io.out,
  });
  const interval = seconds(v.interval, 60, "interval") * 1000;
  if (v.watch) log("info", "notarizing", { dir, state: join(stateRoot, `notarize-${id}`) });
  let refused = false;
  for (;;) {
    const r = await notarizer.pass();
    refused ||= r.refused.length > 0;
    if (!v.watch) {
      if (r.settling.length > 0) {
        log("info", "runs still settling; run again later", { runs: r.settling.length });
      }
      if (r.spooled > 0)
        log("warn", "manifests wait in the spool for the API", { waiting: r.spooled });
      return refused ? 1 : 0;
    }
    if (io.signal?.aborted) return 0;
    await sleep(interval, io.signal);
    if (io.signal?.aborted) return 0;
  }
}

/** A question at the keyboard; a password is not echoed. */
async function askAtKeyboard(prompt: string, hidden: boolean): Promise<string> {
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    const out = rl as unknown as { _writeToOutput: (s: string) => void };
    out._writeToOutput = (s: string) => {
      if (s.startsWith(prompt)) process.stdout.write(prompt);
    };
  }
  return new Promise((done) =>
    rl.question(prompt, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      done(answer);
    }),
  );
}

type Values = ReturnType<
  typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>
>["values"];

/** coa-agent qualify (plan P10.6; docs/validation/qualification.md). */
async function qualifyCommand(v: Values, io: Io): Promise<number> {
  for (const f of [
    "once",
    "watch",
    "kind",
    "instrument",
    "dry-run",
    "settle",
    "interval",
    "key-file",
    "state-dir",
  ]) {
    if (v[f as keyof Values] !== undefined) throw new UsageError(`--${f} is not for qualify`);
  }
  const base = v.api ?? io.env["COA_AGENT_API"];
  if (!base) throw new UsageError("say where the lab's console is: --api <url>");
  checkApiAddress(base);
  if (!v.organization)
    throw new UsageError("qualify needs --organization, the ID you sign in with");
  if (!v.email) throw new UsageError("qualify needs --email");
  const ask = io.ask ?? askAtKeyboard;
  const password = io.env["COA_QUALIFY_PASSWORD"] || (await ask("Password: ", true));
  const timeout = seconds(v["record-timeout"], 600, "record-timeout") * 1000;
  const now = io.now ?? Date.now;
  const report = await qualify(
    {
      api: base,
      organization: v.organization,
      email: v.email,
      password,
      ...(v.rpc ? { rpc: v.rpc } : {}),
      ...(v["verifier-hash"] ? { verifierHash: v["verifier-hash"] } : {}),
      ...(v.jurisdiction ? { jurisdiction: v.jurisdiction } : {}),
      ...(v.name ? { name: v.name } : {}),
      ...(v.title ? { title: v.title } : {}),
      ...(v.dev ? { dev: true } : {}),
      recordTimeoutMs: timeout,
    },
    {
      code: () => ask("Code from your authenticator: ", false),
      log: (line) => io.out(line),
      now,
      ...(io.fetch ? { fetch: io.fetch } : {}),
      ...(io.sleep ? { sleep: (ms: number) => (io.sleep as NonNullable<Io["sleep"]>)(ms) } : {}),
    },
  );
  const dir = resolve(v.out ?? ".");
  await mkdir(dir, { recursive: true });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const name = `qualification-${report.run}`;
  const sha256 = createHash("sha256").update(json).digest("hex");
  await writeFile(join(dir, `${name}.json`), json);
  await writeFile(
    join(dir, `${name}.md`),
    reportMarkdown(report, { name: `${name}.json`, sha256 }),
  );
  io.out(
    `Qualification ${report.outcome === "pass" ? "PASSED" : "FAILED"}. Report: ${join(dir, `${name}.md`)}`,
  );
  return report.outcome === "pass" ? 0 : 1;
}
