// Passkeys on the account page (spec 9.1): add one, see it listed, then remove it, confirming the
// removal's fresh check with that passkey. Chromium's virtual authenticator answers the prompts.
import { expect, test } from "@playwright/test";
import { advance, expectAccessible, signedInAs, watchCsp } from "./console-helpers.ts";

test("add a passkey, then remove it after confirming with it", async ({ browser, request }) => {
  const { page } = await signedInAs(browser, request, ["admin"], "/account");
  const csp = watchCsp(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const section = page.getByRole("region", { name: "Your passkeys" });
  await expect(section.getByText("You have no passkeys.")).toBeVisible();
  await expectAccessible(page);

  await section.getByLabel("Name for the new passkey").fill("Test key");
  await section.getByRole("button", { name: "Add a passkey" }).click();
  await expect(section.getByRole("status")).toContainText('Added the passkey "Test key".');
  const row = section.getByRole("row", { name: /Test key/ });
  await expect(row).toContainText("Never");
  await expectAccessible(page);

  // The list is the server's: it is still there after a reload.
  await page.reload();
  await expect(row).toBeVisible();

  // Removing needs a fresh check; the passkey itself gives it.
  await advance(request, 301);
  await row.getByRole("button", { name: "Remove Test key" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(dialog).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Use a passkey" }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByRole("status")).toContainText('Removed the passkey "Test key".');
  await expect(section.getByText("You have no passkeys.")).toBeVisible();
  await expectAccessible(page);
  expect(csp).toEqual([]);
});
