// The accessibility audit's checks on the lab console (plan P10.5), beyond the axe scan every
// page already gets in light mode: axe in dark mode; reflow at 320 CSS pixels; focus on a new
// page's heading, and kept when the control that had it is replaced; the editor's errors tied to
// their fields; and a session that ends mid-work signed into again without losing the page.
// docs/accessibility.md maps each to its success criterion.
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { code, expectAccessible, settle, signedInAs } from "./console-helpers.ts";

const ALL = ["receiver", "publisher", "approver", "admin", "auditor"];

/** An approved, recorded COA made for this test. */
const issued = async (request: APIRequestContext) =>
  (await (await request.post("/__e2e/coa")).json()) as { coaId: string; link: string };

async function ready(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Loading…")).toHaveCount(0);
}

/** The focused element, as a screen reader would name it. */
const active = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el === null || el === document.body) return "<body>";
    const name =
      el.getAttribute("aria-label") ??
      ((el as HTMLInputElement).labels?.[0]?.textContent || el.textContent) ??
      "";
    return `${el.tagName.toLowerCase()}: ${name.trim().replace(/\s+/g, " ")}`;
  });

test("every page: axe clean in dark mode, and nothing scrolls sideways at 320 pixels", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const coa = await issued(request);
  const { page } = await signedInAs(browser, request, ALL);
  const paths = [
    "/",
    "/intakes",
    "/intakes/new",
    "/coas",
    "/coas/new",
    `/coas/${coa.coaId}`,
    "/evidence",
    "/audit",
    "/settings/lab",
    "/settings/users",
    "/settings/api-keys",
    "/settings/organization",
    "/account",
  ];
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of paths) {
    await page.goto(path);
    await ready(page);
    await expectAccessible(page);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 320, height: 800 });
  for (const path of paths) {
    await page.goto(path);
    await ready(page);
    // The elements that reach past the window, outside anything that scrolls on its own.
    const past = await page.evaluate(() => {
      const width = window.innerWidth;
      const scrolls = (el: Element) => {
        const o = getComputedStyle(el).overflowX;
        return o === "auto" || o === "scroll" || o === "hidden";
      };
      return [...document.querySelectorAll("body *")]
        .filter((el) => {
          if (el.getBoundingClientRect().right <= width + 1) return false;
          // Inside something that scrolls on its own is fine, unless positioned out of it: an
          // absolutely positioned element is held only from its nearest positioned ancestor up.
          let escaping = getComputedStyle(el).position === "absolute";
          for (let p = el.parentElement; p; p = p.parentElement) {
            if (escaping && getComputedStyle(p).position !== "static") escaping = false;
            if (!escaping && scrolls(p)) return false;
          }
          // The outermost culprit: one that scrolls itself, or holds nothing that reaches past.
          return (
            scrolls(el) ||
            ![...el.children].some((c) => c.getBoundingClientRect().right > width + 1)
          );
        })
        .map(
          (el) => `${el.tagName.toLowerCase()}.${el.className}: ${el.textContent?.slice(0, 40)}`,
        );
    });
    expect(past, path).toEqual([]);
    // The page fits the window. Polled, because a page can be mid-render when it is first measured
    // (a table arriving, a toast leaving); a width that stays too wide still fails.
    try {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
          message: `${path} is wider than the window`,
        })
        .toBeLessThanOrEqual(0);
    } catch (error) {
      // Say what reaches past the window, clipped or not, so a failure in CI names its cause.
      const reaching = await page.evaluate(() => {
        const width = window.innerWidth;
        const sizes = ["html", "body", ".shell", ".top", ".side", ".content"].map((s) => {
          const el = document.querySelector(s);
          return `${s}=${el ? `${Math.round(el.getBoundingClientRect().width)}/${el.scrollWidth}` : "none"}`;
        });
        const found = [...document.querySelectorAll("body *")]
          .map((el) => ({ el, right: Math.round(el.getBoundingClientRect().right) }))
          .filter(({ right }) => right > width + 1)
          .slice(0, 8)
          .map(
            ({ el, right }) =>
              `${el.tagName.toLowerCase()}.${el.className} right=${right} position=${getComputedStyle(el).position}: ${el.textContent?.slice(0, 40)}`,
          );
        const spilling = [...document.querySelectorAll("body *")]
          .filter(
            (el) =>
              el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "visible",
          )
          .slice(0, 8)
          .map(
            (el) =>
              `${el.tagName.toLowerCase()}.${el.className} ${el.clientWidth}/${el.scrollWidth}: ${el.textContent?.slice(0, 60)}`,
          );
        return [sizes.join(" "), ...found, "spilling:", ...spilling];
      });
      throw new Error(
        `${(error as Error).message}\nReaching past the window: ${JSON.stringify(reaching, null, 1)}`,
      );
    }
  }
});

test("a new page puts focus on its heading; a settings tab keeps it", async ({
  browser,
  request,
}) => {
  const { page } = await signedInAs(browser, request, ALL);
  await ready(page);
  const nav = page.getByRole("navigation", { name: "Sections" });
  await nav.getByRole("link", { name: "COAs", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/coas$/);
  expect(await active(page)).toBe("h1: COAs");

  await nav.getByRole("link", { name: "Settings", exact: true }).focus();
  await page.keyboard.press("Enter");
  await ready(page);
  expect(await active(page)).toMatch(/^h1: Settings/);
  const tab = page.getByRole("navigation", { name: "Settings" }).getByRole("link", {
    name: "Users",
  });
  await tab.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings\/users$/);
  expect(await active(page)).toBe("a: Users");
});

test("focus is kept when the control that had it is replaced (2.4.3)", async ({
  browser,
  request,
}) => {
  const coa = await issued(request);
  const { page } = await signedInAs(browser, request, ALL, `/coas/${coa.coaId}`);
  await ready(page);
  for (const [opener, first] of [
    ["Correct this COA…", "select: What kind of correction"],
    ["Withdraw this COA…", /^select: /],
  ] as const) {
    await page.getByRole("button", { name: opener }).focus();
    await page.keyboard.press("Enter");
    // The form that replaced the button has the focus, at its first field.
    await expect.poll(() => active(page)).toMatch(first);
    // Its Cancel brings the button back, with the focus.
    await page.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => active(page)).toBe(`button: ${opener}`);
  }
});

test("the editor's errors are tied to their fields, and a session that ends keeps the page", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const tag = Date.now().toString(36).toUpperCase();
  const { page: p, user, secret } = await signedInAs(browser, request, ALL, "/intakes/new");
  await p.getByLabel("Lab sample ID").fill(`S-${tag}`);
  await p.getByLabel("Product name").fill("Hemp Gummies 10mg");
  await p.getByLabel("Type of product").selectOption("edible");
  await p.getByLabel("Scheme").selectOption("lot");
  await p.getByLabel("Jurisdiction").fill("US-TX");
  await p.getByLabel("Tracking ID").fill(`HEMP-5|LOT-${tag}`);
  await p.getByRole("button", { name: "Record intake" }).click();
  await expect(p.getByRole("heading", { name: `Intake S-${tag}` })).toBeVisible();
  await settle(request);
  await p.getByRole("link", { name: "Publish a COA for this sample" }).click();
  await p.getByLabel("PDF file").setInputFiles({
    name: `COA-${tag}.pdf`,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.4\n% COA ${tag}\n%%EOF\n`),
  });
  await expect(p.getByText("fingerprint")).toBeVisible();
  await p.getByRole("button", { name: "Create the draft" }).click();

  // An error says it is one, in words, and describes its field (3.3.1, 1.4.1).
  const errors = p.getByRole("list", { name: "Errors" });
  await expect(errors).toContainText("report.number");
  const number = p.getByLabel("Report number");
  await expect(number).toHaveAttribute("aria-invalid", "true");
  await expect(number).toHaveAccessibleDescription(/^Error: /);
  await expect(p.getByRole("status").filter({ hasText: /errors? to fix/ })).toBeVisible();
  // The checks list takes the reader to the field.
  await errors.getByRole("link", { name: "report.number" }).click();
  await expect(number).toBeFocused();

  // The session ends with work unsaved: signing in again over the page keeps it (2.2.1).
  await number.fill(`R-${tag}`);
  await p.context().clearCookies();
  await p.getByRole("button", { name: "Save draft" }).click();
  const dialog = p.getByRole("dialog", { name: "Your session has ended" });
  await expect(dialog).toBeVisible();
  await expectAccessible(p);
  await dialog.getByLabel("Organization ID").fill(user.organization);
  await dialog.getByLabel("Email").fill(user.email);
  await dialog.getByLabel("Password").fill(user.password);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Code").fill(await code(request, secret));
  await dialog.getByRole("button", { name: "Sign in" }).click();
  await expect(dialog).toBeHidden();
  await expect(number).toHaveValue(`R-${tag}`);
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(errors).not.toContainText("report.number");
  await expect(number).not.toHaveAttribute("aria-invalid", "true");
});
