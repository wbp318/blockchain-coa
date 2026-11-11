// Phase 1 acceptance: core runs in a browser. Bundles src/index.ts for the browser with Vite and
// fails if the bundle would need anything from Node: a node: import, a Node built-in module,
// or any warning while bundling.
//   node scripts/check-browser-bundle.ts [entry]
import { fileURLToPath } from "node:url";
import { build, createLogger } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const entry = process.argv[2] ?? "src/index.ts";
const problems: string[] = [];
const logger = createLogger("warn", { allowClearScreen: false });
// Bundled whole, as here, the index exports batch-ref statically, so verify()'s dynamic import of it
// cannot split it out; an app that does not use those exports gets the split (plan P5.5). That is
// a note about chunking, not about Node, so it is not a problem for this check.
const note = (msg: string) => {
  if (!msg.includes("INEFFECTIVE_DYNAMIC_IMPORT")) problems.push(msg);
};
logger.warn = note;
logger.warnOnce = note;

const result = await build({
  configFile: false,
  root,
  customLogger: logger,
  logLevel: "warn",
  build: {
    lib: { entry, formats: ["es"], fileName: "core" },
    write: false,
    minify: false,
    emptyOutDir: false,
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
  "output" in r ? r.output : [],
);
for (const o of outputs) {
  if (o.type === "chunk" && /__vite-browser-external|from\s*["']node:|require\(["']/.test(o.code)) {
    problems.push(`${o.fileName} refers to a Node module`);
  }
}
if (problems.length > 0) {
  console.error(`Browser bundle check failed:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
const size = outputs.reduce((n, o) => n + (o.type === "chunk" ? o.code.length : 0), 0);
console.log(`Browser bundle check passed: ${entry}, ${Math.round(size / 1024)} KiB unminified.`);
