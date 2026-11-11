// Settings (plan P6.6): an administrator adds a user who signs in with the first password they
// were given, changes their roles, and disables them; and creates an API key, shown once, that
// a LIMS uses until it is revoked.
import { expect, test } from "@playwright/test";
import {
  advance,
  code,
  expectAccessible,
  firstSignIn,
  navLinks,
  signedInAs,
  watchCsp,
} from "./console-helpers.ts";

test("add a user, who signs in; change their roles; disable them", async ({ browser, request }) => {
  const { page: admin } = await signedInAs(browser, request, ["admin"], "/settings/users");
  const csp = watchCsp(admin);
  await expect(admin.getByRole("heading", { name: "Users" })).toBeVisible();
  await expectAccessible(admin);

  const email = `staff-${Date.now()}@demolab.example`;
  await admin.getByRole("button", { name: "Add a user" }).click();
  await admin.getByLabel("Name").fill("Sam Receiver");
  await admin.getByLabel("Email").fill(email);
  await admin.getByRole("checkbox", { name: "Sample receiver" }).check();
  const password = await admin.getByLabel("First password").inputValue();
  expect(password).toHaveLength(16);
  await admin.getByRole("button", { name: "Add the user" }).click();
  const notice = admin.getByRole("status");
  await expect(notice).toContainText(email);
  await expect(notice.locator("code.secret")).toHaveText(password);
  await expectAccessible(admin);
  await notice.getByRole("button", { name: "Done" }).click();

  // The new user signs in with it, enrolling an authenticator app.
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL as string });
  const sam = await ctx.newPage();
  await sam.goto("/");
  await firstSignIn(sam, request, { organization: "demo-lab", email, password });
  expect(await navLinks(sam)).toEqual(["Dashboard", "Intakes"]);

  // Their roles change; a reload shows the new sections.
  const row = admin.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: `Change the roles of ${email}` }).click();
  const roles = admin.getByRole("form", { name: `Roles of ${email}` });
  await roles.getByRole("checkbox", { name: "Publisher" }).check();
  await roles.getByRole("button", { name: "Save roles" }).click();
  await expect(row).toContainText("Sample receiver, Publisher");
  await sam.reload();
  await expect.poll(() => navLinks(sam)).toEqual(["Dashboard", "Intakes", "COAs"]);

  // Disabled: their session ends.
  await row.getByRole("button", { name: `Disable ${email}` }).click();
  await expect(row).toContainText("Disabled");
  await sam.reload();
  await expect(sam.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(csp).toEqual([]);
});

test("an administrator cannot disable themselves or drop their own admin role", async ({
  browser,
  request,
}) => {
  const { page, user } = await signedInAs(browser, request, ["admin"], "/settings/users");
  const row = page.getByRole("row", { name: new RegExp(user.email) });
  await expect(row.getByRole("button", { name: `Disable ${user.email}` })).toHaveCount(0);
  await row.getByRole("button", { name: `Change the roles of ${user.email}` }).click();
  await expect(
    page.getByRole("form", { name: `Roles of ${user.email}` }).getByRole("checkbox", {
      name: "Administrator",
    }),
  ).toBeDisabled();
});

test("an API key, shown once, works for a LIMS until it is revoked", async ({
  browser,
  request,
}) => {
  const { page, secret } = await signedInAs(browser, request, ["admin"], "/settings/api-keys");
  await page.getByRole("button", { name: "Create an API key" }).click();
  await page.getByLabel("What it is for").fill("LIMS export");
  await page.getByRole("checkbox", { name: "Record intakes" }).check();
  await page.getByRole("button", { name: "Create the key" }).click();
  const key = (await page.getByRole("status").locator("code.secret").textContent()) as string;
  expect(key).toMatch(/^vcoa_/);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("row", { name: /LIMS export/ })).toContainText("Active");

  const intake = (headers: Record<string, string>) =>
    request.post("/api/v1/intakes", {
      headers: { ...headers, "content-type": "application/json" },
      data: {
        purpose: "compliance",
        sample: { labSampleId: `S-KEY-${Date.now()}`, matrix: "edible" },
      },
    });
  expect((await intake({ authorization: `Bearer ${key}` })).status()).toBe(201);

  // Revoking asks for a fresh code once the last one is five minutes old.
  await advance(request, 301);
  await page.getByRole("button", { name: "Revoke the key for LIMS export" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("row", { name: /LIMS export/ })).toContainText("Revoked");
  expect((await intake({ authorization: `Bearer ${key}` })).status()).toBe(401);
});
