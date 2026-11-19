// The validation pack (plan P10.6; spec 13): what an accredited lab's assessor asks for, built by
// CI from the commit it tested. It holds the user requirements and the traceability matrix, with
// each traced test's result in that run; the qualification procedure and a sample report from a
// run against the local stack; the procedure templates; the change log; the security checklist,
// the threat coverage, and the accessibility audit.
//
// Test results come from VCOA_TEST_RESULTS (vitest.shared.ts, tests/e2e/playwright.config.ts):
// one JSON file per Vitest package and one for the browser tests. Python and Solidity tests, and
// the few run by node:test, report no per-test results; they are shown as passed with their suite
// only when `suite-passed.txt` is in the results folder, which CI writes after `pnpm test` passes.
//
//   node --conditions=source scripts/validation-pack.ts --out <dir> [--results <dir>]
//        [--qualification <report.json>] [--check]
// --check exits 1 if a requirement is untraced, or a traced test failed or did not run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { STEPS } from "../apps/agent/src/qualify/steps.ts";
import { checkRepository, REQUIREMENTS, type TestRef } from "./check-requirements.ts";
import { coverage, testFiles } from "./check-threats.ts";

const root = join(fileURLToPath(import.meta.url), "..", "..");

export interface TestResult {
  /** Repository-relative, with `/`. */
  file: string;
  /** Its describe blocks' titles, then its own. */
  titles: string[];
  status: "passed" | "failed" | "skipped";
}

export type Status = "passed" | "failed" | "skipped" | "not run" | "passed with its suite";

const repoPath = (base: string, p: string) => relative(base, p).split("\\").join("/");

// biome-ignore lint/suspicious/noExplicitAny: reporters' JSON, read field by field
type Json = any;

/** Vitest's JSON reporter: one entry per test, with its describe blocks. */
export function readVitest(json: Json, base = root): TestResult[] {
  return (json.testResults ?? []).flatMap((file: Json) =>
    (file.assertionResults ?? []).map((t: Json) => ({
      file: repoPath(base, resolve(file.name)),
      titles: [...(t.ancestorTitles ?? []), t.title],
      status: t.status === "passed" ? "passed" : t.status === "failed" ? "failed" : "skipped",
    })),
  );
}

/** Playwright's JSON reporter: suites by file, describe blocks within, a result per project. */
export function readPlaywright(json: Json, testDir = "tests/e2e/specs"): TestResult[] {
  const out: TestResult[] = [];
  const walk = (suite: Json, file: string, titles: string[]) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        out.push({
          file,
          titles: [...titles, spec.title],
          status:
            t.status === "skipped"
              ? "skipped"
              : t.status === "expected" || t.status === "flaky"
                ? "passed"
                : "failed",
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, file, [...titles, s.title]);
  };
  for (const s of json.suites ?? []) walk(s, posix.join(testDir, s.file ?? s.title), []);
  return out;
}

export function readResults(dir: string, base = root): TestResult[] {
  if (!existsSync(dir)) return [];
  const read = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  return readdirSync(dir).flatMap((name) => {
    if (/^vitest-.*\.json$/.test(name)) return readVitest(read(name), base);
    if (name === "playwright.json") return readPlaywright(read(name));
    return [];
  });
}

/** A title as written in the source, `${...}` and `%s` standing for whatever they print. */
export function titlePattern(title: string): RegExp {
  const parts = title.split(/\$\{[^}]*\}|%[sdifjo]/);
  return new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`);
}

/** Runners that report no per-test results. */
const SUITE_ONLY =
  /\.py$|\.sol$|^scripts\/|^tests\/e2e\/[^/]+\.test\.ts$|^packages\/contracts\/test\/.*\.ts$/;

export function resultFor(
  ref: TestRef,
  results: TestResult[],
  suitePassed: boolean,
): { status: Status; count: number } {
  if (SUITE_ONLY.test(ref.path)) {
    return { status: suitePassed ? "passed with its suite" : "not run", count: 0 };
  }
  const pattern = titlePattern(ref.title);
  const mine = results.filter((r) => r.file === ref.path && r.titles.some((t) => pattern.test(t)));
  if (mine.length === 0) return { status: "not run", count: 0 };
  if (mine.some((r) => r.status === "failed")) {
    return { status: "failed", count: mine.filter((r) => r.status === "failed").length };
  }
  const passed = mine.filter((r) => r.status === "passed").length;
  return passed === 0 ? { status: "skipped", count: 0 } : { status: "passed", count: passed };
}

// ---------------------------------------------------------------- writing the pack

/** Where each copied document goes in the pack, by its repository path. */
function packPath(p: string): string | undefined {
  if (p === "CHANGELOG.md") return "CHANGELOG.md";
  if (p === "docs/security.md") return "security.md";
  if (p === "docs/accessibility.md") return "accessibility.md";
  if (p === "docs/validation/README.md") return "README.md";
  if (p.startsWith("docs/validation/") && p.endsWith(".md"))
    return p.slice("docs/validation/".length);
  return undefined;
}

/**
 * A copied document's links, made to work from the pack: to another document in the pack, by its
 * place there; to anything else in the repository, to that file at the commit the pack was built
 * from, when the repository's address is known.
 */
export function relink(
  md: string,
  from: string,
  at: string,
  blob: string | undefined,
  inPack: (p: string) => string | undefined = packPath,
): string {
  return md.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, bang, text, target: string) => {
    if (/^[a-z]+:/i.test(target) || target.startsWith("#")) return whole;
    const [path, anchor] = target.split("#") as [string, string | undefined];
    const repo = posix.normalize(posix.join(posix.dirname(from), path));
    const hash = anchor === undefined ? "" : `#${anchor}`;
    const there = inPack(repo);
    if (there !== undefined) {
      return `${bang}[${text}](${posix.relative(posix.dirname(at), there) || there}${hash})`;
    }
    return blob ? `${bang}[${text}](${blob}/${repo}${hash})` : whole;
  });
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const csv = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

function git(args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

export interface PackOptions {
  out: string;
  results?: string;
  qualification?: string;
  env?: Record<string, string | undefined>;
  now?: Date;
}

export function buildPack(o: PackOptions): { problems: string[]; summary: string } {
  const env = o.env ?? process.env;
  const now = o.now ?? new Date();
  const problems: string[] = [];
  const { requirements, problems: traced } = checkRepository();
  problems.push(...traced.map((p) => `requirements: ${p}`));
  const results = o.results ? readResults(o.results) : [];
  const suitePassed = o.results !== undefined && existsSync(join(o.results, "suite-passed.txt"));

  const commit = env["GITHUB_SHA"] ?? git(["rev-parse", "HEAD"]) ?? "unknown";
  const version = git(["describe", "--tags", "--always", "--dirty"]) ?? commit.slice(0, 12);
  const remote = git(["remote", "get-url", "origin"]);
  const repo =
    env["GITHUB_REPOSITORY"] ?? /github\.com[/:](.+?)(?:\.git)?$/.exec(remote ?? "")?.[1];
  const server = env["GITHUB_SERVER_URL"] ?? "https://github.com";
  const blob = repo ? `${server}/${repo}/blob/${commit}` : undefined;
  const run =
    env["GITHUB_RUN_ID"] && repo
      ? `${server}/${repo}/actions/runs/${env["GITHUB_RUN_ID"]}`
      : undefined;
  const buildJson = join(root, "apps/verifier/dist/build.json");
  const verifierHash = existsSync(buildJson)
    ? (JSON.parse(readFileSync(buildJson, "utf8")) as { hash: string }).hash
    : undefined;

  mkdirSync(o.out, { recursive: true });
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(o.out, name)), { recursive: true });
    writeFileSync(join(o.out, name), text);
  };
  const copy = (repoFile: string) => {
    const at = packPath(repoFile) as string;
    write(at, relink(readFileSync(join(root, repoFile), "utf8"), repoFile, at, blob));
  };

  // The traced tests and their results.
  const rows = requirements.flatMap((r) =>
    r.tests.map((t) => ({ r, t, ...resultFor(t, results, suitePassed) })),
  );
  for (const row of rows) {
    if (
      row.status === "failed" ||
      (o.results !== undefined && row.status !== "passed" && row.status !== "passed with its suite")
    ) {
      problems.push(`${row.r.id}: ${row.t.path} › ${row.t.title}: ${row.status}`);
    }
  }
  const tally = (rs: typeof rows) => {
    const ok = rs.filter((x) => x.status === "passed" || x.status === "passed with its suite");
    return `${ok.length} of ${rs.length}`;
  };

  // The sample qualification report.
  let qualification: { outcome: string; finishedAt: string } | undefined;
  if (o.qualification && existsSync(o.qualification)) {
    qualification = JSON.parse(readFileSync(o.qualification, "utf8"));
    write("sample-qualification/report.json", readFileSync(o.qualification, "utf8"));
    const md = o.qualification.replace(/\.json$/, ".md");
    if (existsSync(md)) write("sample-qualification/report.md", readFileSync(md, "utf8"));
    if (qualification?.outcome !== "pass")
      problems.push("the sample qualification run did not pass");
  } else if (o.qualification) {
    problems.push(`no qualification report at ${o.qualification}`);
  }

  // traceability.md and .csv
  const link = (t: TestRef) => (blob ? `[${t.path}](${blob}/${t.path})` : t.path);
  const matrix = [
    "# Traceability matrix",
    "",
    `Each user requirement ([requirements.md](requirements.md)), the qualification steps that check it on the lab's deployment ([qualification.md](qualification.md)), and the automated tests that show it, with each test's result in this build: version \`${version}\`, commit \`${commit}\`${run ? `, [CI run](${run})` : ""}, ${now.toISOString().slice(0, 10)}.`,
    "",
    "A test written once for several cases (its title has a placeholder) counts as passed when every case passed. Python and Solidity tests report no result of their own; they are shown as passed with their suite, which this build ran and passed in full.",
    "",
    "## Summary",
    "",
    "| Requirement | Spec | Qualification | Tests passed |",
    "|---|---|---|---|",
    ...requirements.map((r) => {
      const mine = rows.filter((x) => x.r === r);
      return `| ${r.id} ${cell(r.name)} | ${r.sources.map((s) => s.text).join(", ")} | ${r.qualification.join(", ") || "none"} | ${tally(mine)}${r.gap ? " (see note)" : ""} |`;
    }),
    "",
    `${requirements.length} requirements; ${tally(rows)} test references passed.`,
    "",
    "## Tests and results",
    "",
    ...requirements.flatMap((r) => [
      `### ${r.id} ${r.name}`,
      "",
      r.statement,
      "",
      "| Test | Result |",
      "|---|---|",
      ...rows
        .filter((x) => x.r === r)
        .map(
          (x) =>
            `| ${link(x.t)} › ${cell(x.t.title)} | ${x.status}${x.count > 1 ? ` (${x.count} cases)` : ""} |`,
        ),
      "",
      ...(r.gap
        ? [`Not shown by these tests: ${relink(r.gap, REQUIREMENTS, "traceability.md", blob)}`, ""]
        : []),
    ]),
  ].join("\n");
  write("traceability.md", matrix);
  write(
    "traceability.csv",
    [
      "requirement,name,qualification,test file,test title,result",
      ...rows.map((x) =>
        [x.r.id, x.r.name, x.r.qualification.join(" "), x.t.path, x.t.title, x.status]
          .map(csv)
          .join(","),
      ),
      "",
    ].join("\n"),
  );

  // tests.md: what ran.
  const byFile = new Map<string, TestResult[]>();
  for (const t of results)
    byFile.set(t.file.split("/").slice(0, 2).join("/"), [
      ...(byFile.get(t.file.split("/").slice(0, 2).join("/")) ?? []),
      t,
    ]);
  const testsMd = [
    "# Test results",
    "",
    `Version \`${version}\`, commit \`${commit}\`${run ? `, [CI run](${run})` : ""}.`,
    "",
    "| Package | Tests | Passed | Failed | Skipped |",
    "|---|---|---|---|---|",
    ...[...byFile.entries()].sort().map(([pkg, ts]) => {
      const n = (s: string) => ts.filter((t) => t.status === s).length;
      return `| ${pkg} | ${ts.length} | ${n("passed")} | ${n("failed")} | ${n("skipped")} |`;
    }),
    "",
    suitePassed
      ? "Also run and passed, with no per-test results: the contract's Solidity tests, the Python verifier's tests, and the repository's own checks."
      : "The contract's Solidity tests, the Python verifier's tests, and the repository's own checks report no per-test results, and this build has no record that they passed.",
    "",
    "A skipped test is one that does not apply where it ran: the PostgreSQL tests on a machine without PostgreSQL, for example.",
    "",
  ].join("\n");
  write("tests.md", testsMd);

  // threats.md: every threat with a defence, and its tests.
  const spec = readFileSync(join(root, "SPEC.md"), "utf8");
  const files = testFiles().map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const cov = coverage(spec, files);
  write(
    "threats.md",
    [
      "# Threats and their tests",
      "",
      "Every threat in spec 10.1 that has a defence, and the test files that attempt it (labelled with the threat's id). `pnpm test` fails if one has none.",
      "",
      "| Threat | Tests |",
      "|---|---|",
      ...[...cov.byThreat.entries()].map(
        ([t, ps]) =>
          `| ${t} ${cell(cov.threats.get(t) ?? "")} | ${ps.map((p) => (blob ? `[${p}](${blob}/${p})` : p)).join("<br>") || "none"} |`,
      ),
      "",
    ].join("\n"),
  );
  if (cov.missing.length > 0) problems.push(`threats with no test: ${cov.missing.join(", ")}`);

  // The documents.
  const docs = [
    REQUIREMENTS,
    "docs/validation/qualification.md",
    ...readdirSync(join(root, "docs/validation/procedures"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => `docs/validation/procedures/${f}`),
    "CHANGELOG.md",
    "docs/security.md",
    "docs/accessibility.md",
  ];
  for (const d of docs) copy(d);

  // README.md: this build's facts, then what the pack is.
  const about = relink(
    readFileSync(join(root, "docs/validation/README.md"), "utf8"),
    "docs/validation/README.md",
    "README.md",
    blob,
  ).replace(/^# .*\n+/, "");
  const facts = [
    `# Validation pack ${version}`,
    "",
    "| | |",
    "|---|---|",
    `| Version | \`${version}\` |`,
    `| Commit | ${blob ? `[\`${commit}\`](${server}/${repo}/commit/${commit})` : `\`${commit}\``} |`,
    `| Built | ${now.toISOString().slice(0, 19)}Z${run ? `, [CI run](${run})` : ", not by CI"} |`,
    `| Verifier build hash | ${verifierHash ? `\`${verifierHash}\`` : "not built"} |`,
    `| Requirements | ${requirements.length}, every one traced (${traced.length === 0 ? "no problems" : `${traced.length} problems`}) |`,
    `| Traced tests passed | ${tally(rows)} ([traceability.md](traceability.md)) |`,
    `| Threats with a defence and a test | ${cov.byThreat.size - cov.missing.length} of ${cov.byThreat.size} ([threats.md](threats.md)) |`,
    `| Qualification steps | ${STEPS.length} ([qualification.md](qualification.md))${qualification ? `; sample run against the local stack: ${qualification.outcome.toUpperCase()} ([report](sample-qualification/report.md))` : ""} |`,
    "",
  ].join("\n");
  write("README.md", `${facts}\n${about}`);

  const summary = `${requirements.length} requirements, ${tally(rows)} traced tests passed, ${problems.length} problem(s)`;
  return { problems, summary };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  const { values: v } = parseArgs({
    options: {
      out: { type: "string" },
      results: { type: "string" },
      qualification: { type: "string" },
      check: { type: "boolean" },
    },
  });
  if (!v.out) {
    console.error(
      "usage: validation-pack.ts --out <dir> [--results <dir>] [--qualification <report.json>] [--check]",
    );
    process.exit(2);
  }
  const { problems, summary } = buildPack({
    out: resolve(v.out),
    ...(v.results ? { results: resolve(v.results) } : {}),
    ...(v.qualification ? { qualification: resolve(v.qualification) } : {}),
  });
  for (const p of problems) console.log(`PROBLEM ${p}`);
  console.log(`validation pack in ${v.out}: ${summary}`);
  if (v.check && problems.length > 0) process.exit(1);
}
