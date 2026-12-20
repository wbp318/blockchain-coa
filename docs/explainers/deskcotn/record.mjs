// Record an explainer page to a .webm with Playwright's Chromium (no ffmpeg needed; the video has
// captions on screen and no sound).
//   pnpm --filter @vcoa/e2e browsers            (once per machine)
//   node docs/explainers/deskcotn/record.mjs walkthrough [out.webm]
//   node docs/explainers/deskcotn/record.mjs technical   [out.webm]
// The page plays itself when opened with ?auto=1 and sets window.done when it ends.
import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Playwright lives in tests/e2e's dependencies.
const require = createRequire(new URL("../../../tests/e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const [name = "walkthrough", out] = process.argv.slice(2);
if (name !== "walkthrough" && name !== "technical") {
  console.error("usage: record.mjs walkthrough|technical [out.webm]");
  process.exit(2);
}
const page = fileURLToPath(new URL(`./${name}.html`, import.meta.url));
const target = out ?? `deskcotn-${name}.webm`;
const dir = join(tmpdir(), `deskcotn-${Date.now()}`);
mkdirSync(dir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir, size: { width: 1280, height: 720 } },
});
const tab = await context.newPage();
await tab.goto(`${pathToFileURL(page).href}?auto=1`);
await tab.waitForFunction(() => window.done === true, null, { timeout: 480_000, polling: 1000 });
await context.close();
await browser.close();
const file = readdirSync(dir).find((n) => n.endsWith(".webm"));
renameSync(join(dir, file), target);
rmSync(dir, { recursive: true, force: true });
console.log(`recorded ${target}`);
