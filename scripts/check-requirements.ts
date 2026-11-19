// The user requirements are traced to tests that exist (plan P10.6; spec 13). Reads
// docs/validation/requirements.md and fails if a requirement has no test, if a test it names is
// not in that file under that title, if its qualification steps are not those the qualification
// run gives it (apps/agent/src/qualify/steps.ts), or if one of its links leads nowhere: a file
// that is not there, or a SPEC.md section that has no such heading.
//
// A test is named by its file and its title as written in the source: the text inside the quotes
// of `test(`, `it(`, or `describe(` (template literals as written, `${...}` and all); for a Python
// test its function name; for a Solidity test its function name (`test...` or `invariant...`).
//
//   node --conditions=source scripts/check-requirements.ts          # requirements and their tests
//   node --conditions=source scripts/check-requirements.ts --check  # also exit 1 on any problem
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { STEPS } from "../apps/agent/src/qualify/steps.ts";

const root = join(fileURLToPath(import.meta.url), "..", "..");
export const REQUIREMENTS = "docs/validation/requirements.md";

export interface TestRef {
  path: string;
  /** The link's target as written, relative to the requirements file. */
  link: string;
  title: string;
}

export interface Requirement {
  id: string;
  name: string;
  statement: string;
  /** Spec links as written: [text](target). */
  sources: { text: string; target: string }[];
  qualification: string[];
  tests: TestRef[];
  gap?: string;
  /** The `##` heading it sits under. */
  group: string;
}

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export function parseRequirements(md: string): Requirement[] {
  const out: Requirement[] = [];
  let group = "";
  let cur: Requirement | undefined;
  for (const line of md.split("\n")) {
    const g = /^## (.+)$/.exec(line);
    if (g) {
      group = (g[1] as string).trim();
      cur = undefined;
      continue;
    }
    const h = /^### (UR-\d+) (.+)$/.exec(line);
    if (h) {
      cur = {
        id: h[1] as string,
        name: (h[2] as string).trim(),
        statement: "",
        sources: [],
        qualification: [],
        tests: [],
        group,
      };
      out.push(cur);
      continue;
    }
    if (cur === undefined) continue;
    if (line.startsWith("Source:")) {
      for (const m of line.matchAll(LINK)) {
        cur.sources.push({ text: m[1] as string, target: m[2] as string });
      }
    } else if (line.startsWith("Qualification:")) {
      cur.qualification = line
        .slice("Qualification:".length)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "");
    } else if (line.startsWith("Not shown by these tests:")) {
      cur.gap = line.slice("Not shown by these tests:".length).trim();
    } else if (line.startsWith("- [")) {
      const t = /^- \[([^\]]+)\]\(([^)\s]+)\) › (.+)$/.exec(line);
      if (t) cur.tests.push({ path: t[1] as string, link: t[2] as string, title: t[3] as string });
      else cur.tests.push({ path: "", link: "", title: line });
    } else if (line.trim() !== "" && line !== "Tests:" && cur.statement === "") {
      cur.statement = line.trim();
    }
  }
  return out;
}

/** GitHub's anchor for a heading. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export function specAnchors(spec: string): Set<string> {
  const out = new Set<string>();
  for (const line of spec.split("\n")) {
    const m = /^#{1,6} (.+)$/.exec(line);
    if (m) out.add(slug(m[1] as string));
  }
  return out;
}

/**
 * Whether `title` names a test in this file: a Python or Solidity test function of that name, or
 * that text in quotes as the first argument of `test(`, `it(`, or `describe(` (and their
 * `.skip`, `.only`, and Playwright's `test.describe`), perhaps on the line after.
 */
export function namesTest(path: string, text: string, title: string): boolean {
  if (path.endsWith(".py")) return new RegExp(`^\\s*def ${escapeRe(title)}\\(`, "m").test(text);
  if (path.endsWith(".sol")) return new RegExp(`\\bfunction ${escapeRe(title)}\\(`).test(text);
  for (const q of ['"', "'", "`"]) {
    const literal = `${q}${title}${q}`;
    for (let at = text.indexOf(literal); at >= 0; at = text.indexOf(literal, at + 1)) {
      const lineStart = text.lastIndexOf("\n", at - 1);
      const prevStart = lineStart <= 0 ? 0 : text.lastIndexOf("\n", lineStart - 1) + 1;
      if (/\b(?:test|it|describe)(?:\.\w+)*\(\s*$/.test(text.slice(prevStart, at))) return true;
    }
  }
  return false;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface Problems {
  problems: string[];
}

export function checkRequirements(
  md: string,
  o: {
    spec: string;
    exists: (repoPath: string) => boolean;
    read: (repoPath: string) => string | undefined;
    steps: readonly { id: string; requirements: string[] }[];
    /** Where the requirements file is, relative to the repository. */
    at?: string;
  },
): { requirements: Requirement[]; problems: string[] } {
  const at = o.at ?? REQUIREMENTS;
  const reqs = parseRequirements(md);
  const problems: string[] = [];
  const anchors = specAnchors(o.spec);
  const ids = new Set<string>();
  let last = 0;
  for (const r of reqs) {
    const n = Number(r.id.slice(3));
    if (ids.has(r.id)) problems.push(`${r.id}: appears twice`);
    else if (n <= last)
      problems.push(`${r.id}: out of order, after UR-${String(last).padStart(2, "0")}`);
    ids.add(r.id);
    last = Math.max(last, n);
    const withdrawn = /\bwithdrawn\b/i.test(r.name);
    if (r.statement === "") problems.push(`${r.id}: no statement`);
    if (!withdrawn && r.sources.length === 0) problems.push(`${r.id}: no Source line`);
    if (!withdrawn && r.tests.length === 0) problems.push(`${r.id}: no test`);
    for (const s of r.sources) {
      const [file, anchor] = s.target.split("#");
      if (
        normalize(join(dirname(at), file as string))
          .split("\\")
          .join("/") !== "SPEC.md"
      ) {
        problems.push(`${r.id}: source ${s.text} does not link to SPEC.md`);
      } else if (anchor === undefined || !anchors.has(anchor)) {
        problems.push(
          `${r.id}: source ${s.text} links to #${anchor}, which SPEC.md has no heading for`,
        );
      }
    }
    for (const t of r.tests) {
      if (t.path === "") {
        problems.push(`${r.id}: not a test reference: ${t.title}`);
        continue;
      }
      const target = normalize(join(dirname(at), t.link))
        .split("\\")
        .join("/");
      if (target !== t.path) problems.push(`${r.id}: ${t.path} links to ${target}`);
      const text = o.read(t.path);
      if (text === undefined) problems.push(`${r.id}: ${t.path} does not exist`);
      else if (!namesTest(t.path, text, t.title)) {
        problems.push(`${r.id}: ${t.path} has no test titled "${t.title}"`);
      }
    }
    const expected = o.steps
      .filter((s) => s.requirements.includes(r.id))
      .map((s) => s.id)
      .sort();
    const given = [...r.qualification].sort();
    if (expected.join(",") !== given.join(",")) {
      problems.push(
        `${r.id}: qualification ${given.join(", ") || "none"}, but the run's steps that check it are ${expected.join(", ") || "none"}`,
      );
    }
  }
  for (const s of o.steps) {
    for (const id of s.requirements) {
      if (!ids.has(id))
        problems.push(`qualification step ${s.id} names ${id}, which is not a requirement`);
    }
  }
  // Every other relative link in the file leads to something (code spans are not links).
  for (const m of md.replace(/`[^`\n]*`/g, "").matchAll(LINK)) {
    const target = (m[2] as string).split("#")[0] as string;
    if (target === "" || /^[a-z]+:/i.test(target)) continue;
    const path = normalize(join(dirname(at), target))
      .split("\\")
      .join("/");
    if (!o.exists(path)) problems.push(`link to ${target}: no such file`);
  }
  return { requirements: reqs, problems: [...new Set(problems)] };
}

export const QUALIFICATION = "docs/validation/qualification.md";

/**
 * The qualification procedure's table of steps is the run's own: a row for each step, in order,
 * with its title, what it checks, and its requirements, word for word as steps.ts has them.
 */
export function checkQualificationDoc(
  md: string,
  steps: readonly { id: string; title: string; checks: string; requirements: string[] }[],
): string[] {
  const rows = md.split("\n").filter((l) => /^\| Q\d+ \|/.test(l));
  const want = steps.map(
    (s) => `| ${s.id} | ${s.title} | ${s.checks} | ${s.requirements.join(", ")} |`,
  );
  const problems: string[] = [];
  for (const [i, w] of want.entries()) {
    if (rows[i] !== w)
      problems.push(`${QUALIFICATION}: the row for ${steps[i]?.id} should read: ${w}`);
  }
  if (rows.length > want.length)
    problems.push(`${QUALIFICATION}: rows for steps the run does not have`);
  return problems;
}

export function checkRepository(base = root) {
  const md = readFileSync(join(base, REQUIREMENTS), "utf8");
  const checked = checkRequirements(md, {
    spec: readFileSync(join(base, "SPEC.md"), "utf8"),
    exists: (p) => existsSync(join(base, p)),
    read: (p) => (existsSync(join(base, p)) ? readFileSync(join(base, p), "utf8") : undefined),
    steps: STEPS,
  });
  const q = join(base, QUALIFICATION);
  const doc = existsSync(q)
    ? checkQualificationDoc(readFileSync(q, "utf8"), STEPS)
    : [`${QUALIFICATION} is missing`];
  return { ...checked, problems: [...checked.problems, ...doc] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  const { requirements, problems } = checkRepository();
  for (const r of requirements) {
    const q = r.qualification.length > 0 ? `  qualification ${r.qualification.join(", ")}` : "";
    console.log(`${r.id}  ${r.tests.length} test(s)${q}  ${r.name}`);
  }
  for (const p of problems) console.log(`PROBLEM ${p}`);
  console.log(
    `\n${requirements.length} requirements, ${requirements.reduce((n, r) => n + r.tests.length, 0)} test references, ${problems.length} problem(s)`,
  );
  if (process.argv.includes("--check") && problems.length > 0) process.exit(1);
}
