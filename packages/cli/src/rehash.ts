// `coa-verify audit --files <dir>` (spec 9.5, threat T8): re-hash the lab's raw data against the
// evidence manifests the package proves. Each leaf's files are looked for under the folder by
// their manifest paths; one that is missing, or differs in size or content, is reported at its
// leaf and path, so an auditor sees exactly which file changed after it was fingerprinted.
//
// A file in a leaf's run folder that its manifest does not list is reported too, as unproven: it
// was added after the run was fingerprinted, or never notarized, so the evidence says nothing
// about it. That does not fail the package; whether it matters is the auditor's judgement.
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
  /** Files in the leaf's run folders that its manifest does not list. */
  unlisted: string[];
}

/** Files the operating system writes by itself, which the lab agent leaves out too (spec 9.6). */
const IGNORED = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);
const ignored = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return IGNORED.has(name.toLowerCase()) || name.startsWith("~$");
};

/**
 * Re-hash every proven leaf's files under `dir`; checkpoints of the audit log are not files and
 * are left out. `hashFile` gives a file's size and SHA-256, or undefined when it is not there;
 * `listFiles` every file under a folder by its relative path, or nothing if there is none.
 */
export async function rehash(
  evidence: AuditPackageReport["evidence"],
  dir: string,
  hashFile: (path: string) => Promise<FileStat | undefined>,
  join: (dir: string, relative: string) => string,
  listFiles?: (dir: string) => Promise<string[]>,
): Promise<LeafFiles[]> {
  const out: LeafFiles[] = [];
  for (const e of evidence) {
    if (e.outcome !== "pass" || e.proof === undefined || e.kind === "audit-log") continue;
    const manifest = e.proof.leaf.manifest;
    const problems: FileProblem[] = [];
    for (const m of manifest) {
      const found = await hashFile(join(dir, m.path));
      if (found === undefined) problems.push({ path: m.path, problem: "missing" });
      else if (found.size !== m.size) problems.push({ path: m.path, problem: "size differs" });
      else if (found.sha256 !== m.sha256)
        problems.push({ path: m.path, problem: "content differs" });
    }
    const unlisted: string[] = [];
    if (listFiles) {
      const listed = new Set(manifest.map((m) => m.path));
      const runs = new Set(
        manifest.flatMap((m) => (m.path.includes("/") ? [m.path.split("/")[0] as string] : [])),
      );
      for (const run of runs) {
        let found: string[];
        try {
          found = await listFiles(join(dir, run));
        } catch {
          continue;
        }
        for (const f of found) {
          const path = `${run}/${f}`;
          if (!listed.has(path) && !ignored(path)) unlisted.push(path);
        }
      }
    }
    out.push({
      leafHash: e.leafHash,
      kind: e.kind ?? "",
      files: manifest.length,
      outcome: problems.length === 0 ? "pass" : "fail",
      problems,
      unlisted: unlisted.sort(),
    });
  }
  return out;
}
