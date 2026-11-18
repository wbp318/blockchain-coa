// Static analysis of the contract (plan P10.4; spec 7.6). Runs Slither on CoaRegistry.sol with the
// compiler settings in packages/contracts/hardhat.config.ts and fails on any result that
// packages/contracts/slither-accepted.json does not accept by detector and element; SLITHER.md
// says why each accepted one is not a defect.
//
// Slither is a Python tool, not a dependency of the repository. Install it once, in a virtualenv:
//   pip install slither-analyzer==0.11.6 solc-select==1.2.0
//   solc-select install 0.8.38 && solc-select use 0.8.38
// then: node scripts/check-slither.ts   (SLITHER=<path> names the executable)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const contracts = join(fileURLToPath(import.meta.url), "..", "..", "packages", "contracts");

export interface Result {
  check: string;
  impact: string;
  elements: { type: string; name: string }[];
}
export interface Accepted {
  check: string;
  element: string;
  reason: string;
}

/** Results nobody accepted, and acceptances that no result needs any more. */
export function compare(results: Result[], accepted: Accepted[]) {
  const key = (check: string, element: string) => `${check} ${element}`;
  const allowed = new Set(accepted.map((a) => key(a.check, a.element)));
  const seen = new Set<string>();
  const unaccepted: string[] = [];
  for (const r of results) {
    const k = key(r.check, r.elements[0]?.name ?? "");
    if (allowed.has(k)) seen.add(k);
    else unaccepted.push(`${r.impact} ${k}`);
  }
  const stale = accepted.map((a) => key(a.check, a.element)).filter((k) => !seen.has(k));
  return { unaccepted, stale };
}

/** The compiler settings Hardhat uses, read from its config so the two cannot drift. */
function settings(): { solc: string; runs: string; evm: string } {
  const text = readFileSync(join(contracts, "hardhat.config.ts"), "utf8");
  const get = (name: string) => {
    const m = text.match(new RegExp(`export const ${name} = "?([\\w.]+)"?;`));
    if (m === null) throw new Error(`hardhat.config.ts has no ${name}`);
    return m[1] as string;
  };
  return { solc: get("SOLC_VERSION"), runs: get("OPTIMIZER_RUNS"), evm: get("EVM_VERSION") };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const s = settings();
  const dir = mkdtempSync(join(tmpdir(), "vcoa-slither-"));
  const out = join(dir, "slither.json");
  const r = spawnSync(
    process.env["SLITHER"] ?? "slither",
    [
      "contracts/CoaRegistry.sol",
      "--solc-args",
      `--optimize --optimize-runs ${s.runs} --evm-version ${s.evm}`,
      "--json",
      out,
    ],
    { cwd: contracts, encoding: "utf8" },
  );
  if (r.error !== undefined) {
    console.error(`Slither is not installed (${r.error.message}); see this file's header.`);
    process.exit(2);
  }
  let report: { success: boolean; error: unknown; results: { detectors?: Result[] } };
  try {
    report = JSON.parse(readFileSync(out, "utf8"));
  } catch {
    console.error(`Slither wrote no report (solc ${s.solc} selected?):\n${r.stderr}`);
    process.exit(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!report.success) {
    console.error(`Slither failed: ${JSON.stringify(report.error)}`);
    process.exit(2);
  }
  const policy = JSON.parse(readFileSync(join(contracts, "slither-accepted.json"), "utf8")) as {
    accepted: Accepted[];
  };
  const results = report.results.detectors ?? [];
  const { unaccepted, stale } = compare(results, policy.accepted);
  for (const k of stale) console.log(`note: ${k} is accepted but no longer reported; remove it`);
  for (const k of unaccepted) console.error(`FAIL: ${k}`);
  if (unaccepted.length > 0) {
    console.error(
      `\nSlither: ${unaccepted.length} result(s) not accepted. Fix them, or justify each in SLITHER.md and slither-accepted.json.`,
    );
    process.exit(1);
  }
  console.log(`Slither passed: ${results.length} result(s), all accepted (solc ${s.solc}).`);
}
