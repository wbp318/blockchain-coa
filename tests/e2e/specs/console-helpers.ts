// Shared by the console's browser tests: new users, authenticator codes by the lab's clock,
// signing in, and the accessibility and Content Security Policy checks every page gets.
import AxeBuilder from "@axe-core/playwright";
import {
  type APIRequestContext,
  type Browser,
  devices,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { base32Decode, totpAt } from "../../../apps/api/src/auth/totp.ts";

export interface Login {
  organization: string;
  email: string;
  password: string;
}

export const newUser = async (request: APIRequestContext, roles: string[]) =>
  (await (await request.post(`/__e2e/user?roles=${roles.join(",")}`)).json()) as Login;

/** Moves the lab's clock on; second-factor codes and step-up windows follow it. */
export const advance = async (request: APIRequestContext, seconds: number) =>
  (
    (await (await request.post(`/__e2e/clock?advance=${seconds}`)).json()) as {
      now: number;
    }
  ).now;

/** The worker records what is queued. */
export const settle = (request: APIRequestContext) => request.post("/__e2e/settle");

/** The code an authenticator app shows, by the lab's clock moved on a step, so none is reused. */
export async function code(request: APIRequestContext, secret: string) {
  return totpAt(base32Decode(secret), (await advance(request, 30)) / 1000);
}

export function watchCsp(page: Page) {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  return violations;
}

export async function expectAccessible(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

export async function password(page: Page, u: Login, pass = u.password) {
  await page.getByLabel("Organization ID").fill(u.organization);
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password").fill(pass);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** A first sign-in: password, then enrol the authenticator app. Returns the app's secret. */
export async function firstSignIn(page: Page, request: APIRequestContext, u: Login) {
  await password(page, u);
  await expect(page.getByRole("heading", { name: "Set up your second factor" })).toBeVisible();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  const secret = ((await page.getByTestId("totp-secret").textContent()) ?? "").replace(/\s/g, "");
  await page.getByLabel("Code from the app").fill(await code(request, secret));
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page.getByTestId("org-name")).toHaveText("Demo Lab");
  return secret;
}

/** A new user with these roles, signed in on a page of their own. */
export async function signedInAs(
  browser: Browser,
  request: APIRequestContext,
  roles: string[],
  path = "/",
) {
  const u = await newUser(request, roles);
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    baseURL: test.info().project.use.baseURL as string,
  });
  const page = await context.newPage();
  await page.goto(path);
  const secret = await firstSignIn(page, request, u);
  return { page, user: u, secret };
}

export const navLinks = (page: Page) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("link").allInnerTexts();
