// After `vite build`: write dist/build.json (every file's SHA-256 and the build hash) and print the
// hash. The same source and lockfile give the same hash on any machine (plan P5.9).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildManifest } from "../tooling/manifest.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const manifest = buildManifest(dist);
writeFileSync(`${dist}build.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`verifier build hash: ${manifest.hash}`);
