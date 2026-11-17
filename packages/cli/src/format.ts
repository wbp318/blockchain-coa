// Plain-text output for coa-verify. ASCII only, so it reads the same in every terminal.

import {
  type AuditPackageReport,
  type BindingResult,
  type Check,
  type IssuerInfo,
  type IssuerMetadata,
  type IssuerRef,
  kindName,
  purposeFromCode,
  type ReplayResult,
  type VerificationResult,
} from "@vcoa/core";
import type { LeafFiles } from "./rehash.ts";

/** The words spec 6.7 gives each verdict. */
const VERDICT_WORDS: Record<string, string> = {
  VALID: "Authentic and current",
  VALID_SUPERSEDED: "Authentic, replaced by a newer COA",
  REVOKED: "Withdrawn by the lab",
  PENDING:
    "Not verified yet: the lab reports this COA is being recorded. Check again in a few minutes.",
  INVALID: "Does not match the lab's record",
  NOT_FOUND:
    "No record of this file. Byte-for-byte copies only: a re-saved or printed-to-PDF copy will not match.",
  ERROR: "Could not check; try again",
};

const MARK: Record<Check["outcome"], string> = {
  pass: "pass",
  fail: "FAIL",
  warn: "warn",
  skip: "skip",
};

const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

function checkLine(c: Check): string {
  return `  ${MARK[c.outcome].padEnd(4)}  ${c.id}${c.detail ? `  ${c.detail}` : ""}`;
}

export function formatResult(r: VerificationResult, note?: string): string {
  const lines = [`${r.verdict}: ${VERDICT_WORDS[r.verdict]}`];
  if (note) lines.push(`  (${note})`);
  if (r.error) lines.push(`  ${r.error}`);
  if (r.recordHash) lines.push(`  record ${r.recordHash}`);
  if (r.status) {
    const s = r.status;
    lines.push(`  status ${s.effective}, recorded ${iso(s.recordedAt)}`);
    if (s.successor) lines.push(`  replaced by record ${s.successor}`);
    if (s.reasonCode !== undefined) {
      lines.push(
        `  revocation reason ${s.reasonCode}${s.reason ? ` (${s.reason})` : ""}; notice ${s.notice}`,
      );
    }
  }
  if (r.core.length > 0) lines.push("", "Core checks", ...r.core.map(checkLine));
  if (r.extended.length > 0) lines.push("", "Extended checks", ...r.extended.map(checkLine));
  if (r.history && r.history.length > 0) {
    lines.push("", `Batch history: ${r.history.length} record${r.history.length === 1 ? "" : "s"}`);
    for (const h of r.history) {
      const purpose = purposeFromCode(h.purpose) ?? (h.purpose === 0 ? "-" : String(h.purpose));
      lines.push(
        `  ${iso(h.recordedAt)}  ${(kindName(h.kind) ?? String(h.kind)).padEnd(12)} ${purpose.padEnd(11)} ${h.status}`,
      );
    }
  }
  return lines.join("\n");
}

export function formatIssuer(
  issuer: IssuerRef,
  binding: BindingResult,
  onChain: IssuerInfo | undefined,
  document: unknown,
): string {
  const lines = [
    `Issuer ${issuer.issuerId} on chain ${issuer.chainId}, registry ${issuer.registry}`,
    `Binding: ${binding.state}${binding.state === "pass" ? "" : `  ${binding.detail}`}`,
  ];
  if (onChain) {
    lines.push(
      `  admin ${onChain.admin}`,
      `  registered ${iso(onChain.registeredAt)}`,
      `  metadata hash ${onChain.metadataHash}`,
    );
  }
  const md = (binding.state === "pass" ? binding.document : document) as IssuerMetadata | undefined;
  if (md && typeof md === "object" && "name" in md) {
    lines.push(
      "",
      `${md.name}${md.displayName ? ` (${md.displayName})` : ""}`,
      `  domain ${md.domain}`,
    );
    lines.push(`  verify at ${md.verifyBaseUrl}`);
    for (const l of md.licenses ?? [])
      lines.push(`  licence ${l.number}, ${l.authority} (${l.jurisdiction})`);
    for (const a of md.accreditations ?? [])
      lines.push(`  accreditation ${a.standard}, ${a.body} ${a.certificate}`);
    for (const r of md.registries ?? []) {
      lines.push(
        `  registry ${r.role}: chain ${r.chainId}, ${r.address}, issuer ${r.issuerId}, from block ${r.fromBlock}${r.toBlock !== undefined ? ` to ${r.toBlock}` : ""}`,
      );
    }
    for (const k of md.vrfKeys ?? [])
      lines.push(`  VRF key ${k.id}: ${k.status}, from ${k.validFrom}`);
    if (binding.state !== "pass") lines.push("  (shown as served; the binding check did not pass)");
  }
  return lines.join("\n");
}

const AUDIT_MARK = { pass: "pass", warn: "warn", fail: "FAIL" } as const;
const short = (h: string) => `${h.slice(0, 12)}...`;

/** An audit package's report (spec 9.5): each part, its outcome, and when the chain proves it. */
export function formatAudit(
  r: AuditPackageReport,
  verdict: "VALID" | "INVALID" | "ERROR",
  files?: { dir: string; leaves: LeafFiles[] },
): string {
  const words = {
    VALID: "Every record, proof, and log entry checks against the chain",
    INVALID: "Something in the package does not match the chain or itself",
    ERROR: "Could not check; try again",
  };
  const lines = [`${verdict}: ${words[verdict]}`];
  if (r.error) lines.push(`  ${r.error}`);
  if (r.issuer) {
    lines.push(
      `  issuer ${r.issuer.issuerId} on chain ${r.issuer.chainId}, registry ${r.issuer.registry}`,
    );
  }
  if (r.createdAt) lines.push(`  package made ${r.createdAt}`);
  const line = (o: "pass" | "warn" | "fail", what: string, detail?: string) =>
    `  ${AUDIT_MARK[o].padEnd(4)}  ${what}${detail ? `  ${detail}` : ""}`;
  lines.push("", "Package");
  lines.push(line(r.manifest.outcome, "manifest.json", r.manifest.detail));
  lines.push(line(r.issuerDocument.outcome, "issuer.json", r.issuerDocument.detail));
  if (r.coas.length > 0) {
    lines.push("", "COAs");
    for (const c of r.coas) {
      const at = c.result.status ? `recorded ${iso(c.result.status.recordedAt)}` : undefined;
      lines.push(
        line(c.outcome, `${c.coaId}  ${c.result.verdict}`, c.outcome === "pass" ? at : c.detail),
      );
    }
  }
  if (r.intakes.length > 0) {
    lines.push("", "Intakes");
    for (const i of r.intakes) {
      const at = i.result.status ? `recorded ${iso(i.result.status.recordedAt)}` : undefined;
      lines.push(
        line(i.outcome, `${i.intakeId}  ${i.result.verdict}`, i.outcome === "pass" ? at : i.detail),
      );
    }
  }
  if (r.evidence.length > 0) {
    lines.push("", "Evidence");
    for (const e of r.evidence) {
      const files = e.proof ? `${e.proof.leaf.manifest.length} file(s)` : "";
      lines.push(
        line(
          e.outcome,
          `${short(e.leafHash)}  ${e.kind ?? ""} ${files}`.trimEnd(),
          e.outcome === "pass" ? `existed by ${e.recordedAt}` : e.detail,
        ),
      );
    }
  }
  if (r.auditLog.length > 0) {
    lines.push("", "Audit log");
    for (const a of r.auditLog) {
      lines.push(
        line(
          a.outcome,
          `entries ${a.first} to ${a.last}`,
          a.outcome === "pass"
            ? `unchanged since its checkpoint was recorded${a.recordedAt ? ` ${a.recordedAt}` : ""}`
            : a.detail,
        ),
      );
    }
  }
  if (files) {
    lines.push("", `Raw data in ${files.dir}`);
    if (files.leaves.length === 0) lines.push("  (no evidence of files in the package)");
    for (const l of files.leaves) {
      lines.push(
        line(
          l.outcome,
          `${short(l.leafHash)}  ${l.kind}`,
          l.outcome === "pass" ? `all ${l.files} file(s) match` : undefined,
        ),
      );
      for (const p of l.problems) lines.push(`          ${p.path}: ${p.problem}`);
      if (l.unlisted.length > 0) {
        lines.push(
          `          not in the evidence (added later, or never notarized): ${l.unlisted.join(", ")}`,
        );
      }
    }
  }
  return lines.join("\n");
}

/** A replay's report (spec 8.5): each seal, the chain of seals, the state rebuilt, each bundle. */
export function formatReplay(
  issuer: IssuerRef,
  sealChainId: number,
  r: Omit<ReplayResult, "chain">,
  bundles: { path: string; result: VerificationResult }[],
): string {
  const lines = [
    `${r.ok ? "Seals: every one checks" : "INVALID: the seals do not check"}`,
    `  issuer ${issuer.issuerId} on chain ${issuer.chainId}, registry ${issuer.registry}`,
    `  rebuilt from ${r.seals.length} seal(s) recorded on chain ${sealChainId}; the records chain was not read`,
    "",
    "Seals",
  ];
  for (const s of r.seals) {
    const ok = s.problems.length === 0;
    lines.push(
      `  ${(ok ? "pass" : "FAIL").padEnd(4)}  ${s.sealHash.slice(0, 12)}...  blocks ${s.fromBlock} to ${s.toBlock}, ${s.count} event(s)${s.sealedAt ? `, sealed ${iso(s.sealedAt)}` : ""}`,
    );
    for (const p of s.problems) lines.push(`          ${p}`);
  }
  lines.push(
    "",
    r.chainProblems.length === 0 ? "Chain of seals: complete" : "Chain of seals: broken",
    ...r.chainProblems.map((p) => `  ${p}`),
  );
  if (r.events > 0 && r.lastEventAt !== undefined) {
    lines.push(
      `Rebuilt: ${r.events} event(s), blocks ${r.firstBlock} to ${r.lastBlock}; the issuer's state as of ${iso(r.lastEventAt)}`,
    );
  }
  for (const b of bundles) {
    lines.push(
      "",
      b.path,
      formatResult(b.result, "checked against the state rebuilt from the seals"),
    );
  }
  return lines.join("\n");
}
