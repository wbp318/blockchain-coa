#!/usr/bin/env node
// Fails when any installed dependency's licence is not allowed by license-policy.json.
// Spec section 12 and plan P0.8: the codebase is meant to be sold, so this runs from day one.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const policy = JSON.parse(readFileSync(new URL("../license-policy.json", import.meta.url), "utf8"));
const allowed = new Set(policy.allowed);
const exceptions = policy.exceptions ?? {};

/** True when an SPDX expression is satisfiable using allowed licences only. */
export function isAllowed(expr) {
  const e = expr.trim().replace(/^\((.*)\)$/, "$1");
  if (/\sOR\s/i.test(e)) return e.split(/\s+OR\s+/i).some(isAllowed);
  if (/\sAND\s/i.test(e)) return e.split(/\s+AND\s+/i).every(isAllowed);
  return allowed.has(e);
}

const raw = execFileSync("pnpm licenses list -r --json", {
  encoding: "utf8",
  shell: true,
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(raw);

const failures = [];
let count = 0;
for (const [license, pkgs] of Object.entries(byLicense)) {
  for (const pkg of pkgs) {
    if (pkg.name.startsWith("@vcoa/")) continue;
    count++;
    if (isAllowed(license) || exceptions[pkg.name]) continue;
    failures.push(`${pkg.name}@${pkg.versions.join(",")}: ${license}`);
  }
}

if (failures.length) {
  console.error(`Licence check failed: ${failures.length} of ${count} packages are not allowed.\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\nReplace the dependency, or add an exception with a reason to license-policy.json.",
  );
  process.exit(1);
}
console.log(`Licence check passed: ${count} packages.`);
