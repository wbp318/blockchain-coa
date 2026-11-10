// Writes JSON Schema (draft 2020-12) for every protocol document into json-schema/.
//   node scripts/gen-json-schema.ts           write the files
//   node scripts/gen-json-schema.ts --check   fail if the committed files are out of date
//
// JSON Schema cannot express every rule: cross-member rules (manifest order, one active VRF
// key, supersession needs revision >= 1, and so on) and the canonical JSON profile live only
// in the zod schemas and in spec section 6. The generated files are documentation.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateJsonSchemas } from "../src/json-schema.ts";

const dir = new URL("../json-schema/", import.meta.url);
const files = generateJsonSchemas();

if (process.argv.includes("--check")) {
  const existing = existsSync(dir) ? readdirSync(dir) : [];
  const stale = [
    ...Object.entries(files)
      .filter(
        ([name, text]) =>
          !existing.includes(name) || readFileSync(new URL(name, dir), "utf8") !== text,
      )
      .map(([name]) => name),
    ...existing.filter((name) => !(name in files)),
  ];
  if (stale.length > 0) {
    console.error(
      `JSON Schema out of date: ${stale.join(", ")}. Run: pnpm --filter @vcoa/core gen:schemas`,
    );
    process.exit(1);
  }
  console.log("JSON Schema up to date.");
} else {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(new URL(name, dir), text);
  console.log(`wrote ${Object.keys(files).length} files`);
}
