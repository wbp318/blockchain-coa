// The Bicep compiler for the tests: a pinned release from Microsoft's download host, checked
// against the SHA-256 GitHub records for that release, kept in a per-user cache. Like Hardhat's
// compiler, it needs the network once. BICEP_PATH uses a compiler already installed instead.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const BICEP_VERSION = "0.48.1";

/** Each platform's binary, with the SHA-256 GitHub records for release v0.48.1 (2026-10-05). */
const BINARIES: Record<string, { file: string; sha256: string }> = {
  "win32-x64": {
    file: "bicep-win-x64.exe",
    sha256: "398af294cf16ac4becdbd008a77d148d0e8e91492309a6b60ec911b7e1cab082",
  },
  "linux-x64": {
    file: "bicep-linux-x64",
    sha256: "b09ec25a9d376c1f8e33ede6ed22b587f915ad68488d5db77a6f9541748c7f6e",
  },
  "darwin-arm64": {
    file: "bicep-osx-arm64",
    sha256: "62cd5958c62fa1b738e9b69f24799fabddb90ed83fdb7d6d2563dde376ce479d",
  },
  "darwin-x64": {
    file: "bicep-osx-x64",
    sha256: "6a8188d521a7c6740c8b58983093dfd9f7897d37bdf1551f775022e22397d7c5",
  },
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The compiler's path, downloading and checking it the first time. */
export async function bicep(): Promise<string> {
  const given = process.env["BICEP_PATH"];
  if (given) return given;
  const platform = `${process.platform}-${process.arch}`;
  const binary = BINARIES[platform];
  if (binary === undefined) throw new Error(`no pinned Bicep binary for ${platform}`);
  const dir = join(homedir(), ".cache", "vcoa", `bicep-${BICEP_VERSION}`);
  const path = join(dir, binary.file);
  if (existsSync(path) && sha256(readFileSync(path)) === binary.sha256) return path;
  const url = `https://downloads.bicep.azure.com/v${BICEP_VERSION}/${binary.file}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== binary.sha256) {
    throw new Error(`${url} has SHA-256 ${got}, not the pinned ${binary.sha256}`);
  }
  mkdirSync(dir, { recursive: true });
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, bytes);
  chmodSync(partial, 0o755);
  renameSync(partial, path);
  return path;
}

export interface Compiled {
  template: Record<string, unknown>;
  /** Every warning the compiler printed. */
  warnings: string[];
}

/** Compile a Bicep file to its ARM template; throws with the compiler's errors. */
export async function compile(file: string): Promise<Compiled> {
  const r = spawnSync(await bicep(), ["build", file, "--stdout"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`bicep build failed:\n${r.stderr}`);
  const warnings = r.stderr
    .split(/\r?\n/)
    .filter((l) => /\bWarning\b/.test(l))
    .map((l) => l.trim());
  return { template: JSON.parse(r.stdout) as Record<string, unknown>, warnings };
}
