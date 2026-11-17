// The lab console in a desktop browser against the whole local stack (plan P6.1): signing in with a
// password and a second factor, enrolling one first; the organization named; navigation by role;
// signing out; and no accessibility or Content Security Policy violation on the way.
import { expect, test } from "@playwright/test";
import {
  code,
  expectAccessible,
  firstSignIn,
  navLinks,
  newUser,
  password,
  watchCsp,
} from "./console-helpers.ts";

test("a new user enrols a second factor, signs in, and sees the sections of their role", async ({
  page,
  request,
}) => {
  const csp = watchCsp(page);
  const u = await newUser(request, ["receiver"]);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expectAccessible(page);
  await firstSignIn(page, request, u);
  const header = page.getByRole("banner");
  await expect(header.getByText(u.email)).toBeVisible();
  await expect(header.getByText("Sample receiver")).toBeVisible();
  expect(await navLinks(page)).toEqual(["Dashboard", "Intakes"]);
  await expectAccessible(page);
  expect(csp).toEqual([]);
});

test("signing in again asks only for the code; signing out ends the session", async ({
  page,
  request,
}) => {
  const u = await newUser(request, ["publisher", "approver"]);
  await page.goto("/");
  const secret = await firstSignIn(page, request, u);
  expect(await navLinks(page)).toEqual(["Dashboard", "Intakes", "COAs", "Evidence"]);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  // Reloading does not bring the session back.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  // The organization is remembered on this computer.
  await expect(page.getByLabel("Organization ID")).toHaveValue(u.organization);

  await password(page, u);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await page.getByLabel("Code").fill(await code(request, secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("org-name")).toHaveText("Demo Lab");
});

test("a wrong password, or a wrong code, is refused in plain words", async ({ page, request }) => {
  const u = await newUser(request, ["auditor"]);
  await page.goto("/");
  await password(page, u, "not the password");
  await expect(page.getByRole("alert")).toContainText("Wrong organization, email, or password.");
  await page.getByLabel("Password").fill(u.password);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Set up your second factor" })).toBeVisible();
  await page.getByLabel("Code from the app").fill("000000");
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("That code is wrong or was already used");
});

test("an administrator sees the audit log and settings; a link opened signed out lands after sign-in", async ({
  page,
  request,
}) => {
  const u = await newUser(request, ["admin"]);
  await page.goto("/settings/users");
  await firstSignIn(page, request, u);
  expect(await navLinks(page)).toEqual(["Dashboard", "Audit log", "Settings"]);
  await expect(page).toHaveURL(/\/settings\/users$/);
  await expect(page.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});
