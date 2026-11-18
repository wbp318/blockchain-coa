// The dependency audit's decisions (plan P10.3), on fixed audit reports: no registry needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Advisory, type AuditReport, evaluate, type Policy } from "./check-audit.ts";

const adv = (id: string, pkg: string, severity: Advisory["severity"]): Advisory => ({
  github_advisory_id: id,
  module_name: pkg,
  severity,
  title: `a flaw in ${pkg}`,
  url: `https://github.com/advisories/${id}`,
  vulnerable_versions: "<2.0.0",
  findings: [{ version: "1.0.0", paths: [`app>${pkg}`] }],
});
const report = (...as: Advisory[]): AuditReport => ({
  advisories: Object.fromEntries(as.map((a, i) => [String(i), a])),
});
const accept = (id: string, pkg: string, over: Partial<Policy["accepted"][number]> = {}) => ({
  advisory: id,
  package: pkg,
  versions: "1.0.0",
  scope: "dev" as const,
  reason: "Build-time only; never sees untrusted input.",
  reviewBy: "2027-01-01",
  ...over,
});
const TODAY = "2026-11-17";

test("T18: a high or critical advisory nobody has accepted fails, marked production or development", () => {
  const all = report(adv("GHSA-a", "left", "high"), adv("GHSA-b", "right", "critical"));
  const d = evaluate(
    all,
    report(adv("GHSA-b", "right", "critical")),
    { failAt: "high", accepted: [] },
    TODAY,
  );
  assert.equal(d.failures.length, 2);
  assert.match(d.failures[0] as string, /GHSA-a.*\[development\]/);
  assert.match(d.failures[1] as string, /GHSA-b.*\[production\]/);
});

test("below the threshold: a note, not a failure", () => {
  const d = evaluate(
    report(adv("GHSA-m", "mid", "moderate")),
    report(),
    { failAt: "high", accepted: [] },
    TODAY,
  );
  assert.deepEqual(d.failures, []);
  assert.equal(d.notes.length, 1);
});

test("an accepted development-only advisory passes, with its reason", () => {
  const all = report(adv("GHSA-a", "left", "high"));
  const d = evaluate(
    all,
    report(),
    { failAt: "high", accepted: [accept("GHSA-a", "left")] },
    TODAY,
  );
  assert.deepEqual(d.failures, []);
  assert.match(d.accepted[0] as string, /accepted until 2027-01-01\. Build-time only/);
});

test("an acceptance past its review date fails", () => {
  const all = report(adv("GHSA-a", "left", "high"));
  const policy = {
    failAt: "high" as const,
    accepted: [accept("GHSA-a", "left", { reviewBy: "2026-11-16" })],
  };
  assert.match(
    evaluate(all, report(), policy, TODAY).failures[0] as string,
    /has passed; review it/,
  );
  assert.deepEqual(evaluate(all, report(), policy, "2026-11-16").failures, []);
});

test("a development-only acceptance fails once the package reaches production", () => {
  const a = adv("GHSA-a", "left", "high");
  const d = evaluate(
    report(a),
    report(a),
    { failAt: "high", accepted: [accept("GHSA-a", "left")] },
    TODAY,
  );
  assert.match(d.failures[0] as string, /development only, but it now reaches production/);
  const prod = { failAt: "high" as const, accepted: [accept("GHSA-a", "left", { scope: "prod" })] };
  assert.deepEqual(evaluate(report(a), report(a), prod, TODAY).failures, []);
});

test("an acceptance names the package too: the same advisory in another package is not accepted", () => {
  const d = evaluate(
    report(adv("GHSA-a", "other", "high")),
    report(),
    { failAt: "high", accepted: [accept("GHSA-a", "left")] },
    TODAY,
  );
  assert.equal(d.failures.length, 1);
});

test("an acceptance needs a reason and a date; one no longer reported is a note to remove it", () => {
  const bad = {
    failAt: "high" as const,
    accepted: [accept("GHSA-z", "gone", { reason: " ", reviewBy: "soon" })],
  };
  const d = evaluate(report(), report(), bad, TODAY);
  assert.match(d.failures[0] as string, /needs a reason and a reviewBy date/);
  assert.match(d.notes[0] as string, /no longer reported; remove it/);
});
