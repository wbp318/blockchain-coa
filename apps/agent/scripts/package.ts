// Package coa-agent as one executable that needs nothing else installed (spec 9.6; plan P9.3).
//
//   pnpm --filter @vcoa/agent package     ->  apps/agent/dist/exe/coa-agent.exe (on Windows)
//
// 1. Vite bundles the agent and everything it imports into one CommonJS file.
// 2. Node's single executable application support turns that file into a blob.
// 3. postject injects the blob into a copy of the Node binary running this script.
// The result is this Node's own binary with the agent inside: copy it to an instrument PC and run
// it. Injecting the blob invalidates the Node binary's Authenticode signature; signing the
// executable with the company's own certificate is a launch task for the owner.
/// <reference path="./postject.d.ts" />
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, defaultServerConditions } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The fuse Node's single executable support looks for (Node's documentation). */
const SEA_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

/** The release this tree is, from git: `0.9.0` on a tag, `0.9.0-3-gabc1234` after it. */
export function gitVersion(): string {
  try {
    const d = execFileSync("git", ["describe", "--tags", "--always", "--dirty"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    return d.replace(/^v/, "");
  } catch {
    return "unknown";
  }
}

/** Bundle the agent into `<outDir>/coa-agent.cjs`; returns its path. */
export async function bundle(outDir: string, version: string): Promise<string> {
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    ssr: { noExternal: true, resolve: { conditions: ["source", ...defaultServerConditions] } },
    define: { __AGENT_VERSION__: JSON.stringify(version) },
    build: {
      ssr: join(root, "src", "bin.ts"),
      outDir,
      emptyOutDir: true,
      target: "node24",
      minify: false,
      rolldownOptions: {
        output: { format: "cjs", entryFileNames: "coa-agent.cjs", codeSplitting: false },
      },
    },
  });
  return join(outDir, "coa-agent.cjs");
}

/** Turn a bundle into an executable beside it; returns its path. */
export async function executable(bundlePath: string, outDir: string): Promise<string> {
  const blob = join(outDir, "sea-prep.blob");
  const config = join(outDir, "sea-config.json");
  writeFileSync(
    config,
    JSON.stringify({
      main: bundlePath,
      output: blob,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    }),
  );
  execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });
  const exe = join(outDir, process.platform === "win32" ? "coa-agent.exe" : "coa-agent");
  copyFileSync(process.execPath, exe);
  const { inject } = await import("postject");
  await inject(exe, "NODE_SEA_BLOB", readFileSync(blob), {
    sentinelFuse: SEA_FUSE,
    ...(process.platform === "darwin" ? { machoSegmentName: "NODE_SEA" } : {}),
  });
  return exe;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = join(root, "dist", "exe");
  mkdirSync(outDir, { recursive: true });
  const version = gitVersion();
  const exe = await executable(await bundle(outDir, version), outDir);
  // The smoke test: the executable starts, reads its arguments, and knows its version.
  const said = execFileSync(exe, ["--version"], { encoding: "utf8" }).trim();
  if (said !== version) throw new Error(`the executable says ${said}, expected ${version}`);
  const bytes = readFileSync(exe);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  console.log(
    `${exe}\n  version ${said}, ${(bytes.length / 1e6).toFixed(1)} MB, SHA-256 ${sha256}`,
  );
}
