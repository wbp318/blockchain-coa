// Intakes in the console (plan P6.2): a receiver records one through the profile-driven form, the
// worker records it on the chain, the list finds it, and an approver withdraws it with a reason
// after confirming a fresh code. Roles decide what each sees.
import { expect, test } from "@playwright/test";
import {
  advance,
  code,
  expectAccessible,
  settle,
  signedInAs,
  watchCsp,
} from "./console-helpers.ts";

test("record an intake, see it recorded on the chain, find it, and withdraw it", async ({
  browser,
  request,
}) => {
  const lab = Date.now().toString(36).toUpperCase();
  const sampleId = `S-${lab}`;
  const { page } = await signedInAs(browser, request, ["receiver"], "/intakes");
  const csp = watchCsp(page);
  await expect(page.getByRole("heading", { name: "Intakes" })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: "New intake" }).click();
  await expect(page.getByRole("heading", { name: "New intake" })).toBeVisible();
  await page.getByLabel("Lab sample ID").fill(sampleId);
  await page.getByLabel("Product name").fill("Hemp Gummies 10mg");
  await page.getByLabel("Type of product").selectOption("edible");
  await page.getByLabel("Scheme").selectOption("lot");
  await page.getByLabel("Jurisdiction").fill("US-TX");
  // The profile's rule, before anything is sent: a lot id is <producer>|<lot number>.
  await page.getByLabel("Tracking ID").fill(`LOT-${lab}`);
  await page.getByRole("checkbox", { name: "Cannabinoids" }).check();
  await page.getByRole("button", { name: "Record intake" }).click();
  await expect(page.getByText("A lot id is <producer>|<lot number>")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Tracking ID").fill(`HEMP-5|LOT-${lab}`);
  await page.getByRole("button", { name: "Record intake" }).click();

  // The detail page: recording, then recorded once the worker has run.
  await expect(page.getByRole("heading", { name: `Intake ${sampleId}` })).toBeVisible();
  await expect(page.locator(".status-line .badge")).toHaveText("Recording");
  const facts = page.locator("dl.facts").first();
  await expect(facts.getByText("Hemp Gummies 10mg")).toBeVisible();
  await expect(facts.getByText(`Lot number HEMP-5|LOT-${lab} (US-TX)`)).toBeVisible();
  // A receiver records intakes; withdrawing one is an approver's decision.
  await expect(page.getByRole("button", { name: /Withdraw/ })).toHaveCount(0);
  await expectAccessible(page);
  await settle(request);
  await page.getByRole("button", { name: "Refresh" }).click();
  // The local chain treats its head as final, so it may go straight to final.
  await expect(page.locator(".status-line .badge")).toHaveText(/^(Recorded|Final)$/);
  const url = page.url();

  // The list finds it by part of its sample ID.
  await page.getByRole("link", { name: "Intakes" }).click();
  await page.getByLabel("Search").fill(sampleId.toLowerCase());
  const rows = page.locator("table.list tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Hemp Gummies 10mg");
  await expect(rows.first()).toContainText(/Recorded|Final/);
  expect(csp).toEqual([]);

  // An approver withdraws it. Their sign-in is over five minutes old, so a fresh code is asked for.
  const approver = await signedInAs(browser, request, ["approver"], new URL(url).pathname);
  const a = approver.page;
  await expect(a.getByRole("heading", { name: `Intake ${sampleId}` })).toBeVisible();
  await advance(request, 301);
  await a.getByRole("button", { name: "Withdraw this intake…" }).click();
  await a.getByLabel("Reason").selectOption({ label: "Entered in error" });
  await a.getByLabel("Explanation").fill("Logged against the wrong client");
  await a.getByRole("button", { name: "Withdraw intake" }).click();
  const dialog = a.getByRole("dialog", { name: "Confirm it's you" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Code").fill(await code(request, approver.secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toBeHidden();
  await expect(a.locator(".status-line .badge")).toHaveText("Withdrawn");
  await expect(a.getByText("Entered in error: Logged against the wrong client")).toBeVisible();
  await expectAccessible(a);
});

test("an auditor reads intakes but is not offered a new one", async ({ browser, request }) => {
  const { page } = await signedInAs(browser, request, ["auditor"], "/intakes");
  await expect(page.getByRole("heading", { name: "Intakes" })).toBeVisible();
  await expect(page.locator("table.list tbody tr").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "New intake" })).toHaveCount(0);
});

test("an intake with no tracking ID: the console says readers will see no batch history", async ({
  browser,
  request,
}) => {
  const sampleId = `S-NT-${Date.now().toString(36).toUpperCase()}`;
  const { page } = await signedInAs(browser, request, ["receiver"], "/intakes/new");
  await page.getByLabel("Lab sample ID").fill(sampleId);
  await page.getByLabel("Product name").fill("Hemp Tincture 500mg");
  await page.getByLabel("Type of product").selectOption("tincture");
  await page.getByLabel("Scheme").selectOption("lot");
  const note = page.getByText(/^Without a tracking ID, readers of this sample's COAs/);
  await expect(note).toHaveCount(0);
  await page.getByLabel("Scheme").selectOption({ label: "None" });
  await expect(note).toBeVisible();
  await expect(page.getByLabel("Scheme")).toHaveAccessibleDescription(
    /batch history is unavailable/,
  );
  await expectAccessible(page);
  await page.getByRole("checkbox", { name: "Cannabinoids" }).check();
  await page.getByRole("button", { name: "Record intake" }).click();
  await expect(page.getByRole("heading", { name: `Intake ${sampleId}` })).toBeVisible();
  await expect(page.getByText(/^None\. Without a tracking ID/)).toBeVisible();
});
