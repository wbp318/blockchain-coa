// Browser tests of the public verifier (plans P5.7, P5.8) on a phone-sized Chromium, against the
// whole local stack (stack.ts).
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env["E2E_PORT"] ?? 18800);

export default defineConfig({
  testDir: "specs",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, ...devices["Pixel 7"] },
  projects: [{ name: "phone", use: { ...devices["Pixel 7"] } }],
  webServer: {
    command: "node --conditions=source stack.ts",
    url: `http://localhost:${PORT}/__e2e/ready`,
    timeout: 240_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: { E2E_PORT: String(PORT) },
  },
});
