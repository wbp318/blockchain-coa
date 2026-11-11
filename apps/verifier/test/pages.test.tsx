// Routes, languages, and the result page for every verdict (plan P5.1, P5.3).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { type Lang, LangContext, pickLang, STRINGS } from "../src/i18n.ts";
import { Result } from "../src/Result.tsx";
import { idFromInput, parseRoute } from "../src/router.ts";
import { type Progress, verifyFile, verifyLink } from "../src/verify.ts";
import { envFor, hex, vectors } from "./vectors.ts";

const ID = "3N8KQ2T7VWXYZ0123456789ABC";
/** Text as a reader sees it: the HTML with its character references decoded, whichever the
 * renderer chose (&#x27; or &#39; for an apostrophe). */
const text = (html: string) =>
  html
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

describe("routes", () => {
  test("the QR landing in either case, with the id normalized", () => {
    expect(parseRoute(`/v/${ID}`)).toEqual({ name: "verify", id: ID });
    expect(parseRoute(`/V/${ID}`)).toEqual({ name: "verify", id: ID });
    expect(parseRoute(`/v/${ID.toLowerCase()}/`)).toEqual({ name: "verify", id: ID });
    expect(parseRoute("/v/not-an-id")).toEqual({ name: "missing" });
    expect(parseRoute("/")).toEqual({ name: "home" });
    expect(parseRoute("/About")).toEqual({ name: "about" });
    expect(parseRoute("/independent")).toEqual({ name: "independent" });
    expect(parseRoute("/elsewhere")).toEqual({ name: "missing" });
  });

  test("what a reader types: an id or a link, including the QR form", () => {
    expect(idFromInput(ID.toLowerCase())).toBe(ID);
    expect(idFromInput(`https://verify.examplelab.com/v/${ID}`)).toBe(ID);
    expect(idFromInput(`HTTPS://VERIFY.EXAMPLELAB.COM/V/${ID}`)).toBe(ID);
    expect(idFromInput("hello")).toBeUndefined();
  });

  test("language: ?lang= first, then the browser's preference", () => {
    expect(pickLang("?lang=es", ["en-US"])).toBe("es");
    expect(pickLang("", ["es-MX", "en"])).toBe("es");
    expect(pickLang("", ["en-US"])).toBe("en");
  });
});

async function finalProgress(
  name: string,
): Promise<{ progress: Progress; env: ReturnType<typeof envFor>["env"] }> {
  const v = vectors.find((x) => x.name === name) as (typeof vectors)[number];
  const { env } = envFor(v);
  let last: Progress = { stage: "resolving" };
  if (v.input.mode === "file")
    await verifyFile(hex(v.input.fileHex as string), env, (p) => (last = p));
  else await verifyLink(v.input.id as string, env, (p) => (last = p));
  return { progress: last, env };
}

function render(progress: Progress, env: ReturnType<typeof envFor>["env"], lang: Lang = "en") {
  return renderToStaticMarkup(
    <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
      <Result progress={progress} env={env} target="https://verify.examplelab.com/v/X" />
    </LangContext.Provider>,
  );
}

describe("the result page", () => {
  for (const v of vectors) {
    test(`${v.name}: the verdict in words, the limits, and the technical details`, async () => {
      const { progress, env } = await finalProgress(v.name);
      const html = render(progress, env);
      const verdict = (progress.full ?? progress.core)?.verdict as keyof typeof STRINGS.en.verdict;
      expect(text(html)).toContain(STRINGS.en.verdict[verdict][0]);
      expect(text(html)).toContain(STRINGS.en.limits.title);
      expect(text(html)).toContain(STRINGS.en.technical.title);
      const shown =
        ["VALID", "VALID_SUPERSEDED", "REVOKED", "PENDING"].includes(verdict) && progress.bundle;
      // The lab's details appear only beside a verdict that checked them.
      expect(text(html).includes(STRINGS.en.match.title)).toBe(Boolean(shown));
    });
  }

  test("a valid COA: who, the product to match, results, batch history", async () => {
    const { progress, env } = await finalProgress("VALID");
    const html = render(progress, env);
    expect(html).toContain("Hemp Gummies 25mg");
    expect(html).toContain("LOT-42");
    expect(text(html)).toContain(STRINGS.en.match.warning);
    expect(text(html)).toContain(STRINGS.en.history.title);
    expect(html).toMatch(/This lab recorded \d+ samples? and \d+ COAs? for this batch/);
    // Codes in words: summary values, panels, and the type of product.
    expect(html).toContain("<dt>Total delta-9 THC</dt>");
    expect(html).not.toContain("<dt>totalDelta9Thc</dt>");
    expect(html).toContain("Cannabinoids: <strong>");
    expect(html).toContain("<dd>Edible</dd>");
  });

  test("a record not yet final: valid with a note (spec 8.6), not a warning; other warnings stay", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const withOutcome = (id: string, outcome: "warn" | "pass") => ({
      ...progress,
      full: {
        ...full,
        extended: full.extended.map((c) => (c.id === id ? { ...c, outcome } : c)),
      },
    });
    const pending = render(withOutcome("chain.finality", "warn"), env);
    expect(text(pending)).toContain(STRINGS.en.who.finalPending);
    expect(pending).not.toContain('class="warnings"');
    const late = render(withOutcome("intake.timing", "warn"), env);
    expect(late).toContain('class="warnings"');
    expect(late).toContain("intake.timing");
  });

  test("an invalid COA never shows the lab's claims as fact", async () => {
    const { progress, env } = await finalProgress("INVALID");
    const html = render(progress, env);
    expect(html).not.toContain("Hemp Gummies 25mg");
    expect(html).toContain("o-fail");
  });

  test("in Spanish", async () => {
    const { progress, env } = await finalProgress("VALID");
    const html = render(progress, env, "es");
    expect(html).toContain("Auténtico y vigente");
    expect(html).toContain("Compárelo con su producto");
    expect(html).toContain("Lo que esto no demuestra");
    expect(html).toContain("<dt>THC delta-9 total</dt>");
    expect(html).toContain("<dd>Comestible</dd>");
  });

  test("text from the COA is rendered as text, never as markup", async () => {
    const { progress, env } = await finalProgress("VALID");
    const bundle = structuredClone(progress.bundle) as NonNullable<Progress["bundle"]>;
    bundle.record.sample.name = '<img src=x onerror="alert(1)">';
    const html = render({ ...progress, bundle }, env);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});
