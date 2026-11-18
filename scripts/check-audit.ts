// Dependency audit (plan P10.3; spec 10.1, T18). Asks the npm registry's advisory database about
// every installed dependency (`pnpm audit`), once for the whole workspace and once for production
// dependencies only, and fails on an advisory at audit-policy.json's failAt severity or above
// unless the policy accepts it: with a reason, a review date that has not passed, and, for a
// development-only acceptance, only while the package stays out of production code.
//
//   node scripts/check-audit.ts           # the check (needs the registry)
//   node scripts/check-audit.ts --json    # the decision as JSON
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** One advisory as `pnpm audit --json` reports it (the fields this check reads). */
export interface Advisory {
  github_advisory_id: string;
  module_name: string;
  severity: Severity;
  title: string;
  url: string;
  vulnerable_versions: string;
  findings: { version: string; paths: string[] }[];
}

export interface AuditReport {
  advisories: Record<string, Advisory>;
}

export interface Acceptance {
  advisory: string;
  package: string;
  versions: string;
  scope: "dev" | "prod";
  reason: string;
  /** YYYY-MM-DD: look again by then; past it, the acceptance no longer holds. */
  reviewBy: string;
}

export interface Policy {
  failAt: Severity;
  accepted: Acceptance[];
}

export interface Decision {
  failures: string[];
  accepted: string[];
  notes: string[];
}

const rank = (s: Severity) => SEVERITIES.indexOf(s);
const describe = (a: Advisory) =>
  `${a.severity} ${a.github_advisory_id} in ${a.module_name}@${[...new Set(a.findings.map((f) => f.version))].join(",")}: ${a.title} (${a.url})`;

/** The decision for an audit of the whole workspace and one of production dependencies only. */
export function evaluate(
  all: AuditReport,
  prod: AuditReport,
  policy: Policy,
  today: string,
): Decision {
  const failures: string[] = [];
  const accepted: string[] = [];
  const notes: string[] = [];
  const inProd = new Set(Object.values(prod.advisories).map((a) => a.github_advisory_id));
  const seen = new Set<string>();
  for (const e of policy.accepted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.reviewBy) || e.reason.trim() === "")
      failures.push(`audit-policy.json: ${e.advisory} needs a reason and a reviewBy date`);
  }
  for (const a of Object.values(all.advisories)) {
    if (rank(a.severity) < rank(policy.failAt)) {
      notes.push(describe(a));
      continue;
    }
    const e = policy.accepted.find(
      (x) => x.advisory === a.github_advisory_id && x.package === a.module_name,
    );
    if (e === undefined) {
      failures.push(
        `${describe(a)}${inProd.has(a.github_advisory_id) ? " [production]" : " [development]"}`,
      );
      continue;
    }
    seen.add(`${e.advisory}:${e.package}`);
    if (e.reviewBy < today)
      failures.push(`${describe(a)}: accepted until ${e.reviewBy}, which has passed; review it`);
    else if (e.scope === "dev" && inProd.has(a.github_advisory_id))
      failures.push(`${describe(a)}: accepted for development only, but it now reaches production`);
    else accepted.push(`${describe(a)}: accepted until ${e.reviewBy}. ${e.reason}`);
  }
  for (const e of policy.accepted) {
    if (!seen.has(`${e.advisory}:${e.package}`))
      notes.push(
        `${e.advisory} (${e.package}) is no longer reported; remove it from audit-policy.json`,
      );
  }
  return { failures, accepted, notes };
}

/** `pnpm audit --json`, which exits non-zero whenever it finds anything. */
function audit(prodOnly: boolean): AuditReport {
  const args = ["audit", "--json", ...(prodOnly ? ["--prod"] : [])];
  const r = spawnSync("pnpm", args, {
    encoding: "utf8",
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  let report: Partial<AuditReport> & { error?: unknown };
  try {
    report = JSON.parse(r.stdout) as Partial<AuditReport>;
  } catch {
    throw new Error(`pnpm ${args.join(" ")} gave no report: ${(r.stderr || r.stdout).trim()}`);
  }
  if (report.advisories === undefined)
    throw new Error(`pnpm ${args.join(" ")} failed: ${JSON.stringify(report.error ?? report)}`);
  return { advisories: report.advisories };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const policy = JSON.parse(
    readFileSync(new URL("../audit-policy.json", import.meta.url), "utf8"),
  ) as Policy;
  const today = new Date().toISOString().slice(0, 10);
  const d = evaluate(audit(false), audit(true), policy, today);
  if (process.argv.includes("--json")) console.log(JSON.stringify(d, null, 2));
  else {
    for (const a of d.accepted) console.log(`accepted: ${a}`);
    for (const n of d.notes) console.log(`note: ${n}`);
    for (const f of d.failures) console.error(`FAIL: ${f}`);
    console.log(
      d.failures.length === 0
        ? `Dependency audit passed (${d.accepted.length} accepted, ${d.notes.length} note(s)).`
        : `\nDependency audit failed: ${d.failures.length} problem(s). Update or override the dependency, or accept it in audit-policy.json with a reason and a review date.`,
    );
  }
  process.exit(d.failures.length === 0 ? 0 : 1);
}
