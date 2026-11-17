// `coa-verify audit --files <dir>` (spec 9.5, threat T8): re-hash the lab's raw data against the
// evidence manifests the package proves. Each leaf's files are looked for under the folder by
// their manifest paths; one that is missing, or differs in size or content, is reported at its
// leaf and path, so an auditor sees exactly which file changed after it was fingerprinted.
import type { AuditPackageReport } from "@vcoa/core";

export interface FileStat {
  size: number;
  sha256: string;
}

export interface FileProblem {
  path: string;
  problem: "missing" | "size differs" | "content differs";
}

export interface LeafFiles {
  leafHash: string;
  kind: string;
  files: number;
  outcome: "pass" | "fail";
  problems: FileProblem[];
}

/**
 * Re-hash every proven leaf's files under `dir`; checkpoints of the audit log are not files and
 * are left out. `hashFile` gives a file's size and SHA-256, or undefined when it is not there.
 */
export async function rehash(
  evidence: AuditPackageReport["evidence"],
  dir: string,
  hashFile: (path: string) => Promise<FileStat | undefined>,
  join: (dir: string, relative: string) => string,
): Promise<LeafFiles[]> {
  const out: LeafFiles[] = [];
  for (const e of evidence) {
    if (e.outcome !== "pass" || e.proof === undefined || e.kind === "audit-log") continue;
    const problems: FileProblem[] = [];
    for (const m of e.proof.leaf.manifest) {
      const found = await hashFile(join(dir, m.path));
      if (found === undefined) problems.push({ path: m.path, problem: "missing" });
      else if (found.size !== m.size) problems.push({ path: m.path, problem: "size differs" });
      else if (found.sha256 !== m.sha256)
        problems.push({ path: m.path, problem: "content differs" });
    }
    out.push({
      leafHash: e.leafHash,
      kind: e.kind ?? "",
      files: e.proof.leaf.manifest.length,
      outcome: problems.length === 0 ? "pass" : "fail",
      problems,
    });
  }
  return out;
}
