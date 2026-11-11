// The build's published hash (spec 9.4; plan P5.9). Every file of the build has a SHA-256; the
// build hash is the SHA-256 of the list "<sha256>  <path>" per line, sorted by path, which is what
// `sha256sum` prints, so anyone can reproduce it with standard tools. Files a deployment supplies
// or generates are left out, so every lab and mirror serving the same build shows the same hash.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const DEPLOYMENT_FILES = new Set(["verifier.json", "_headers", "_redirects", "build.json"]);

export interface BuildManifest {
  /** SHA-256 of the sorted "<sha256>  <path>" lines. */
  hash: string;
  files: Record<string, string>;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function buildManifest(dist: string): BuildManifest {
  const files: Record<string, string> = {};
  for (const p of walk(dist)) {
    const path = relative(dist, p).split(sep).join("/");
    if (DEPLOYMENT_FILES.has(path)) continue;
    files[path] = createHash("sha256").update(readFileSync(p)).digest("hex");
  }
  const paths = Object.keys(files).sort();
  const listing = paths.map((path) => `${files[path]}  ${path}\n`).join("");
  return {
    hash: createHash("sha256").update(listing).digest("hex"),
    files: Object.fromEntries(paths.map((p) => [p, files[p] as string])),
  };
}
