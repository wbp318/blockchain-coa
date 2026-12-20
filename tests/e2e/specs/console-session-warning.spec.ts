// The session warning (spec 9.1, "Session length"; WCAG 2.2.1): five minutes before the session
// ends an alert dialog says so and offers "Stay signed in", which extends it, after a fresh
// second-factor check when the last one is old. The browser's clock is moved to just before the
// end with Playwright's clock; the lab's own clock, which the server judges by, is left alone.
import { expect, type Page, test } from "@playwright/test";
import { advance, code, expectAccessible, signedInAs, watchCsp } from "./console-helpers.ts";

/** When the server says this session ends, in milliseconds. */
const sessionEnd = (page: Page) =>
  page.evaluate(async () => {
    const me = (await (await fetch("/api/v1/auth/me")).json()) as { sessionExpiresAt: string };
    return Date.parse(me.sessionExpiresAt);
  });

/** The browser's date held at `minutes` before the end; its timers still run, so the page's own
 * once-a-second check sees the warning's moment. (A faked, running clock made the dialog flicker.) */
async function nearEnd(page: Page, minutes: number) {
  const end = await sessionEnd(page);
  await page.clock.setFixedTime(end - minutes * 60_000);
  return end;
}

test("five minutes before the end the warning appears; staying signed in extends the session", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ["admin"]);
  const csp = watchCsp(page);
  // Where focus is when the warning opens, so it can be seen to come back.
  const nav = page.getByRole("navigation", { name: "Sections" }).getByRole("link").first();
  await nav.focus();
  const dialog = page.getByRole("alertdialog", { name: "Your session is ending" });
  await expect(dialog).toBeHidden();

  // The server counts from the lab's clock: two minutes on (inside the step-up window), so the
  // extended end is clearly past the warning's five minutes however fast the machine is.
  await advance(request, 120);
  const end = await nearEnd(page, 4);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/signed out in \d+ minutes?/);
  await expectAccessible(page);

  // The dialog takes focus, and Escape does not dismiss it: the choice is Stay or Sign out.
  await expect(dialog.getByRole("button", { name: "Stay signed in" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Stay signed in" }).click();
  await expect(dialog).toBeHidden();
  await expect(nav).toBeFocused();
  // The server moved the end on, and the page was not reloaded.
  expect(await sessionEnd(page)).toBeGreaterThan(end);
  expect(csp).toEqual([]);
});

test("an old second-factor check: staying signed in asks for a code first", async ({
  browser,
  request,
}) => {
  const { page, secret } = await signedInAs(browser, request, ["admin"]);
  await advance(request, 301);
  await nearEnd(page, 4);
  const warning = page.getByRole("alertdialog", { name: "Your session is ending" });
  await expect(warning).toBeVisible();
  const end = await sessionEnd(page);

  // The prompt reads whether there is a passkey when it opens; let that answer land first.
  const opened = page.waitForResponse(
    (r) => r.url().endsWith("/auth/me") && r.request().method() === "GET",
  );
  await warning.getByRole("button", { name: "Stay signed in" }).click();
  const confirm = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(confirm).toBeVisible();
  await opened;
  await confirm.getByLabel("Code").fill(await code(request, secret));
  await expect(confirm.getByLabel("Code")).toHaveValue(/^\d{6}$/);
  // Scanned after the code is typed: a scan before it left the field empty here every time (the
  // cause was not found).
  await expectAccessible(page);
  await expect(confirm.getByLabel("Code")).toHaveValue(/^\d{6}$/);
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(confirm).toBeHidden();
  await expect(warning).toBeHidden();
  expect(await sessionEnd(page)).toBeGreaterThan(end);
});

test("sign out now, from the warning, ends the session", async ({ browser, request }) => {
  const { page } = await signedInAs(browser, request, ["admin"]);
  await nearEnd(page, 4);
  const warning = page.getByRole("alertdialog", { name: "Your session is ending" });
  await warning.getByRole("button", { name: "Sign out now" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
});
