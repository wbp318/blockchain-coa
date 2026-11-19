// The qualification report for people (plan P10.6): what was run, against what, what each step
// found, the records it made, and a place for the lab to review and approve it. The JSON beside it
// is the record of the run; this names it by its SHA-256, so the two stay together.
import type { QualificationReport, StepResult } from "./qualify.ts";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const OUTCOME = { pass: "PASS", fail: "FAIL", "not run": "NOT RUN" } as const;

export function reportMarkdown(
  r: QualificationReport,
  json: { name: string; sha256: string },
): string {
  const d = r.deployment;
  const step = (s: StepResult) =>
    `${OUTCOME[s.outcome]}${s.seconds === undefined ? "" : ` (${s.seconds} s)`}`;
  const lines = [
    `# Qualification report: ${d.issuerName ?? d.organization}`,
    "",
    `Run \`${r.run}\`, from ${r.startedAt} to ${r.finishedAt}. Outcome: **${OUTCOME[r.outcome]}**${r.outcome === "pass" ? ", every step passed" : `, ${r.steps.filter((s) => s.outcome !== "pass").length} of ${r.steps.length} steps did not pass`}.`,
    "",
    "This is the record of a qualification run of the lab's Verified COA deployment, made with `coa-agent qualify` as described in the validation pack's qualification procedure. It took a test sample through intake, a COA, a correction, and a withdrawal, and checked each on the chain independently of the lab's servers. Every record it made is marked as QA and names the run; the last test COA was withdrawn at the end, so none verifies as current.",
    "",
    `The machine-readable record of this run is \`${json.name}\`, SHA-256 \`${json.sha256}\`.`,
    "",
    "## Deployment",
    "",
    "| | |",
    "|---|---|",
    `| Console and API | ${d.api} |`,
    `| Verification host | ${d.verifyBaseUrl ?? "not reached"} |`,
    `| Organization | ${d.organization}${d.issuerName ? ` (${cell(d.issuerName)})` : ""} |`,
    `| Issuer | ${d.issuerId === undefined ? "not established" : `issuer ${d.issuerId} on chain ${d.chainId}, registry \`${d.registry}\``} |`,
    `| Jurisdiction profile | ${d.profile ?? "unknown"} |`,
    `| Retention | ${d.retentionYears === undefined ? "unknown" : `${d.retentionYears} years`} |`,
    `| Automatic publishing | ${d.autoPublish === undefined ? "unknown" : d.autoPublish ? "on" : "off"} |`,
    `| Chain endpoints read | ${d.rpc.join(", ") || "none"} (${d.rpcSource}) |`,
    `| Verifier build hash | ${d.verifierBuildHash ? `\`${d.verifierBuildHash}\`` : "not checked"}${d.releaseVerifierHash ? (d.verifierBuildHash === d.releaseVerifierHash ? ", the release's" : `, release's: \`${d.releaseVerifierHash}\``) : ", no release hash given"} |`,
    `| Run by | ${r.operator.name ? `${cell(r.operator.name)}, ` : ""}${r.operator.email}${r.operator.roles ? ` (roles: ${r.operator.roles.join(", ")})` : ""} |`,
    `| Tool | ${r.tool} |`,
    "",
    "## Steps",
    "",
    "| Step | What it checks | Requirements | Result |",
    "|---|---|---|---|",
    ...r.steps.map(
      (s) =>
        `| ${s.id} ${s.title} | ${cell(s.checks)} | ${s.requirements.join(", ")} | ${step(s)} |`,
    ),
    "",
    "## What each step found",
    "",
    ...r.steps.flatMap((s) => [
      `### ${s.id} ${s.title}: ${OUTCOME[s.outcome]}`,
      "",
      ...s.notes.map((n) => `- ${n}`),
      ...s.warnings.map((w) => `- Warning: ${w}`),
      ...(s.error ? [`- ${s.outcome === "fail" ? "Failed" : "Not run"}: ${s.error}`] : []),
      "",
    ]),
    "## Records made on the chain",
    "",
    "| What | Kind | ID | Record hash | State at the end |",
    "|---|---|---|---|---|",
    ...r.records.map(
      (x) =>
        `| ${x.role} | ${x.kind} | \`${x.id}\` | ${x.recordHash ? `\`${x.recordHash}\`` : ""} | ${x.state ?? "unknown"} |`,
    ),
    "",
    "Each has the purpose QA and names the run. They stay on the chain, as every record does.",
    "",
    "## Review and approval",
    "",
    "Deviations (any step that did not pass, or warning that needs action), and how each was resolved:",
    "",
    "&nbsp;",
    "",
    "&nbsp;",
    "",
    "| | Name | Signature | Date |",
    "|---|---|---|---|",
    "| Run by | | | |",
    "| Reviewed by | | | |",
    "| Approved for use by | | | |",
    "",
  ];
  return lines.join("\n");
}
