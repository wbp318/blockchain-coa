// Browser tests against the whole local stack (stack.ts): the public verifier on a phone-sized
// Chromium (plans P5.7, P5.8), and the lab console on a desktop one (Phase 6).
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env["E2E_PORT"] ?? 18800);
/** CI's validation pack (plan P10.6): each test's result, as JSON, in this folder too. */
const RESULTS = process.env["VCOA_TEST_RESULTS"];

export default defineConfig({
  testDir: "specs",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: RESULTS
    ? [["list"], ["json", { outputFile: resolve(RESULTS, "playwright.json") }]]
    : [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, ...devices["Pixel 7"] },
  projects: [
    { name: "phone", testIgnore: /(console|empty|policy)[-.]/, use: { ...devices["Pixel 7"] } },
    // The lab console, on its own host next to the verifier's.
    {
      name: "console",
      testMatch: /console[-.].*spec\.ts$/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${PORT + 1}` },
    },
    // An empty organization's console (plan P6.10): from nothing to a verified COA.
    {
      name: "empty",
      testMatch: /empty[-.].*spec\.ts$/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${PORT + 21}` },
    },
    // State mode in miniature (plan P8.10): a batch tested at two labs, and the seal.
    {
      name: "policy",
      testMatch: /policy[-.].*spec\.ts$/,
      use: { ...devices["Pixel 7"], baseURL: `http://localhost:${PORT + 40}` },
    },
  ],
  webServer: {
    command: "node --conditions=source stack.ts",
    url: `http://localhost:${PORT}/__e2e/ready`,
    timeout: 360_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: { E2E_PORT: String(PORT) },
  },
});
