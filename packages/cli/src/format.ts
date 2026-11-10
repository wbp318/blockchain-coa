// Plain-text output for coa-verify. ASCII only, so it reads the same in every terminal.
import {
  type BindingResult,
  type Check,
  type IssuerInfo,
  type IssuerMetadata,
  type IssuerRef,
  kindName,
  purposeFromCode,
  type VerificationResult,
} from "@vcoa/core";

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
