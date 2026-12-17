// The regulator's report as text and as a page (spec 14.1, item 3). Both say what the chain
// shows and what it cannot, and neither holds a result. The page is one file with no script: a
// regulator can open it, keep it, or put it on a host, and nothing in it runs.
import type { LabReport, NetworkReport } from "@vcoa/core";

export interface ReportContext {
  /** The regulator's name, as it should read. */
  regulator: string;
  /** When the report was made, Unix seconds. */
  generatedAt: number;
}

const PURPOSE: Record<string, string> = {
  "1": "compliance",
  "2": "R&D",
  "3": "retest",
  "4": "QA",
  "5": "regulatory",
  "255": "other",
};

const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const pct = (r: number | null) => (r === null ? "n/a" : `${(r * 100).toFixed(1)}%`);
export function duration(s: number | null): string {
  if (s === null) return "n/a";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 2 * 86400) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
}
const labName = (l: Pick<LabReport, "issuerId" | "name">) =>
  l.name === undefined ? `issuer ${l.issuerId}` : `${l.name} (issuer ${l.issuerId})`;

const NOTES = [
  "This is read from the chain: hashes, kinds, purposes, batch references and times. It holds no result and cannot say what one was.",
  "A rate is a count of records as of the registry's latest block. A lab that supersedes or revokes often may be one that corrects its mistakes; ask before concluding.",
  "A month listed as having COAs and no Statement has no transparency report, since a lab that publishes one records a Statement. A month not listed may still have none, so coa-verify transparency is the check.",
  "A batch reference says two records are about one lot, not whose lot it is. Time to report runs from the lab's latest sample record under the batch to its COA.",
];

export function formatReport(r: NetworkReport, ctx: ReportContext): string {
  const lines = [
    `Licensed labs, as ${ctx.regulator} can read them from the chain (${day(ctx.generatedAt)})`,
    r.from !== undefined || r.to !== undefined
      ? `Records recorded ${r.from === undefined ? "from the start" : `from ${day(r.from)}`}${r.to === undefined ? "" : ` to before ${day(r.to)}`}`
      : "Every record recorded",
    "",
  ];
  for (const l of r.labs) {
    lines.push(
      labName(l),
      `  samples ${l.records.intakes}, COAs ${l.records.coas}, evidence roots ${l.records.evidenceRoots}`,
      `  COAs by purpose: ${
        Object.entries(l.coas.byPurpose)
          .map(([k, n]) => `${PURPOSE[k] ?? k} ${n}`)
          .join(", ") || "none"
      }`,
      `  retests ${l.coas.retests} (${pct(l.coas.retestRate)}), superseded ${l.coas.superseded} (${pct(l.coas.supersessionRate)}), revoked ${l.coas.revoked} (${pct(l.coas.revocationRate)})`,
      `  sample to report: median ${duration(l.intakeToReport.medianSeconds)}, 90th percentile ${duration(l.intakeToReport.p90Seconds)} (${l.intakeToReport.matched} COAs; ${l.intakeToReport.unmatched} with no earlier sample record)`,
      `  by month: ${l.byMonth.map((m) => `${m.month} ${m.intakes}/${m.coas}`).join(", ") || "none"}  (samples/COAs)`,
      ...(l.silentMonths.length > 0
        ? [
            `  COAs and no Statement of any kind in: ${l.silentMonths.join(", ")} (no transparency report; ask the lab)`,
          ]
        : []),
      "",
    );
  }
  lines.push(
    `Batches recorded under a reference: ${r.batches.withReference}; at more than one lab: ${r.batches.atMoreThanOneLab}`,
  );
  const names = new Map(r.labs.map((l) => [l.issuerId, labName(l)]));
  for (const b of r.batches.shared)
    lines.push(
      `  ${b.batchRef.slice(0, 16)}...  ${b.labs.map((id) => names.get(id) ?? `issuer ${id}`).join(", ")}  (${b.intakes} samples, ${b.coas} COAs)`,
    );
  lines.push("", ...NOTES.map((n) => `Note: ${n}`));
  return lines.join("\n");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function reportHtml(r: NetworkReport, ctx: ReportContext): string {
  const names = new Map(r.labs.map((l) => [l.issuerId, labName(l)]));
  const rows = r.labs
    .map(
      (l) => `<tr><th scope="row">${esc(labName(l))}</th>
<td>${l.records.intakes}</td><td>${l.records.coas}</td>
<td>${l.coas.retests} (${pct(l.coas.retestRate)})</td>
<td>${l.coas.superseded} (${pct(l.coas.supersessionRate)})</td>
<td>${l.coas.revoked} (${pct(l.coas.revocationRate)})</td>
<td>${duration(l.intakeToReport.medianSeconds)}</td><td>${duration(l.intakeToReport.p90Seconds)}</td></tr>`,
    )
    .join("\n");
  const months = r.labs
    .map(
      (l) =>
        `<tr><th scope="row">${esc(labName(l))}</th><td>${
          l.byMonth.map((m) => `${esc(m.month)}: ${m.intakes} / ${m.coas}`).join("<br>") || "none"
        }${l.silentMonths.length > 0 ? `<br><strong>COAs and no Statement of any kind:</strong> ${l.silentMonths.map(esc).join(", ")}` : ""}</td></tr>`,
    )
    .join("\n");
  const shared = r.batches.shared
    .map(
      (b) =>
        `<tr><td><code>${esc(b.batchRef)}</code></td><td>${b.labs
          .map((id) => esc(names.get(id) ?? `issuer ${id}`))
          .join(", ")}</td><td>${b.intakes}</td><td>${b.coas}</td></tr>`,
    )
    .join("\n");
  const scope =
    r.from !== undefined || r.to !== undefined
      ? `Records recorded ${r.from === undefined ? "from the start" : `from ${day(r.from)}`}${r.to === undefined ? "" : ` to before ${day(r.to)}`}.`
      : "Every record recorded.";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Licensed labs: what the chain shows</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:64rem;margin:2rem auto;padding:0 1rem;color:#1b1b1b}
table{border-collapse:collapse;width:100%;margin:1rem 0}
th,td{border:1px solid #bbb;padding:.4rem .6rem;text-align:left;vertical-align:top}
thead th{background:#eee}
.note{color:#444;font-size:.95rem}
</style>
</head>
<body>
<h1>Licensed labs: what the chain shows</h1>
<p>For ${esc(ctx.regulator)}, made ${day(ctx.generatedAt)} from ${r.source.labs} labs and ${r.source.events} registry events. ${esc(scope)}</p>
<table>
<thead><tr><th scope="col">Lab</th><th scope="col">Samples</th><th scope="col">COAs</th><th scope="col">Retests</th><th scope="col">Superseded</th><th scope="col">Revoked</th><th scope="col">Sample to report, median</th><th scope="col">90th percentile</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<h2>By month</h2>
<table>
<thead><tr><th scope="col">Lab</th><th scope="col">Month: samples / COAs</th></tr></thead>
<tbody>
${months}
</tbody>
</table>
<h2>Batches more than one lab recorded under</h2>
<p>${r.batches.atMoreThanOneLab} of ${r.batches.withReference} batches with a reference.</p>
${
  shared === ""
    ? ""
    : `<table>
<thead><tr><th scope="col">Batch reference</th><th scope="col">Labs</th><th scope="col">Samples</th><th scope="col">COAs</th></tr></thead>
<tbody>
${shared}
</tbody>
</table>`
}
${NOTES.map((n) => `<p class="note">${esc(n)}</p>`).join("\n")}
</body>
</html>
`;
}
