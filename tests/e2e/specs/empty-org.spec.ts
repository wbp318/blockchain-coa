// Phase 6's done-when (plan P6.10): starting from an empty organization, a new user records an
// intake, publishes a COA, and verifies it, using only the console and the verifier. The
// organization is as the operator leaves it: its issuer registered on-chain by the lab's admin,
// and an administrator account. Everything else happens here: the lab's public details and the
// service's signer, each set from the admin's own wallet; the roles for the work; the intake; the
// COA; and the reader's check, by link and by file.
import { type APIRequestContext, expect, type Locator, test } from "@playwright/test";
import { coaPdf } from "../pdf.ts";
import {
  expectAccessible,
  firstSignIn,
  type Login,
  navLinks,
  settle,
  watchCsp,
} from "./console-helpers.ts";

/** The admin pastes the call into their wallet and sends it; the worker then sees it. */
async function sendFromWallet(request: APIRequestContext, panel: Locator) {
  const to = (await panel.getByTestId("tx-to").textContent()) as string;
  const data = (await panel.getByTestId("tx-data").textContent()) as string;
  expect((await request.post("/__e2e/admin-send", { data: { to, data } })).ok()).toBe(true);
  await settle(request);
}

test("a new lab: set up, record an intake, publish a COA, and verify it", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  const login = (await (await request.get("/__e2e/admin")).json()) as Login;
  const csp = watchCsp(page);
  await page.goto("/");
  await firstSignIn(page, request, login);
  expect(await navLinks(page)).toEqual(["Dashboard", "Audit log", "Settings"]);

  // 1. The lab's public details, set on the chain from the admin's wallet.
  await page.goto("/settings");
  await expect(page.getByText("No issuer document yet")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Set up the lab's details" }).click();
  await page.getByLabel("Legal name").fill("New Lab LLC");
  await page.getByLabel("Name readers see").fill("New Lab");
  await page.getByLabel("Jurisdiction, row 1 of licences").fill("US-TX");
  await page.getByLabel("Issued by, row 1 of licences").fill("Texas DSHS");
  await page.getByLabel("Number, row 1 of licences").fill("DSHS-4242");
  await page.getByLabel("Contact email").fill("qa@newlab.example");
  await page.getByRole("button", { name: "Prepare the change" }).click();
  const details = page.getByRole("region", { name: "Set the new details on the blockchain" });
  await sendFromWallet(request, details);
  await expect(details).toHaveCount(0, { timeout: 15_000 });
  const doc = page.getByRole("region", { name: "The lab's public details" });
  await expect(doc.getByText("On the blockchain", { exact: true })).toBeVisible();

  // 2. The service's signer, authorized from the same wallet once the worker reports it.
  await settle(request);
  const authorize = page.getByRole("region", { name: "Authorize the service's signer" });
  await expect(authorize).toBeVisible({ timeout: 15_000 });
  await sendFromWallet(request, authorize);
  await expect(page.getByText(/^Authorized from .*, no end date$/)).toBeVisible({
    timeout: 15_000,
  });

  // 3. The administrator takes on the lab's work.
  await page.goto("/settings/users");
  const me = page.getByRole("row", { name: new RegExp(login.email) });
  await me.getByRole("button", { name: `Change the roles of ${login.email}` }).click();
  const roles = page.getByRole("form", { name: `Roles of ${login.email}` });
  for (const role of ["Sample receiver", "Publisher", "Approver"]) {
    await roles.getByRole("checkbox", { name: role }).check();
  }
  await roles.getByRole("button", { name: "Save roles" }).click();
  await expect(me).toContainText("Sample receiver, Publisher, Approver, Administrator");
  await page.reload();
  await expect
    .poll(() => navLinks(page))
    .toEqual(["Dashboard", "Intakes", "COAs", "Evidence", "Audit log", "Settings"]);

  // 4. The sample arrives.
  await page.goto("/intakes/new");
  await page.getByLabel("Lab sample ID").fill("N-0001");
  await page.getByLabel("Product name").fill("Hemp Gummies 25mg");
  await page.getByLabel("Type of product").selectOption("edible");
  await page.getByRole("button", { name: "Record intake" }).click();
  await expect(page.getByRole("heading", { name: "Intake N-0001" })).toBeVisible();
  await settle(request);

  // 5. The COA, from its intake and its PDF, approved.
  await page.getByRole("link", { name: "Publish a COA for this sample" }).click();
  await page.getByLabel("PDF file").setInputFiles({
    name: "COA-N-0001.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(coaPdf(["New Lab LLC - Certificate of Analysis", "Hemp Gummies 25mg"])),
  });
  await page.getByRole("button", { name: "Create the draft" }).click();
  await expect(page.getByLabel("Lab name")).toHaveValue("New Lab LLC");
  await page.getByLabel("Report number").fill("NL-2026-0001");
  await page.getByLabel("Overall result").selectOption("pass");
  await page.getByRole("button", { name: "Add a signatory" }).click();
  await page.getByLabel("Name, row 1").fill("Sam Rivera");
  await page.getByLabel("Title, row 1").fill("Laboratory Director");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("No errors: ready to submit.")).toBeVisible();
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await page.getByRole("button", { name: "Approve and record" }).click();
  await expect(page.locator(".status-line .badge")).toHaveText("Approved, recording");
  await settle(request);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".status-line .badge")).toHaveText(/^(Recorded|Final)$/);
  expect(csp).toEqual([]);

  // 6. A reader checks it: by the COA's own link, and by the file alone.
  const link = (await page.getByRole("link", { name: /\/v\// }).getAttribute("href")) as string;
  const reader = await (await browser.newContext()).newPage();
  await reader.goto(link);
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
  await expect(reader.getByText("New Lab", { exact: true })).toBeVisible();
  await reader.goto(new URL(link).origin);
  await reader.locator('input[type="file"]').setInputFiles({
    name: "COA-N-0001.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(coaPdf(["New Lab LLC - Certificate of Analysis", "Hemp Gummies 25mg"])),
  });
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
});
