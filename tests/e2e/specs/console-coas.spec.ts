// Publishing a COA in the console (plan P6.3), the whole way: a receiver records the intake; a
// publisher starts the COA from it with its PDF, fixes what the checks report, imports analytes
// from CSV, and submits; an approver approves after a fresh code; the worker records it; and the
// public verifier, opened from the COA's own link, says it is authentic and current.
import { expect, test } from "@playwright/test";
import { coaPdf } from "../pdf.ts";
import {
  advance,
  code,
  expectAccessible,
  settle,
  signedInAs,
  watchCsp,
} from "./console-helpers.ts";

/** A small PDF, different for each run so its fingerprint is new. */
const pdf = (tag: string) =>
  Buffer.from(
    `%PDF-1.4\n% COA ${tag}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
  );

// T4: the reader sees "Match it to your product" with the product and its lot.
test("from intake to an authentic COA, using only the console and the verifier", async ({
  browser,
  request,
}) => {
  const tag = Date.now().toString(36).toUpperCase();

  // The sample arrives.
  const rx = await signedInAs(browser, request, ["receiver"], "/intakes/new");
  await rx.page.getByLabel("Lab sample ID").fill(`S-${tag}`);
  await rx.page.getByLabel("Product name").fill("Hemp Gummies 10mg");
  await rx.page.getByLabel("Type of product").selectOption("edible");
  await rx.page.getByLabel("Scheme").selectOption("lot");
  await rx.page.getByLabel("Jurisdiction").fill("US-TX");
  await rx.page.getByLabel("Tracking ID").fill(`HEMP-5|LOT-${tag}`);
  await rx.page.getByRole("button", { name: "Record intake" }).click();
  await expect(rx.page.getByRole("heading", { name: `Intake S-${tag}` })).toBeVisible();
  const intakePath = new URL(rx.page.url()).pathname;
  await settle(request);

  // The publisher starts the COA from the intake, with its PDF.
  const pub = await signedInAs(browser, request, ["publisher"], intakePath);
  const p = pub.page;
  const csp = watchCsp(p);
  await p.getByRole("link", { name: "Publish a COA for this sample" }).click();
  await expect(p.getByRole("heading", { name: "New COA" })).toBeVisible();
  await expect(p.getByText(`S-${tag}`)).toBeVisible();
  await p.getByLabel("PDF file").setInputFiles({
    name: `COA-${tag}.pdf`,
    mimeType: "application/pdf",
    buffer: pdf(tag),
  });
  await expect(p.getByText("fingerprint")).toBeVisible();
  await expectAccessible(p);
  await p.getByRole("button", { name: "Create the draft" }).click();

  // The draft, filled in from the intake; the checks say what is missing.
  await expect(p.getByLabel("Product name")).toHaveValue("Hemp Gummies 10mg");
  await expect(p.getByLabel("Lab sample ID")).toHaveValue(`S-${tag}`);
  const errors = p.getByRole("list", { name: "Errors" });
  await expect(errors).toContainText("report.number");
  await expect(errors).toContainText("report.approvedBy");
  await expect(p.getByRole("button", { name: "Submit for approval" })).toBeDisabled();
  await expectAccessible(p);

  await expect(errors).toContainText("report.result");
  await p.getByLabel("Report number").fill(`R-${tag}`);
  await p.getByLabel("Overall result").selectOption("pass");
  await p.getByRole("button", { name: "Add a signatory" }).click();
  await p.getByLabel("Name, row 1").fill("Dana Ruiz");
  await p.getByLabel("Title, row 1").fill("Laboratory Director");
  // Named by its visible label, "(optional)" included (P10.5).
  await p.getByRole("textbox", { name: /^Delta-9 THC( \(optional\))?$/ }).fill("0.21");
  await p.getByRole("button", { name: "Import from CSV or JSON…" }).click();
  await p
    .getByLabel("Paste what your LIMS exports, or choose the file")
    .fill("Analyte,Result,Unit,LOD,LOQ\nDelta-9 THC,0.21,%,0.001,0.003\nTHCA,ND,%,0.001,0.003\n");
  await p.getByRole("button", { name: "Import", exact: true }).click();
  await expect(p.getByLabel("Analyte, row 2")).toHaveValue("THCA");
  await expect(p.getByLabel("Qualifier, row 2")).toHaveValue("nd");
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText("No errors: ready to submit.")).toBeVisible();
  // The preview: the verifier's own components, showing the draft as a reader will see it.
  await p.getByRole("button", { name: "Preview as readers see it" }).click();
  const preview = p.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("heading", { name: "Match it to your product" })).toBeVisible();
  await expect(preview.getByText("Hemp Gummies 10mg")).toBeVisible();
  await expect(preview.getByText("0.21 %")).toBeVisible();
  await expectAccessible(p);
  await p.getByRole("button", { name: "Back to editing" }).click();
  await p.getByRole("button", { name: "Submit for approval" }).click();
  await expect(p.locator(".status-line .badge")).toHaveText("Submitted");
  const coaPath = new URL(p.url()).pathname;
  expect(csp).toEqual([]);

  // The approver approves, confirming with a fresh code.
  const ap = await signedInAs(browser, request, ["approver"], coaPath);
  const a = ap.page;
  await expect(a.getByRole("button", { name: "Approve and record" })).toBeEnabled();
  await advance(request, 301);
  await a.getByRole("button", { name: "Approve and record" }).click();
  const dialog = a.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, ap.secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(a.locator(".status-line .badge")).toHaveText("Approved, recording");
  await expect(a.getByRole("img", { name: /QR code for/ })).toBeVisible();
  await expect(a.getByRole("region", { name: "Preview" })).toContainText("Hemp Gummies 10mg");
  await expectAccessible(a);

  // The worker records it; the verifier, from the COA's own link, says it is authentic.
  await settle(request);
  await a.getByRole("button", { name: "Refresh" }).click();
  await expect(a.locator(".status-line .badge")).toHaveText(/^(Recorded|Final)$/);
  const link = (await a.getByRole("link", { name: /\/v\// }).getAttribute("href")) as string;
  const reader = await (await browser.newContext()).newPage();
  await reader.goto(link);
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
  await expect(reader.getByText("Hemp Gummies 10mg")).toBeVisible();
});

test("stamped: the service adds a QR code page; the stamped file is the one on record", async ({
  browser,
  request,
}) => {
  const tag = Date.now().toString(36).toUpperCase();
  const { page: p } = await signedInAs(browser, request, ["publisher", "approver"], "/coas/new");
  await p.getByRole("button", { name: "This sample has no intake" }).click();
  await p.getByLabel("PDF file").setInputFiles({
    name: `COA-${tag}.pdf`,
    mimeType: "application/pdf",
    buffer: Buffer.from(coaPdf([`Certificate of analysis ${tag}`, "Hemp Gummies 25mg"])),
  });
  await p
    .getByRole("radio", { name: "Add a page at the end with the QR code and the link" })
    .check();
  await p.getByRole("button", { name: "Create the draft" }).click();
  await expect(p.getByText("Stamped with its QR code by the service")).toBeVisible();

  await p.getByLabel("Report number").fill(`R-S-${tag}`);
  await p.getByLabel("Product name").fill("Hemp Gummies 25mg");
  await p.getByLabel("Lab sample ID").fill(`S-${tag}`);
  await p.getByLabel("Type of product").selectOption("edible");
  await p.getByLabel("Overall result").selectOption("pass");
  await p.getByRole("button", { name: "Add a signatory" }).click();
  await p.getByLabel("Name, row 1").fill("Dana Ruiz");
  await p.getByLabel("Title, row 1").fill("Laboratory Director");
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText("No errors: ready to submit.")).toBeVisible();
  await p.getByRole("button", { name: "Submit for approval" }).click();
  await p.getByLabel("Why there is no intake").selectOption("legacy");
  await p.getByRole("button", { name: "Approve and record" }).click();
  await expect(p.getByText(/stamped by the service from an original/)).toBeVisible();
  await settle(request);

  // The stamped file, as a reader might receive it, checks out in the verifier on its own.
  const coaId = new URL(p.url()).pathname.split("/").pop() as string;
  const stamped = await (await p.request.get(`/api/v1/coas/${coaId}/file`)).body();
  const link = (await p.getByRole("link", { name: /\/v\// }).getAttribute("href")) as string;
  const reader = await (await browser.newContext()).newPage();
  await reader.goto(new URL(link).origin);
  await reader.locator('input[type="file"]').setInputFiles({
    name: "stamped.pdf",
    mimeType: "application/pdf",
    buffer: stamped,
  });
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
});
