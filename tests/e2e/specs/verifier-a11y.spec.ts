// The accessibility audit's checks on the public verifier (plan P10.5; spec 9.4: WCAG 2.2 AA),
// beyond the axe scan every page already gets: titles, headings, and language on every page in
// both languages; reflow at 320 CSS pixels and the text-spacing override; the whole check done
// with a keyboard alone, focus always visible and never lost; the verdict announced; a mistyped
// id's error tied to its field. docs/accessibility.md maps each to its success criterion.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

interface Scenarios {
  VALID: string;
  VALID_SUPERSEDED: string;
  REVOKED: string;
  INVALID: string;
  PENDING: string;
  unknownFile: string;
}

let s: Scenarios;
test.beforeAll(async ({ request }) => {
  s = (await (await request.get("/__e2e/scenarios")).json()) as Scenarios;
});

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
}

/** The verdict is shown and the extended checks have finished. */
async function settled(page: Page) {
  await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
  await expect(page.locator(".verdict .stage")).toHaveCount(0);
}

/** Nothing on the page is wider than the window. */
async function noSidewaysScroll(page: Page) {
  const [scroll, width] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll, "page width").toBeLessThanOrEqual(width);
}

for (const lang of ["en", "es"] as const) {
  test(`every page in ${lang}: its own title and first-level heading, the language marked, and axe clean`, async ({
    page,
  }) => {
    const pages: [path: string, title: RegExp][] =
      lang === "en"
        ? [
            ["/", /^Verify a COA$/],
            ["/bale", /^Check one bale · Verify a COA$/],
            ["/journey", /^Follow a bale · Verify a COA$/],
            ["/about", /^What a result means · Verify a COA$/],
            ["/independent", /^Check without this site · Verify a COA$/],
            ["/nowhere", /^Page not found · Verify a COA$/],
            [`/v/${s.VALID}`, /^Authentic and current · Verify a COA$/],
            [`/v/${s.INVALID}`, /^Does not match the lab's record · Verify a COA$/],
          ]
        : [
            ["/", /^Verificar un COA$/],
            ["/bale", /^Verificar una paca · Verificar un COA$/],
            ["/journey", /^Seguir una paca · Verificar un COA$/],
            ["/about", /^Qué significa un resultado · Verificar un COA$/],
            ["/independent", /^Verificar sin este sitio · Verificar un COA$/],
            ["/nowhere", /^Página no encontrada · Verificar un COA$/],
            [`/v/${s.VALID}`, /^Auténtico y vigente · Verificar un COA$/],
            [`/v/${s.REVOKED}`, /^Retirado por el laboratorio · Verificar un COA$/],
          ];
    for (const [path, title] of pages) {
      await page.goto(`${path}?lang=${lang}`);
      if (path.startsWith("/v/")) await settled(page);
      await expect(page, path).toHaveTitle(title);
      await expect(page.getByRole("heading", { level: 1 }), path).toHaveCount(1);
      await expect(page.locator("html"), path).toHaveAttribute("lang", lang);
      await expect(page.getByRole("navigation"), path).toHaveAccessibleName(
        lang === "en" ? "Main" : "Principal",
      );
      await axe(page);
    }
  });
}

test.describe("at 320 CSS pixels (a 1280-pixel window at 400%)", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("nothing scrolls sideways, whatever the verdict, with every section open", async ({
    page,
  }) => {
    for (const lang of ["en", "es"]) {
      for (const path of ["/", "/bale", "/journey", "/about", "/independent"]) {
        await page.goto(`${path}?lang=${lang}`);
        await noSidewaysScroll(page);
      }
      for (const name of ["VALID", "VALID_SUPERSEDED", "REVOKED", "INVALID", "PENDING"] as const) {
        await page.goto(`/v/${s[name]}?lang=${lang}`);
        await settled(page);
        await page.locator("details.technical summary").click();
        await noSidewaysScroll(page);
      }
    }
    // The PDF drawn at the window's width.
    await page.goto(`/v/${s.VALID}`);
    await settled(page);
    await page.getByRole("button", { name: "View the PDF" }).click();
    await expect(page.locator(".pdf canvas")).toHaveCount(1);
    await noSidewaysScroll(page);
  });
});

test("with WCAG's text spacing (1.4.12), nothing is cut off or pushed sideways", async ({
  page,
}) => {
  for (const lang of ["en", "es"]) {
    await page.goto(`/v/${s.VALID}?lang=${lang}`);
    await settled(page);
    await page.locator("details.technical summary").click();
    // As a reader's own style sheet or extension would apply it: a constructed sheet, which
    // the page's Content Security Policy rightly does not count as inline style.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }",
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    await noSidewaysScroll(page);
    // No text box clips what it holds.
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("main *")]
        .filter((el) => {
          const style = getComputedStyle(el);
          if (el.closest(".visually-hidden")) return false;
          const hides = style.overflowX === "hidden" || style.overflowY === "hidden";
          return (
            hides && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          );
        })
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(clipped).toEqual([]);
  }
});

/** The focused element, as a reader would hear it, and whether its focus ring shows. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el === null || el === document.body) return { name: "<body>", ring: false };
    const style = getComputedStyle(el);
    const ring = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 2;
    const name =
      el.getAttribute("aria-label") ??
      (el instanceof HTMLInputElement && el.labels?.[0]
        ? el.labels[0].textContent
        : el.textContent) ??
      "";
    return { name: `${el.tagName.toLowerCase()}: ${name.trim().replace(/\s+/g, " ")}`, ring };
  });

/** Tabs through the page from the top, every stop's focus ring checked, until `last`. */
async function tabTo(page: Page, last: RegExp, max = 40) {
  const stops: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    let f = await focused(page);
    // A fresh page in a headless browser can take its first Tab to give the document focus, which
    // leaves it on <body>; the stop is then the next Tab. Only the very first press is excused.
    if (i === 0 && stops.length === 0 && f.name === "<body>") {
      await page.keyboard.press("Tab");
      f = await focused(page);
    }
    expect(f.ring, `focus ring on ${f.name}`).toBe(true);
    stops.push(f.name);
    if (last.test(f.name)) return stops;
  }
  throw new Error(`never reached ${last}: ${stops.join(" | ")}`);
}

test("the whole check with a keyboard alone: focus visible at every stop and never lost", async ({
  page,
}) => {
  await page.goto("/");
  // The page has mounted before the first Tab: a Tab pressed during hydration can be lost.
  await expect(page.getByRole("button", { name: "Check", exact: true })).toBeVisible();
  // The skip link first, then the header, then the page's controls, in reading order.
  const stops = await tabTo(page, /^button: Check$/);
  expect(stops[0]).toBe("a: Skip to content");
  expect(stops).toEqual(
    expect.arrayContaining([
      "a: Verify",
      "a: What this proves",
      "a: Check without this site",
      "button: Español",
      expect.stringMatching(/^input: Drop a COA PDF here/),
      "input: Or enter the COA's ID or verification link",
    ]),
  );
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type(s.VALID);
  await page.keyboard.press("Enter");

  // A new page: focus on its heading (once the page has rendered), and the verdict announced.
  await expect(page).toHaveURL(new RegExp(`/v/${s.VALID}$`));
  await expect.poll(async () => (await focused(page)).name).toBe("h1: Result of the check");
  await expect(page.getByRole("status").first()).toHaveText(/^Authentic and current\. /);
  await settled(page);

  // Every control on the result page is reachable, the details summary included.
  const onResult = await tabTo(page, /^summary: Technical details$/);
  expect(onResult).toEqual(expect.arrayContaining(["button: View the PDF", "a: Download the PDF"]));
  await page.keyboard.press("Enter");
  await expect(page.locator("details.technical")).toHaveAttribute("open", "");
  await tabTo(page, /^a: Download the proof bundle$/);

  // Opening the PDF removes its button: focus goes to the link beside it, not to the top.
  await page.getByRole("button", { name: "View the PDF" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".pdf canvas")).toHaveCount(1);
  await expect.poll(async () => (await focused(page)).name).toBe("a: Download the PDF");

  // The skip link takes focus past the header.
  await page.goto(`/v/${s.VALID}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
});

test("a mistyped id: the error is announced and tied to its field (3.3.1)", async ({ page }) => {
  await page.goto("/");
  const field = page.getByLabel("Or enter the COA's ID or verification link");
  await field.fill("not an id");
  await field.press("Enter");
  const error = page.getByRole("alert");
  await expect(error).toHaveText("That is not a COA ID or a verification link.");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription("That is not a COA ID or a verification link.");
});

test("a file checked on the page: the verdict is announced, and focus stays where it was", async ({
  page,
}) => {
  await page.goto("/");
  const input = page.locator('input[type="file"]');
  await input.focus();
  await input.setInputFiles({
    name: "coa.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(s.unknownFile, "base64"),
  });
  await expect(page.getByRole("status").first()).toHaveText(/^Not on record\. /);
  await expect.poll(async () => (await focused(page)).name).toMatch(/^input: Drop a COA PDF here/);
});
