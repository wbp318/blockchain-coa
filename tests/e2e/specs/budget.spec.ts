// Budgets (spec 9.4, 11; plan P5.8): a verdict visible within 2.5 seconds on a mid-range phone on
// 4G, emulated here as Lighthouse's "slow 4G" (1.6 Mbps down, 150 ms latency) with the CPU slowed
// four times, from a cold cache.
import { expect, test } from "@playwright/test";

const TARGET_MS = 2500;

test("time to verdict on a slow phone over 4G", async ({ page, request }) => {
  const s = (await (await request.get("/__e2e/scenarios")).json()) as { VALID: string };
  const cdp = await page.context().newCDPSession(page);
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
  await page.goto(`/v/${s.VALID}`);
  await expect(page.getByRole("heading", { level: 2, name: "Authentic and current" })).toBeVisible({
    timeout: 20_000,
  });
  const elapsed = Date.now() - started;
  console.log(`time to verdict: ${elapsed} ms (target ${TARGET_MS} ms)`);
  test.info().annotations.push({ type: "time-to-verdict-ms", description: String(elapsed) });
  expect(elapsed).toBeLessThan(TARGET_MS);
});
