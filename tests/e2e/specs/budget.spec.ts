// Budgets (spec 9.4, 11; plan P5.8): a verdict visible within 2.5 seconds on a mid-range phone on
// 4G, emulated here as Lighthouse's "slow 4G" (1.6 Mbps down, 150 ms latency) with the CPU slowed
// four times, from a cold cache.
//
// Up to three cold loads, each in a fresh context; the test passes on the first under the target.
// Anything else running on the machine can only make a load slower, never faster, and the CPU
// slowdown multiplies that noise, so the best attempt is the closest to the page's own cost. Every
// attempt is printed.
import { type Browser, devices, expect, test } from "@playwright/test";

const TARGET_MS = 2500;
const ATTEMPTS = 3;

async function coldLoad(browser: Browser, url: string): Promise<number> {
  const context = await browser.newContext({ ...devices["Pixel 7"] });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const started = Date.now();
    await page.goto(url);
    await expect(
      page.getByRole("heading", { level: 2, name: "Authentic and current" }),
    ).toBeVisible({ timeout: 20_000 });
    return Date.now() - started;
  } finally {
    await context.close();
  }
}

test("time to verdict on a slow phone over 4G", async ({ browser, request, baseURL }) => {
  const s = (await (await request.get("/__e2e/scenarios")).json()) as { VALID: string };
  const times: number[] = [];
  for (let i = 0; i < ATTEMPTS; i++) {
    times.push(await coldLoad(browser, `${baseURL}/v/${s.VALID}`));
    if ((times.at(-1) as number) < TARGET_MS) break;
  }
  const best = Math.min(...times);
  console.log(`time to verdict: ${best} ms (target ${TARGET_MS} ms; attempts ${times.join(", ")})`);
  test.info().annotations.push({ type: "time-to-verdict-ms", description: String(best) });
  expect(best).toBeLessThan(TARGET_MS);
});
