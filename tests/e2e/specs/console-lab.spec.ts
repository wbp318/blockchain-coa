// The lab on the blockchain (plans P6.6, P6.7): the service's signer, authorized; and a change to
// the lab's public details, prepared in the console, sent from the issuer admin's own wallet, and
// confirmed when the worker sees it on the blockchain, after which readers get the new details.
import { expect, test } from "@playwright/test";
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
