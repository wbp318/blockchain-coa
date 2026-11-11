// pnpm present, end to end (run after the browser tests, with node:test): the presenter's page and
// controls answer only on this computer, the chain proxy refuses anything but reads, and a COA
// issued live from the page reaches "Authentic and current" in the verifier with no warnings,
// within the minute spec 11 allows for recording.
import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { chromium, devices } from "@playwright/test";
import { type Lab, startLab } from "./lab.ts";

const port = Number(process.env["E2E_PRESENT_PORT"] ?? 18801);
const base = `http://localhost:${port}`;
let lab: Lab | undefined;
before(async () => {
  lab = await startLab({ port, base, mode: "present" });
});
after(() => lab?.stop());

/** The status of a request with exactly these headers (fetch will not send another Host). */
const status = (path: string, method = "GET", headers: Record<string, string> = {}) =>
  new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });

test("the presenter's page and controls answer only on this computer", async () => {
  assert.equal(await status("/present"), 200);
  assert.equal(await status("/present/files/genuine.pdf"), 200);
  for (const headers of [
    { host: "demo-lab.trycloudflare.com" },
    { "cf-connecting-ip": "203.0.113.7" },
    { "x-forwarded-for": "203.0.113.7" },
  ]) {
    assert.equal(await status("/present", "GET", headers), 404);
    assert.equal(await status("/present/issue", "POST", headers), 404);
  }
  // The verifier itself is for everyone.
  assert.equal(await status("/", "GET", { host: "demo-lab.trycloudflare.com" }), 200);
});

test("the chain proxy forwards reads and refuses anything else", async () => {
  const call = (method: string, params: unknown[] = []) =>
    fetch(`${base}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  assert.equal((await call("eth_blockNumber")).status, 200);
  assert.equal((await call("eth_sendRawTransaction", ["0x00"])).status, 403);
  assert.equal((await call("evm_mine")).status, 403);
  assert.equal((await call("hardhat_setBalance")).status, 403);
});

test("a COA issued live becomes Authentic and current, with no warnings", async () => {
  const browser = await chromium.launch();
  try {
    const desk = await browser.newPage();
    await desk.goto(`${base}/present`);
    await desk.getByRole("button", { name: "Issue a new COA" }).click();
    await desk.waitForURL(/\/present#live$/);
    const link = await desk.locator("#live a").first().getAttribute("href");
    assert.match(link ?? "", /^http:\/\/localhost:\d+\/v\/[0-9A-Z]{26}$/);

    const phone = await (await browser.newContext({ ...devices["Pixel 7"] })).newPage();
    /** Opens the link, waits for every check, and says whether the page shows `words`. */
    const shows = async (words: string) => {
      await phone.goto(link as string);
      await phone.getByRole("heading", { level: 2 }).first().waitFor();
      await phone.waitForFunction(
        () => !(document.body.textContent ?? "").includes("Checking batch history"),
      );
      return (await phone.getByText(words).count()) > 0;
    };
    const within = async (seconds: number, words: string, present: boolean) => {
      const end = Date.now() + seconds * 1000;
      while (Date.now() < end) {
        if ((await shows(words)) === present) return true;
        await phone.waitForTimeout(1000);
      }
      return false;
    };
    // Recorded within the minute spec 11 allows; the intake went in an earlier block than the
    // COA, so there is no warning about it, nor any other.
    assert.ok(await within(60, "Authentic and current", true), "not Authentic within 60 s");
    const warnings = phone.locator(".warnings");
    assert.equal(await warnings.count(), 0, await warnings.allInnerTexts().then(String));
    // A block every 2 seconds: the note that finality is pending goes almost at once.
    assert.ok(await within(10, "waiting for final confirmation", false), "never final");
  } finally {
    await browser.close();
  }
});
