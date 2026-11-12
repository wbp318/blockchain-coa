// For one deployment: write dist/_headers and dist/_redirects from its verifier.json and the
// build's script hashes. Run after `vite build`, with the deployment's configuration in place:
//   node scripts/deploy-headers.ts [dist/verifier.json]
import { readFileSync, writeFileSync } from "node:fs";
import type { VerifierConfig } from "../src/config-types.ts";
import { headersFile, REDIRECTS } from "../tooling/headers.ts";

const dist = new URL("../dist/", import.meta.url);
const configPath = process.argv[2] ?? new URL("verifier.json", dist);
const config = JSON.parse(readFileSync(configPath, "utf8")) as VerifierConfig;
const { scriptSrc } = JSON.parse(readFileSync(new URL("csp-hashes.json", dist), "utf8")) as {
  scriptSrc: string[];
};
writeFileSync(new URL("_headers", dist), headersFile(config, scriptSrc));
writeFileSync(new URL("_redirects", dist), REDIRECTS);
console.log("wrote dist/_headers and dist/_redirects");
