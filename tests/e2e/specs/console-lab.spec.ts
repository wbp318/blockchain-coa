// The lab on the blockchain (plans P6.6, P6.7): the service's signer, authorized; and a change to
// the lab's public details, prepared in the console, sent from the issuer admin's own wallet, and
// confirmed when the worker sees it on the blockchain, after which readers get the new details. And
// an encrypted backup of a batch reference key, for the administrator to keep offline (P7.1), and
// replacing the key in use, after which earlier COAs still prove their batch (P7.2).
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { toFunctionSelector } from "viem";
import { expectAccessible, settle, signedInAs, watchCsp } from "./console-helpers.ts";

test("the signer is authorized; new details are prepared, sent from the admin's wallet, and confirmed", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["admin"], "/settings");
  const csp = watchCsp(page);
  await expect(page.getByRole("heading", { name: "The lab's public details" })).toBeVisible();
  const details = page.getByRole("region", { name: "The lab's public details" });
  const signer = page.getByRole("region", { name: "The service's signer" });
  await expect(signer.getByText(/^Authorized from .*, no end date$/)).toBeVisible();
  await expect(details.getByText("On the blockchain", { exact: true })).toBeVisible();
  await expectAccessible(page);

  const email = `qa+${Date.now()}@demolab.example`;
  await page.getByRole("button", { name: "Change the details" }).click();
  await page.getByLabel("Contact email").fill(email);
  await page.getByRole("button", { name: "Prepare the change" }).click();
  const tx = page.getByRole("region", { name: "Set the new details on the blockchain" });
  await expect(tx).toBeVisible();
  await expect(tx.getByRole("status")).toContainText("Waiting for the blockchain");
  await expectAccessible(page);

  // The admin pastes the fields into their wallet and sends it; the worker then sees it.
  const to = (await tx.getByTestId("tx-to").textContent()) as string;
  const data = (await tx.getByTestId("tx-data").textContent()) as string;
  expect((await request.post("/__e2e/admin-send", { data: { to, data } })).ok()).toBe(true);
  await settle(request);

  // The console notices on its own, and the new details are the ones readers get.
  await expect(tx).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(email)).toBeVisible();
  await expect(details.getByText("On the blockchain", { exact: true })).toBeVisible();
  const verifier = `http://localhost:${Number(new URL(page.url()).port) - 1}`;
  const served = (await (await request.get(`${verifier}/public/v1/issuer`)).json()) as {
    contact: { email: string };
  };
  expect(served.contact.email).toBe(email);
  expect(csp).toEqual([]);
});

test("an administrator downloads an encrypted backup of a batch reference key", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["admin"], "/settings");
  const csp = watchCsp(page);
  const keys = page.getByRole("region", { name: "Batch reference keys" });
  await expect(keys.getByRole("row", { name: /k1 In use/ })).toBeVisible();
  await keys.getByRole("button", { name: "Download a backup of key k1" }).click();
  const form = page.getByRole("form", { name: "Backup of key k1" });
  await form.getByLabel("Passphrase", { exact: true }).fill("a passphrase for the safe");
  await form.getByLabel("The passphrase again").fill("a passphrase for the sofa");
  await form.getByRole("button", { name: "Download the backup" }).click();
  await expect(form.getByText("The two passphrases differ.")).toBeVisible();
  await expectAccessible(page);

  await form.getByLabel("The passphrase again").fill("a passphrase for the safe");
  const download = page.waitForEvent("download");
  await form.getByRole("button", { name: "Download the backup" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^vrf-key-demo-lab-k1-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = JSON.parse(readFileSync(await file.path(), "utf8")) as Record<string, unknown>;
  expect(backup).toMatchObject({ type: "vrf-key-backup", v: 1, keyId: "k1" });
  await expect(keys.getByRole("status")).toContainText("Keep it offline");
  await expect(form).toHaveCount(0);
  expect(csp).toEqual([]);
});

test("the administrator replaces the batch reference key; earlier COAs still prove their batch", async ({
  browser,
  request,
}) => {
  const coa = (await (await request.post("/__e2e/coa")).json()) as { coaId: string; link: string };
  const { page } = await signedInAs(browser, request, ["admin"], "/settings");
  const csp = watchCsp(page);
  const keys = page.getByRole("region", { name: "Batch reference keys" });
  await keys.getByRole("button", { name: "Replace the key in use" }).click();
  const form = page.getByRole("form", { name: "Replace the key in use" });
  await expectAccessible(page);
  await form.getByRole("button", { name: "Make the new key" }).click();
  const waiting = keys.getByRole("status");
  await expect(waiting).toContainText("replaces the one in use as soon as the blockchain has");
  const newKey = (await waiting.locator("code").textContent()) as string;
  await expect(
    keys.getByRole("row", { name: new RegExp(`${newKey} New, waiting for the blockchain`) }),
  ).toBeVisible();
  await expect(keys.getByRole("row", { name: /k1 In use/ })).toBeVisible();

  // The admin sets the lab's new details on-chain; the new key takes over.
  const tx = page.getByRole("region", { name: "Set the new details on the blockchain" });
  const to = (await tx.getByTestId("tx-to").textContent()) as string;
  const data = (await tx.getByTestId("tx-data").textContent()) as string;
  expect((await request.post("/__e2e/admin-send", { data: { to, data } })).ok()).toBe(true);
  await settle(request);
  await expect(tx).toHaveCount(0, { timeout: 15_000 });
  await expect(keys.getByRole("row", { name: new RegExp(`${newKey} In use`) })).toBeVisible({
    timeout: 15_000,
  });
  await expect(keys.getByRole("row", { name: /k1 Retired/ })).toBeVisible();
  await expect(waiting).toHaveCount(0);

  // A COA from before: its bundle proves the batch under both keys, and readers see its history.
  const verifier = `http://localhost:${Number(new URL(page.url()).port) - 1}`;
  const bundle = (await (await request.get(`${verifier}/public/v1/coas/${coa.coaId}`)).json()) as {
    batch: { proofs: { keyId: string }[] };
  };
  expect(bundle.batch.proofs.map((p) => p.keyId).sort()).toEqual(["k1", newKey].sort());
  const reader = await (await browser.newContext()).newPage();
  await reader.goto(coa.link);
  await expect(
    reader.getByRole("heading", { level: 2, name: "Authentic and current" }),
  ).toBeVisible();
  await expect(
    reader.getByText("This lab recorded 1 sample and 1 COA for this batch."),
  ).toBeVisible();
  await expect(reader.getByText(/did not supply a valid batch proof/)).toHaveCount(0);
  expect(csp).toEqual([]);
});

test("the admin's calls for when the signer must stop are prepared for the admin's wallet, never sent", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["admin"], "/settings");
  const csp = watchCsp(page);
  const signer = page.getByRole("region", { name: "The service's signer" });
  const address = ((await signer.locator("dd code").first().textContent()) ?? "").trim();
  expect(address).toMatch(/^0x[0-9a-f]{40}$/);
  const section = page.getByRole("region", {
    name: "When the signer must stop, or the admin changes",
  });
  await section.getByRole("button", { name: "Invalidate the signer…" }).click();
  const form = page.getByRole("form", { name: "Invalidate the service's signer" });
  await expect(
    form.getByRole("heading", { name: "Invalidate the service's signer" }),
  ).toBeFocused();
  // An hour ago, in the browser's own time zone, as the field takes it.
  const hourAgo = await page.evaluate(() => {
    const d = new Date(Date.now() - 3_600_000);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });
  await form.getByLabel("Not the lab's from (your local time)").fill(hourAgo);
  await form.getByLabel(/I understand the records/).check();
  await expectAccessible(page);
  await form.getByRole("button", { name: "Prepare the calls" }).click();

  // invalidateSigner(issuerId, the service's signer, the time), for the admin's wallet to send.
  const call = section.getByRole("region", {
    name: "Invalidate the service's signer, on the records chain",
  });
  await expect(call).toBeVisible();
  const data = (await call.getByTestId("tx-data").textContent()) ?? "";
  expect(data.slice(0, 10)).toBe(toFunctionSelector("invalidateSigner(uint64,address,uint40)"));
  expect(data).toContain(address.slice(2));
  await expect(call.getByRole("status")).toContainText("Send it from the admin wallet");
  await expectAccessible(page);
  // Nothing was sent: the signer is still authorized.
  await page.reload();
  await expect(signer.getByText(/^Authorized from .*, no end date$/)).toBeVisible();
  expect(csp).toEqual([]);
});
