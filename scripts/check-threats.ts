// Every threat in the spec has a test (plan P10.1; spec 10.1). Reads the threat table in SPEC.md
// section 10.1 and the repository's tests, and fails if a threat whose row names a defence has
// no test labelled with it, or if a test names a threat the table does not have.
//
// The label is the threat's id and a colon at the start of a test's or a group's title, e.g.
// `test("T1: a fabricated COA is not found", ...)`, a Python test's docstring, or a Solidity
// test's comment: `T19: ...`. One test may serve several threats; each needs its own label.
//
//   node --conditions=source scripts/check-threats.ts          # the table of threats and tests
//   node --conditions=source scripts/check-threats.ts --check  # also exit 1 on any gap
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");

/** Threat ids that have a defence, from the table in SPEC.md 10.1. */
export function threatsFromSpec(spec: string): Map<string, string> {
  const start = spec.indexOf("### 10.1 Threat model");
  const end = spec.indexOf("\n### ", start + 1);
  if (start < 0) throw new Error("SPEC.md has no section 10.1 Threat model");
  const out = new Map<string, string>();
  for (const line of spec.slice(start, end < 0 ? undefined : end).split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    // | T1 | threat | defence | what remains |
    const [, id, threat, defence] = cells;
    if (id && /^T\d+$/.test(id) && defence) out.set(id, threat ?? "");
  }
  return out;
}

const TEST_DIRS = [
  /^packages\/[^/]+\/test$/,
  /^apps\/[^/]+\/test$/,
  /^tests\/e2e\/specs$/,
  /^tools\/[^/]+\/tests?$/,
  /^scripts$/,
];
const TEST_FILE = /\.(test|spec)\.tsx?$|\.t\.sol$|^test_.*\.py$/;
const SKIP = new Set(["node_modules", "dist", "vendor", ".git", "artifacts", "cache"]);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** Every test file, by its path relative to the repository. */
export function testFiles(base = root): string[] {
  const out: string[] = [];
  for (const top of ["packages", "apps", "tests", "tools", "scripts"]) {
    for (const p of walk(join(base, top))) {
      const rel = relative(base, p).split("\\").join("/");
      const dir = rel.slice(0, rel.lastIndexOf("/"));
      const name = rel.slice(rel.lastIndexOf("/") + 1);
      if (
        TEST_FILE.test(name) &&
        TEST_DIRS.some((d) => d.test(dir) || d.test(dir.split("/").slice(0, 3).join("/")))
      ) {
        out.push(rel);
      }
    }
  }
  return out.sort();
}

/** The threat labels a test file carries: `T<n>:` at the start of a title, docstring, or comment. */
export function labelsIn(text: string): Set<string> {
  const found = new Set<string>();
  const re = /(?:["'`]|"""|\/\/\s*|#\s*)(T\d+):/g;
  for (const m of text.matchAll(re)) found.add(m[1] as string);
  return found;
}

export function coverage(spec: string, files: { path: string; text: string }[]) {
  const threats = threatsFromSpec(spec);
  const byThreat = new Map<string, string[]>([...threats.keys()].map((t) => [t, []]));
  const unknown: { label: string; path: string }[] = [];
  for (const f of files) {
    for (const label of labelsIn(f.text)) {
      const list = byThreat.get(label);
      if (list) list.push(f.path);
      else unknown.push({ label, path: f.path });
    }
  }
  const missing = [...byThreat.entries()].filter(([, ps]) => ps.length === 0).map(([t]) => t);
  return { threats, byThreat, missing, unknown };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  const spec = readFileSync(join(root, "SPEC.md"), "utf8");
  const files = testFiles().map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const { threats, byThreat, missing, unknown } = coverage(spec, files);
  for (const [t, paths] of byThreat) {
    const title = (threats.get(t) ?? "").slice(0, 60);
    console.log(
      `${t.padEnd(4)} ${paths.length === 0 ? "NO TEST" : `${paths.length} file(s)`}  ${title}`,
    );
    for (const p of paths) console.log(`       ${p}`);
  }
  for (const u of unknown)
    console.log(`${u.label}: not a threat in SPEC.md 10.1, named in ${u.path}`);
  if (process.argv.includes("--check") && (missing.length > 0 || unknown.length > 0)) {
    console.error(
      `\n${missing.length} threat(s) with no test: ${missing.join(", ") || "none"}; ${unknown.length} unknown label(s)`,
    );
    process.exit(1);
  }
}
