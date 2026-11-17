// Evidence in the console (plan P9.4): a publisher finds the evidence the lab agent sent for the
// draft's sample, links it, is warned about a leaf whose batch is not on the blockchain yet, and
// removes it; the Evidence pages list the sample's leaves, show a leaf's files and the COA it
// supports, and give its proof.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectAccessible, signedInAs, watchCsp } from "./console-helpers.ts";

test("linking evidence to a COA, and the evidence pages", async ({ browser, request }) => {
  const tag = Date.now().toString(36).toUpperCase();
  const sample = `S-EV-${tag}`;
  const send = async (run: string, record: boolean) => {
    const r = await request.post(
      `/__e2e/evidence?sample=${sample}&run=${run}${record ? "&record=1" : ""}`,
    );
    return ((await r.json()) as { leafHash: string }).leafHash;
  };
  const recorded = await send(`run-${tag}-a`, true);
  const waiting = await send(`run-${tag}-b`, false);
  const { coaId } = (await (await request.post(`/__e2e/draft?sample=${sample}`)).json()) as {
    coaId: string;
  };

  const { page } = await signedInAs(browser, request, ["publisher"], `/coas/${coaId}`);
  const csp = watchCsp(page);
  const section = page.getByRole("group", { name: "Evidence" });
  await expect(section.getByText("No evidence linked.")).toBeVisible();

  // The sample's evidence, found and linked; each takes a label from its instrument and run.
  await section.getByRole("button", { name: `Find evidence for sample ${sample}` }).click();
  const found = section.getByRole("table", { name: `Evidence for sample ${sample}` });
  await expect(found.getByRole("row")).toHaveCount(3);
  await found.getByRole("button", { name: `Link run-${tag}-a/data.raw and 1 more` }).click();
  await found.getByRole("button", { name: `Link run-${tag}-b/data.raw and 1 more` }).click();
  const linked = section.getByRole("table", { name: "Linked evidence" });
  await expect(linked.getByRole("row")).toHaveCount(3);
  await expect(linked.getByLabel(`Label for leaf ${recorded.slice(0, 10)}`)).toHaveValue(
    `LC-7, run-${tag}-a`,
  );
  await page.getByRole("button", { name: "Save draft" }).click();

  // The checks warn that one leaf is not on the blockchain yet.
  const warnings = page.getByRole("list", { name: "Warnings" });
  await expect(warnings).toContainText("not on the blockchain yet");
  await expect(linked).toContainText("Waiting for its batch");
  await expectAccessible(page);

  // Removed and saved: the warning goes.
  await linked
    .getByRole("row")
    .filter({ has: page.getByLabel(`Label for leaf ${waiting.slice(0, 10)}`) })
    .getByRole("button", { name: "Remove" })
    .click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(linked.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("Unsaved changes")).toBeHidden();
  await expect(page.getByText("not on the blockchain yet")).toBeHidden();

  // The Evidence pages: the sample's two leaves, one recorded, one waiting.
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: "Evidence" })
    .click();
  await page.getByLabel("Lab sample ID").fill(sample);
  const leaves = page.getByRole("table", { name: "Evidence leaves" });
  await expect(leaves.getByRole("row")).toHaveCount(3);
  // The local chain finalizes quickly, so the recorded leaf may already be final.
  await expect(leaves).toContainText(/Recorded|Final/);
  await expect(leaves).toContainText("Waiting for its batch");
  await expect(page.getByRole("table", { name: "Evidence batches" })).toBeVisible();
  await expectAccessible(page);

  // A leaf's page: its files, the COA it supports, and its proof.
  await leaves.getByRole("link", { name: `run-${tag}-a/data.raw and 1 more` }).click();
  await expect(page.getByRole("heading", { name: "Evidence: raw data" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Files" })).toContainText(
    `run-${tag}-a/sequence.csv`,
  );
  await expect(page.locator(`a[href="/coas/${coaId}"]`)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download the proof" }).click(),
  ]);
  const proof = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(proof).toMatchObject({ leafHash: recorded, leaf: { labSampleIds: [sample] } });
  await expectAccessible(page);
  expect(csp).toEqual([]);
});
