// Correcting and withdrawing a COA in the console (plan P6.4). A correction is a new draft that
// supersedes the COA; once approved and recorded, the verifier shows the old one as replaced and
// the new one as current. A withdrawal is recorded with its reason, and the verifier shows it.
// Both need a fresh code.
import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { advance, code, expectAccessible, settle, signedInAs } from "./console-helpers.ts";

/** An approved, recorded COA made for this test, and a reader's page for its link. */
async function issued(request: APIRequestContext) {
  return (await (await request.post("/__e2e/coa")).json()) as { coaId: string; link: string };
}

async function verdict(browser: Browser, link: string) {
  const reader = await (await browser.newContext()).newPage();
  await reader.goto(link);
  const h = reader.getByRole("heading", { level: 2 }).first();
  await expect(h).not.toHaveText(/Checking|Looking/);
  return reader;
}

test("correct a COA: a new draft from it, approved, and the old one shown as replaced", async ({
  browser,
  request,
}) => {
  const old = await issued(request);
  const { page: p, secret } = await signedInAs(
    browser,
    request,
    ["publisher", "approver"],
    `/coas/${old.coaId}`,
  );
  await expect(p.locator(".status-line .badge")).toHaveText(/^(Recorded|Final)$/);
  await advance(request, 301);
  await p.getByRole("button", { name: "Correct this COA…" }).click();
  await p.getByLabel("What kind of correction").selectOption("minor-correction");
  await p.getByLabel("What is being corrected, and why").fill("Product name misprinted");
  await expectAccessible(p);
  await p.getByRole("button", { name: "Start the correction" }).click();
  const dialog = p.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();

  // The correcting draft, filled in from the COA it corrects.
  await expect(p.getByRole("group", { name: "Correction" })).toBeVisible();
  await expect(p.getByLabel("What is being corrected, and why")).toHaveValue(
    "Product name misprinted",
  );
  await expect(p.getByLabel("Product name")).toHaveValue("Hemp Gummies 25mg");
  // A correction is a new document: it needs the corrected COA as its own PDF.
  await expect(p.getByText("A correction needs its own PDF")).toBeVisible();
  await p.getByLabel("Upload the COA (PDF)").setInputFiles({
    name: "corrected.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.4
% corrected ${old.coaId}
%%EOF
`),
  });
  await expect(p.getByLabel("Replace the PDF")).toBeVisible();
  await p.getByLabel("Product name").fill("Hemp Gummies 25mg (Watermelon)");
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText("No errors: ready to submit.")).toBeVisible();
  await expectAccessible(p);
  await p.getByRole("button", { name: "Submit for approval" }).click();
  await p.getByRole("button", { name: "Approve and record" }).click();
  await expect(p.locator(".status-line .badge")).toHaveText("Approved, recording");
  await expect(p.getByRole("link", { name: "The COA it replaces" })).toBeVisible();
  const corrected = (await p.getByRole("link", { name: /\/v\// }).getAttribute("href")) as string;
  await settle(request);

  // The verifier: the old COA replaced, linking to the correction; the correction current.
  const reader = await verdict(browser, old.link);
  await expect(
    reader.getByRole("heading", { level: 2, name: /Authentic, but replaced/ }),
  ).toBeVisible();
  await reader.getByRole("link", { name: "Open the corrected COA" }).click();
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
  await expect(reader.getByText("Hemp Gummies 25mg (Watermelon)")).toBeVisible();
  expect(reader.url()).toContain(new URL(corrected).pathname);
});

test("withdraw a COA, with its reason, and the verifier says so", async ({ browser, request }) => {
  const coa = await issued(request);
  const { page: p, secret } = await signedInAs(
    browser,
    request,
    ["approver"],
    `/coas/${coa.coaId}`,
  );
  await advance(request, 301);
  await p.getByRole("button", { name: "Withdraw this COA…" }).click();
  await p.getByLabel("Reason").selectOption({ label: "Sample or data found invalid" });
  await p.getByLabel("Explanation").fill("Sample contaminated after testing");
  await p.getByRole("button", { name: "Withdraw the COA" }).click();
  const dialog = p.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(p.getByText("Sample contaminated after testing")).toBeVisible();
  await expect(p.getByRole("button", { name: "Withdraw this COA…" })).toHaveCount(0);
  await settle(request);

  const reader = await verdict(browser, coa.link);
  await expect(
    reader.getByRole("heading", { level: 2, name: "Withdrawn by the lab" }),
  ).toBeVisible();
});

test("unpublish a COA: the service stops serving it, and its link says so", async ({
  browser,
  request,
}) => {
  const coa = await issued(request);
  const { page: p, secret } = await signedInAs(
    browser,
    request,
    ["approver"],
    `/coas/${coa.coaId}`,
  );
  await advance(request, 301);
  await p.getByRole("button", { name: "Unpublish this COA…" }).click();
  await expect(p.getByRole("heading", { name: "Unpublish this COA" })).toBeVisible();
  await expectAccessible(p);
  // Cancel gives focus back to the button that opened the form.
  await p.getByRole("button", { name: "Cancel" }).click();
  await expect(p.getByRole("button", { name: "Unpublish this COA…" })).toBeFocused();
  await p.getByRole("button", { name: "Unpublish this COA…" }).click();
  await p.getByLabel("Why").fill("The client asked us to stop serving it");
  await p.getByRole("button", { name: "Unpublish the COA" }).click();
  const dialog = p.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(
    p.getByText(/^Unpublished .* the verification link says the COA is gone/),
  ).toBeVisible();
  await expect(p.getByRole("button", { name: "Unpublish this COA…" })).toHaveCount(0);
  // Still correctable and withdrawable: unpublishing does not withdraw it.
  await expect(p.getByRole("button", { name: "Withdraw this COA…" })).toBeVisible();

  const reader = await (await browser.newContext()).newPage();
  await reader.goto(coa.link);
  await expect(reader.getByText("The lab has unpublished this COA.")).toBeVisible();
});

test("a publisher alone is not offered correction or withdrawal", async ({ browser, request }) => {
  const coa = await issued(request);
  const { page } = await signedInAs(browser, request, ["publisher"], `/coas/${coa.coaId}`);
  await expect(page.getByRole("img", { name: /QR code for/ })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Correct this COA|Withdraw this COA|Unpublish this COA/ }),
  ).toHaveCount(0);
});
