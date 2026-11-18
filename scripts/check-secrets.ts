// Secret scanning (plan P10.3; spec 13: no secret in the repository). Runs gitleaks with
// .gitleaks.toml over every commit in the history, and over staged and unstaged changes, and
// fails on any finding. The binary is a pinned release, checked against the SHA-256 gitleaks
// publishes for it and kept in a per-user cache, like the Bicep compiler (tools/infra/test/bicep.ts):
// it needs the network once. GITLEAKS_PATH uses one already installed instead.
//
//   node scripts/check-secrets.ts            # the check
//   node scripts/check-secrets.ts <repo>     # another repository, with this one's config
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const GITLEAKS_VERSION = "8.30.1";

/** Each platform's release archive, with the SHA-256 in gitleaks_8.30.1_checksums.txt (2026-03-21). */
const ARCHIVES: Record<string, { file: string; sha256: string }> = {
  "win32-x64": {
    file: "gitleaks_8.30.1_windows_x64.zip",
    sha256: "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e",
  },
  "linux-x64": {
    file: "gitleaks_8.30.1_linux_x64.tar.gz",
    sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
  },
  "linux-arm64": {
    file: "gitleaks_8.30.1_linux_arm64.tar.gz",
    sha256: "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
  },
  "darwin-arm64": {
    file: "gitleaks_8.30.1_darwin_arm64.tar.gz",
    sha256: "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
  },
  "darwin-x64": {
    file: "gitleaks_8.30.1_darwin_x64.tar.gz",
    sha256: "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
  },
};

const root = join(fileURLToPath(import.meta.url), "..", "..");
export const CONFIG = join(root, ".gitleaks.toml");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The gitleaks binary's path, downloading and checking its release the first time. */
export async function gitleaks(): Promise<string> {
  const given = process.env["GITLEAKS_PATH"];
  if (given) return given;
  const platform = `${process.platform}-${process.arch}`;
  const archive = ARCHIVES[platform];
  if (archive === undefined) throw new Error(`no pinned gitleaks release for ${platform}`);
  const dir = join(homedir(), ".cache", "vcoa", `gitleaks-${GITLEAKS_VERSION}`);
  const bin = join(dir, process.platform === "win32" ? "gitleaks.exe" : "gitleaks");
  const stamp = join(dir, "archive.sha256");
  if (existsSync(bin) && existsSync(stamp) && readFileSync(stamp, "utf8") === archive.sha256)
    return bin;
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${archive.file}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== archive.sha256)
    throw new Error(`${url} has SHA-256 ${got}, not the pinned ${archive.sha256}`);
  // Unpacked beside the cache, then moved into place, so a half-finished run leaves nothing used.
  const partial = `${dir}.${process.pid}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const file = join(partial, archive.file);
  writeFileSync(file, bytes);
  // Windows' own tar (bsdtar) reads zip; elsewhere tar reads the .tar.gz.
  const tar =
    process.platform === "win32"
      ? join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe")
      : "tar";
  const r = spawnSync(tar, ["-xf", file, "-C", partial], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`could not unpack ${archive.file}: ${r.stderr || r.error}`);
  rmSync(file);
  writeFileSync(join(partial, "archive.sha256"), archive.sha256);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, ".."), { recursive: true });
  renameSync(partial, dir);
  return bin;
}

/** One finding, as gitleaks reports it (the secret itself is redacted). */
export interface Finding {
  RuleID: string;
  Description: string;
  File: string;
  StartLine: number;
  Commit: string;
  Match: string;
  /** Which scan found it. */
  Scan: "history" | "staged" | "unstaged";
}

/**
 * gitleaks' scan of `repo`: every commit in its history; the staged changes; and every file
 * changed but not staged, or new and not ignored, read whole from the working tree.
 */
export function scan(bin: string, repo: string, config = CONFIG): Finding[] {
  const findings: Finding[] = [];
  const run = (scanned: Finding["Scan"], args: string[], file?: string) => {
    const all = [
      ...args,
      "--config",
      config,
      "--no-banner",
      "--redact",
      "--log-level",
      "error",
      "--report-format",
      "json",
      "--report-path",
      "-",
      "--exit-code",
      "0",
    ];
    const r = spawnSync(bin, all, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`gitleaks ${all.join(" ")} failed: ${r.stderr || r.error}`);
    for (const f of JSON.parse(r.stdout || "[]") as Omit<Finding, "Scan">[])
      findings.push({ ...f, ...(file === undefined ? {} : { File: file }), Scan: scanned });
  };
  run("history", ["git", repo]);
  run("staged", ["git", "--pre-commit", "--staged", repo]);
  const listed = spawnSync(
    "git",
    ["-C", repo, "ls-files", "-z", "--modified", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const files = [...new Set(listed.stdout.split("\0").filter((f) => f !== ""))];
  for (const f of files) {
    if (existsSync(join(repo, f))) run("unstaged", ["dir", join(repo, f)], f);
  }
  return findings;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const repo = resolve(process.argv[2] ?? root);
  const found = scan(await gitleaks(), repo);
  for (const f of found) {
    const where = f.Commit ? `commit ${f.Commit.slice(0, 7)}` : "uncommitted";
    console.error(`FAIL: ${f.RuleID} in ${f.File}:${f.StartLine} (${where}): ${f.Description}`);
  }
  if (found.length > 0) {
    console.error(
      `\nSecret scan failed: ${found.length} finding(s). Remove the secret (and from history, if committed) and rotate it; a value that is public goes in .gitleaks.toml's allowlists by its exact value, with why.`,
    );
    process.exit(1);
  }
  console.log(
    `Secret scan passed: gitleaks ${GITLEAKS_VERSION}, history, staged and unstaged changes.`,
  );
}
