// State mode in miniature (plan P8.10, spec 14.1), in a phone-sized browser: a fictional regulator
// makes every lab's batch references, and a lot tested first at a second lab and then at the demo
// lab shows, on the demo lab's COA, a batch history at two labs: counts and dates, never the other
// lab's results. The regulator's key is trusted only through its document's hash on the chain, and
// the demo lab's records are sealed into a second chain standing in for Ethereum (8.5).
import { expect, type Page, test } from "@playwright/test";
import { expectClean, watch } from "./verifier-helpers.ts";

interface Scenarios {
  STATE_MODE: string;
  VALID: string;
  rpc: string;
}

let s: Scenarios;
test.beforeAll(async ({ request }) => {
  s = (await (await request.get("/__e2e/scenarios")).json()) as Scenarios;
});

const LAB = "Demo Testing Laboratory (fictional)";
const LAB_B = "Example Lab B (fictional)";
const verdict = (page: Page) =>
  page.getByRole("heading", { level: 2, name: "Authentic and current" });
const history = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Batch history" }) });

test("a lot tested at a second lab first: the batch history shows both labs", async ({ page }) => {
  const seen = watch(page);
  await page.goto(`/v/${s.STATE_MODE}`);
  await expect(verdict(page)).toBeVisible();
  const h = history(page);
  await expect(
    h.getByText("Labs recorded 2 samples and 2 COAs for this batch, at 2 labs."),
  ).toBeVisible();
  const labs = h.locator("ul.labs li");
  await expect(labs).toHaveCount(2);
  await expect(labs.filter({ hasText: `${LAB_B}: 1 sample, 1 COA` })).toHaveCount(1);
  await expect(
    labs.filter({ hasText: `${LAB} (the lab that issued this COA): 1 sample, 1 COA` }),
  ).toHaveCount(1);
  await expect(h.getByText(/Batch references come from the Texas Demo Regulator/)).toBeVisible();
  // Lab B's records came first, each named with its lab.
  const items = h.locator("ol.timeline li");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText(`${LAB_B} · Sample received`);
  await expect(items.nth(1)).toContainText(`${LAB_B} · COA issued`);
  await expect(items.nth(3)).toContainText(`${LAB} · COA issued · compliance · this COA`);
  // Never lab B's results: its COA failed, and nothing on the page says so.
  await expect(h.getByText(/fail/i)).toHaveCount(0);
  await expect(page.getByText(/did not supply a valid batch proof/)).toHaveCount(0);
  // Sealed into the second chain.
  await expect(page.getByText("Sealed into Ethereum", { exact: true })).toBeVisible();
  await expectClean(page, seen, s.rpc);
});

test("a batch tested only at the demo lab: one lab", async ({ page }) => {
  await page.goto(`/v/${s.VALID}`);
  await expect(verdict(page)).toBeVisible();
  await expect(
    history(page).getByText("Labs recorded 1 sample and 1 COA for this batch, at 1 lab."),
  ).toBeVisible();
});

test("the regulator's key comes from the chain: a substituted document is refused", async ({
  page,
  request,
}) => {
  await request.get("/__e2e/state-document?tampered=1");
  try {
    await page.goto(`/v/${s.STATE_MODE}`);
    await expect(verdict(page)).toBeVisible();
    await expect(page.getByText(/did not supply a valid batch proof/)).toBeVisible();
    await expect(page.getByText(/at 2 labs/)).toHaveCount(0);
  } finally {
    await request.get("/__e2e/state-document?tampered=0");
  }
});
