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
  const { page: admin, secret: adminSecret } = await signedInAs(
    browser,
    request,
    ["admin"],
    "/settings/users",
  );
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
  const notice = admin.getByRole("status").filter({ hasText: "can now sign in" });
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
  await expect.poll(() => navLinks(sam)).toEqual(["Dashboard", "Intakes", "COAs", "Evidence"]);

  // A lost authenticator: the admin resets it, Sam's session ends, and Sam sets up a new one.
  await expect(row).toContainText("Set up");
  await advance(request, 301);
  await row.getByRole("button", { name: `Reset second factor of ${email}` }).click();
  const dialog = admin.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, adminSecret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(
    admin.getByRole("status").filter({ hasText: "second factor is cleared" }),
  ).toContainText(email);
  await expect(row).toContainText("Not yet");
  await expectAccessible(admin);
  await sam.reload();
  await firstSignIn(sam, request, { organization: "demo-lab", email, password });
  await expect.poll(() => navLinks(sam)).toEqual(["Dashboard", "Intakes", "COAs", "Evidence"]);
  await admin.reload();
  await expect(row).toContainText("Set up");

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
  // Asked twice: revoking cannot be undone (WCAG 3.3.4).
  await page.getByRole("button", { name: "Revoke the key for LIMS export" }).click();
  await expect(page.getByText("Anything using this key stops working")).toBeVisible();
  await page.getByRole("button", { name: "Revoke the key for LIMS export" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("row", { name: /LIMS export/ })).toContainText("Revoked");
  expect((await intake({ authorization: `Bearer ${key}` })).status()).toBe(401);
});

test("organization: the profile changes what forms ask for; the accent colour reaches the verifier", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(
    browser,
    request,
    ["admin", "receiver"],
    "/settings/organization",
  );
  const verifierConfig = async () => {
    const consoleUrl = new URL(test.info().project.use.baseURL as string);
    const verifier = `http://localhost:${Number(consoleUrl.port) - 1}/verifier.json`;
    return (await (await request.get(verifier)).json()) as { branding?: { accentColor?: string } };
  };
  const save = async () => {
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved.");
  };
  await expectAccessible(page);
  try {
    await page.getByLabel("Jurisdiction profile").selectOption({ label: "Texas consumable hemp" });
    await page.getByLabel("Accent colour").fill("#0b6b2e");
    await save();
    expect((await verifierConfig()).branding).toEqual({ accentColor: "#0b6b2e" });

    // The intake form now follows the Texas profile: a lot number is required, in the state.
    await page.goto("/intakes/new");
    const scheme = page.getByLabel("Scheme");
    await expect(scheme.locator("option")).toHaveText(["Lot number"]);
    await expect(page.getByText("The Texas consumable hemp profile requires it.")).toBeVisible();
    await expect(page.getByLabel("Jurisdiction")).toHaveCount(0);
  } finally {
    // The lab is shared with the other tests: put it back.
    await page.goto("/settings/organization");
    await page.getByLabel("Jurisdiction profile").selectOption({ label: "Generic" });
    await page.getByRole("button", { name: "No accent colour" }).click();
    await save();
  }
  expect((await verifierConfig()).branding).toEqual({});
});
