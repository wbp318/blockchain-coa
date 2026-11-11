// The rest of the COA flows (plan P6.10): a reserved link, whose QR code exists before the PDF
// does, then the COA uploaded under it; and an issued COA's outputs: the QR artwork as PNG and
// SVG, the proof bundle, and the print sheet.
import { expect, test } from "@playwright/test";
import { coaPdf } from "../pdf.ts";
import { signedInAs } from "./console-helpers.ts";

test("a reserved link: its QR code first, then the COA under that link", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["publisher"], "/coas");
  // As the console does on the new-COA page where the profile reserves links first.
  const r = await page.request.post("/api/v1/coas/reserve", { headers: { "x-vcoa-csrf": "1" } });
  expect(r.status()).toBe(201);
  const reserved = (await r.json()) as { coaId: string; link: string };
  await page.goto(`/coas/${reserved.coaId}`);
  await expect(page.getByRole("heading", { name: "Reserved COA" })).toBeVisible();
  await page.getByRole("link", { name: "Upload its PDF" }).click();
  await expect(page.getByText(`Reserved COA ${reserved.coaId}`)).toBeVisible();
  await expect(page.getByRole("img", { name: /^QR code for/ })).toBeVisible();
  await page.getByRole("button", { name: "This sample has no intake" }).click();
  await page.getByLabel("PDF file").setInputFiles({
    name: "reserved.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(coaPdf([`Reserved ${reserved.coaId}`])),
  });
  await page.getByRole("button", { name: "Create the draft" }).click();
  await expect(page.getByLabel("Report number")).toBeVisible();
  // The draft lives at the reserved id, so the QR code printed earlier leads to it.
  expect(new URL(page.url()).pathname).toBe(`/coas/${reserved.coaId}`);
});

test("an issued COA's outputs: QR artwork, the proof bundle, and the print sheet", async ({
  browser,
  request,
}) => {
  const coa = (await (await request.post("/__e2e/coa")).json()) as { coaId: string; link: string };
  const { page } = await signedInAs(browser, request, ["publisher"], `/coas/${coa.coaId}`);
  await expect(page.getByRole("img", { name: `QR code for ${coa.link}` })).toBeVisible();

  const base = `/api/v1/coas/${coa.coaId}`;
  const png = await page.request.get(`${base}/qr.png`);
  expect(png.headers()["content-type"]).toBe("image/png");
  expect((await png.body()).length).toBeGreaterThan(1000);
  const svg = await page.request.get(`${base}/qr.svg`);
  expect(svg.headers()["content-type"]).toContain("image/svg+xml");
  expect(await svg.text()).toMatch(/^<svg/);
  const bundle = (await (await page.request.get(`${base}/bundle`)).json()) as {
    record: { coaId: string };
  };
  expect(bundle.record.coaId).toBe(coa.coaId);
  for (const name of [
    "QR code for print (PNG, 1024 px)",
    "QR code as a vector (SVG)",
    "The proof bundle (JSON)",
  ]) {
    await expect(page.getByRole("link", { name })).toHaveAttribute("download", /.+/);
  }

  // Printed, the page is the sheet alone: the QR code, large, with the link and the lot.
  await page.emulateMedia({ media: "print" });
  const sheet = page.locator(".print-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(coa.link);
  await expect(sheet).toContainText("Scan to verify this certificate of analysis");
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Share and print" })).toBeHidden();
});
