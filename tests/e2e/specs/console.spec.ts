// The lab console in a desktop browser against the whole local stack (plan P6.1): signing in with a
// password and a second factor, enrolling one first; the organization named; navigation by role;
// signing out; and no accessibility or Content Security Policy violation on the way.
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { base32Decode, totpAt } from "../../../apps/api/src/auth/totp.ts";

interface Login {
  organization: string;
  email: string;
  password: string;
}

const newUser = async (request: APIRequestContext, roles: string[]) =>
  (await (await request.post(`/__e2e/user?roles=${roles.join(",")}`)).json()) as Login;

/** The code an authenticator app shows, by the lab's clock moved on a step, so none is reused. */
async function code(request: APIRequestContext, secret: string) {
  const { now } = (await (await request.post("/__e2e/clock?advance=30")).json()) as {
    now: number;
  };
  return totpAt(base32Decode(secret), now / 1000);
}

function watchCsp(page: Page) {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  return violations;
}

async function expectAccessible(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

async function password(page: Page, u: Login, pass = u.password) {
  await page.getByLabel("Organization ID").fill(u.organization);
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password").fill(pass);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** A first sign-in: password, then enrol the authenticator app. Returns the app's secret. */
async function firstSignIn(page: Page, request: APIRequestContext, u: Login) {
  await password(page, u);
  await expect(page.getByRole("heading", { name: "Set up your second factor" })).toBeVisible();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  const secret = ((await page.getByTestId("totp-secret").textContent()) ?? "").replace(/\s/g, "");
  await page.getByLabel("Code from the app").fill(await code(request, secret));
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page.getByTestId("org-name")).toHaveText("Demo Lab");
  return secret;
}

const navLinks = (page: Page) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("link").allInnerTexts();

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
  expect(await navLinks(page)).toEqual(["Dashboard", "Intakes", "COAs"]);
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
