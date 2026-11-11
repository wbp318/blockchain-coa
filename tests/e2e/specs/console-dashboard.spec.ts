// The dashboard (plan P6.5): records on their way to the blockchain, the signer's gas as the worker
// last saw it, open alerts that an administrator acknowledges, recent activity in words, and the
// work waiting on an approver, linked to the list it counts.
import { expect, test } from "@playwright/test";
import { expectAccessible, signedInAs, watchCsp } from "./console-helpers.ts";

test("an administrator sees the chain, the gas, alerts to acknowledge, and recent activity", async ({
  browser,
  request,
}) => {
  const message = `Gas is running low (test ${Date.now()})`;
  await request.post(`/__e2e/alert?severity=critical&message=${encodeURIComponent(message)}`);
  const { page } = await signedInAs(browser, request, ["admin"], "/");
  const csp = watchCsp(page);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("Being recorded")).toBeVisible();
  await expect(page.getByText("Final", { exact: true })).toBeVisible();
  // The worker checked the signer's balance while the lab was set up.
  const gas = page.getByRole("region", { name: "Gas for recording" });
  await expect(gas.getByText("Local test chain")).toBeVisible();
  await expect(gas.getByText(/\d+\.\d{4} ETH/)).toBeVisible();
  // The recent activity names people and says what they did.
  const recent = page.getByRole("region", { name: "Recent activity" });
  await expect(recent.getByText(/You signed in|You confirmed a code/).first()).toBeVisible();
  await expectAccessible(page);

  const alerts = page.getByRole("region", { name: "Alerts" });
  await expect(alerts.getByText(message)).toBeVisible();
  await alerts.getByRole("button", { name: `Acknowledge: ${message}` }).click();
  await expect(alerts.getByText(message)).toHaveCount(0);
  await expect(recent.getByText("You acknowledged an alert")).toBeVisible();
  expect(csp).toEqual([]);
});

test("an approver sees the COAs waiting for approval, and the tile opens that list", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["approver"], "/");
  const tile = page.getByRole("link", { name: /COAs waiting for approval/ });
  await expect(tile).toBeVisible();
  // Only an administrator acknowledges alerts.
  await expect(page.getByRole("button", { name: /^Acknowledge/ })).toHaveCount(0);
  await tile.click();
  await expect(page).toHaveURL(/\/coas\?state=submitted$/);
  await expect(page.getByLabel("State")).toHaveValue("submitted");
});
