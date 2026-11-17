// The audit log (plan P6.8): an auditor sees that the hash chain is intact, filters by kind of
// action and by person, and exports the log as CSV and as JSON lines; each export is recorded in
// the log itself. Other roles do not see it.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectAccessible, signedInAs, watchCsp } from "./console-helpers.ts";

test("an auditor reads, filters, and exports the audit log; exports are recorded", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["auditor"], "/audit");
  const csp = watchCsp(page);
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await expect(page.getByText("The hash chain is intact")).toBeVisible();
  const rows = page.locator("table.audit tbody tr");
  await expect(rows.first()).toBeVisible();
  await expectAccessible(page);

  // Only COA actions.
  await page.getByLabel("What").selectOption({ label: "COAs" });
  await page.getByRole("button", { name: "Show", exact: true }).click();
  // The table shows the previous rows until the filtered page arrives: wait for every row.
  const every = (words: string) => async () =>
    (await rows.allInnerTexts()).every((text) => text.includes(words));
  await expect.poll(every("coa.")).toBe(true);

  // Only one person's actions: the auditor's own.
  await page.getByLabel("What").selectOption({ label: "Signing in and out" });
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect.poll(every("auth.")).toBe(true);
  await rows.filter({ hasText: "You" }).first().getByRole("button", { name: "You" }).click();
  await expect(page.getByText(/^Only actions by user:/)).toBeVisible();
  await expect.poll(every("You")).toBe(true);

  // Exports: a CSV, then JSON lines with every hash; each is recorded.
  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as CSV" }).click();
  const csvFile = await csv;
  expect(csvFile.suggestedFilename()).toMatch(/^audit-demo-lab-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = readFileSync(await csvFile.path(), "utf8");
  expect(csvText.split("\r\n")[0]).toBe(
    "seq,at,actor,actor_name,action,subject,data,prev_hash,hash",
  );
  const jsonl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export with hashes (JSON lines)" }).click();
  const lines = readFileSync(await (await jsonl).path(), "utf8")
    .trim()
    .split("\n");
  const last = JSON.parse(lines.at(-1) as string) as { action: string; hash: string };
  expect(last.hash).toMatch(/^[0-9a-f]{64}$/);
  // The CSV export is in the JSON lines; the JSON lines export follows it in the log.
  expect(last.action).toBe("audit.export");

  await page.getByRole("button", { name: "Everyone" }).click();
  await page.getByLabel("What").selectOption({ label: "Exports of this log" });
  await page.getByRole("button", { name: "Show", exact: true }).click();
  // Table cells join without a space in the row's text.
  await expect(rows.first()).toContainText(/You\s*exported the audit log/);
  expect(await rows.count()).toBeGreaterThanOrEqual(2);
  expect(csp).toEqual([]);
});

test("an auditor builds an audit package for a COA", async ({ browser, request }) => {
  const { coaId } = (await (await request.post("/__e2e/coa")).json()) as { coaId: string };
  const { page } = await signedInAs(browser, request, ["auditor"], "/audit");
  const csp = watchCsp(page);
  const section = page.getByRole("region", { name: "Audit package" });
  await expect(
    section.getByLabel("One COA, with its corrections, intake, and evidence"),
  ).toBeChecked();
  await section.getByLabel("COA ID").fill(coaId);
  await expectAccessible(page);
  const download = page.waitForEvent("download");
  await section.getByRole("button", { name: "Build the audit package" }).click();
  const zip = await download;
  expect(zip.suggestedFilename()).toMatch(
    new RegExp(`^audit-demo-lab-${coaId}-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]zip$`),
  );
  // A zip file: it starts with the local file header's signature.
  expect(
    readFileSync(await zip.path())
      .subarray(0, 2)
      .toString("latin1"),
  ).toBe("PK");
  expect(csp).toEqual([]);
});

test("a publisher has no audit log", async ({ browser, request }) => {
  const { page } = await signedInAs(browser, request, ["publisher"], "/audit");
  await expect(page.getByRole("alert")).toContainText("Requires audit");
  await expect(
    page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Audit log" }),
  ).toHaveCount(0);
});
