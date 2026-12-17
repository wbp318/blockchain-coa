// Routes, languages, and the result page for every verdict (plan P5.1, P5.3).
import type { HistoryEntry } from "@vcoa/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { type Lang, LangContext, pickLang, STRINGS } from "../src/i18n.ts";
import { Bale, Journey, Missing, Verify } from "../src/pages.tsx";
import { Result, Status } from "../src/Result.tsx";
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
    expect(parseRoute("/bale")).toEqual({ name: "bale" });
    expect(parseRoute("/Bale/")).toEqual({ name: "bale" });
    expect(parseRoute("/journey")).toEqual({ name: "journey" });
    expect(parseRoute("/Journey/")).toEqual({ name: "journey" });
    // A bale tag's QR: the COA's id and the bale's fingerprint.
    const leaf = "ab".repeat(32);
    expect(parseRoute(`/bale/${ID}/${leaf.toUpperCase()}`)).toEqual({
      name: "bale",
      link: { coaId: ID, leaf },
    });
    expect(parseRoute(`/bale/${ID}/short`)).toEqual({ name: "missing" });
    expect(parseRoute(`/bale/not-an-id/${leaf}`)).toEqual({ name: "missing" });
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

  // T4: the product, its lot, and the warning to match them, beside the verdict.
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

  test("batch history: each record's purpose and fate, void ones dated, a lost key's warning", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const at = (d: string) => Date.parse(d) / 1000;
    const history: HistoryEntry[] = [
      {
        recordHash: "01".repeat(32),
        kind: 1,
        purpose: 1,
        recordedAt: at("2026-11-01T10:00:00Z"),
        status: "active",
      },
      {
        recordHash: "02".repeat(32),
        kind: 1,
        purpose: 3,
        recordedAt: at("2026-11-02T10:00:00Z"),
        status: "revoked",
      },
      {
        recordHash: "03".repeat(32),
        kind: 2,
        purpose: 1,
        recordedAt: at("2026-11-03T10:00:00Z"),
        status: "superseded",
      },
      {
        recordHash: full.recordHash as string,
        kind: 2,
        purpose: 1,
        recordedAt: at("2026-11-04T10:00:00Z"),
        status: "active",
      },
      {
        recordHash: "04".repeat(32),
        kind: 2,
        purpose: 2,
        recordedAt: at("2026-11-05T10:00:00Z"),
        status: "void",
        voidFrom: at("2026-11-05T09:00:00Z"),
      },
    ];
    const withProof = (outcome: "warn" | "skip" | "fail", h?: HistoryEntry[]) => {
      const { history: _h, ...rest } = full;
      return {
        ...progress,
        full: {
          ...rest,
          ...(h ? { history: h } : {}),
          extended: full.extended.map((c) => (c.id === "batch.proof" ? { ...c, outcome } : c)),
        },
      };
    };
    // As a reader reads it: tags and React's text separators gone.
    const read = (html: string) =>
      text(html)
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "");

    const en = read(render(withProof("warn", history), env));
    expect(en).toContain(
      "This lab recorded 2 samples and 3 COAs for this batch. Of these: 1 replaced, 1 withdrawn, 1 void.",
    );
    expect(en).toContain("Sample received · compliance");
    expect(en).toContain("Sample received · retest · withdrawn");
    expect(en).toContain("COA issued · compliance · replaced");
    expect(en).toContain("COA issued · compliance · this COA");
    expect(en).toMatch(
      /COA issued · R&D · void Void: the lab declared the key that recorded it invalid from 2026-11-05\./,
    );
    expect(en).toContain(STRINGS.en.history.lostKey);
    const es = read(render(withProof("warn", history), env, "es"));
    expect(es).toContain("De estos registros: 1 reemplazado, 1 retirado, 1 anulado.");
    expect(es).toContain("Muestra recibida · reanálisis · retirada");
    expect(es).toContain(STRINGS.es.history.lostKey);

    // A missing or invalid proof: a warning in place of the timeline, never silence (6.7).
    const failed = read(render(withProof("fail"), env));
    expect(failed).toContain(STRINGS.en.history.proofFailed);
    expect(failed).not.toContain("This lab recorded");

    // No tracking ID: the page says the history is unavailable, and why.
    const none = read(render(withProof("skip"), env));
    expect(none).toContain(STRINGS.en.history.noTracking);
    expect(none).not.toContain("This lab recorded");
  });

  test("state mode: a batch tested at two labs, each lab's counts, never its results (14.1)", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const own = progress.bundle?.record.issuer.issuerId as number;
    const at = (d: string) => Date.parse(d) / 1000;
    const history: HistoryEntry[] = [
      {
        recordHash: "01".repeat(32),
        kind: 1,
        purpose: 1,
        recordedAt: at("2026-11-01T10:00:00Z"),
        status: "active",
        issuerId: 7,
      },
      {
        recordHash: "02".repeat(32),
        kind: 2,
        purpose: 1,
        recordedAt: at("2026-11-02T10:00:00Z"),
        status: "active",
        issuerId: 7,
      },
      {
        recordHash: "03".repeat(32),
        kind: 1,
        purpose: 1,
        recordedAt: at("2026-11-08T10:00:00Z"),
        status: "active",
        issuerId: own,
      },
      {
        recordHash: full.recordHash as string,
        kind: 2,
        purpose: 1,
        recordedAt: at("2026-11-09T15:01:00Z"),
        status: "active",
        issuerId: own,
      },
    ];
    const stateEnv = {
      ...env,
      config: {
        ...env.config,
        state: {
          authority: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 3 },
          name: "the Demo State Regulator",
          labs: { [String(own)]: "Example Lab", "7": "Other Lab" },
        },
      },
    };
    const shown = { ...progress, full: { ...full, history } };
    const read = (html: string) =>
      text(html)
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "");
    const en = read(
      renderToStaticMarkup(
        <LangContext.Provider value={{ lang: "en", t: STRINGS.en, setLang: () => {} }}>
          <Result progress={shown} env={stateEnv} target="x" />
        </LangContext.Provider>,
      ),
    );
    expect(en).toContain("Labs recorded 2 samples and 2 COAs for this batch, at 2 labs.");
    expect(en).toContain("Other Lab: 1 sample, 1 COA");
    expect(en).toContain(`Example Lab (${STRINGS.en.history.thisLab}): 1 sample, 1 COA`);
    expect(en).toContain("2026-11-01 · Other Lab · Sample received");
    expect(en).toContain("Example Lab · COA issued · compliance · this COA");
    expect(en).toContain(STRINGS.en.history.stateNote("the Demo State Regulator"));
    const es = read(
      renderToStaticMarkup(
        <LangContext.Provider value={{ lang: "es", t: STRINGS.es, setLang: () => {} }}>
          <Result progress={shown} env={stateEnv} target="x" />
        </LangContext.Provider>,
      ),
    );
    expect(es).toContain("en 2 laboratorios");

    // A verifier not in state mode shows one lab's history as before.
    const plain = read(render(shown, env));
    expect(plain).toContain("This lab recorded 2 samples and 2 COAs");
    expect(plain).not.toContain("Other Lab");
  });

  test("state mode with a list of the lot's parties: who is not named, and the state's own entry is no lab (14.1)", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const own = progress.bundle?.record.issuer.issuerId as number;
    const at = (d: string) => Date.parse(d) / 1000;
    const entry = (n: number, kind: number, issuerId: number, party?: boolean): HistoryEntry => ({
      recordHash: String(n).padStart(2, "0").repeat(32),
      kind,
      purpose: 1,
      recordedAt: at(`2026-11-0${n}T10:00:00Z`),
      status: "active",
      issuerId,
      ...(party === undefined ? {} : { party }),
    });
    const history: HistoryEntry[] = [
      entry(1, 1, 7, false), // a lab the state did not name
      entry(2, 4, 3), // the state's own list, recorded under the lot
      { ...entry(3, 2, own, true), recordHash: full.recordHash as string },
    ];
    const stateEnv = {
      ...env,
      config: {
        ...env.config,
        state: {
          authority: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 3 },
          name: "the Demo State Regulator",
          labs: { [String(own)]: "Example Lab", "7": "Other Lab" },
        },
      },
    };
    const withParties = (outcome: "pass" | "warn" | "fail", values?: Record<string, unknown>) => ({
      ...progress,
      full: {
        ...full,
        history,
        extended: [
          ...full.extended,
          { id: "batch.parties", outcome, ...(values ? { values } : {}) } as never,
        ],
      },
    });
    const read = (html: string) =>
      text(html)
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "");
    const show = (lang: "en" | "es", p: ReturnType<typeof withParties>) =>
      read(
        renderToStaticMarkup(
          <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
            <Result progress={p} env={stateEnv} target="x" />
          </LangContext.Provider>,
        ),
      );
    const warned = show("en", withParties("warn", { outsiders: [7] }));
    expect(warned).toContain(STRINGS.en.history.partiesOutsiders(["Other Lab"]));
    expect(warned).toContain(
      `Other Lab · Sample received · compliance · ${STRINGS.en.history.notParty}`,
    );
    // The state's list is in the timeline under the state's name, and is not counted as a lab.
    expect(warned).toContain("the Demo State Regulator · List of the lot's parties recorded");
    expect(warned).toContain("at 2 labs");
    expect(show("en", withParties("pass"))).toContain(
      STRINGS.en.history.partiesAll("the Demo State Regulator"),
    );
    expect(show("en", withParties("fail"))).toContain(STRINGS.en.history.partiesFailed);
    expect(show("es", withParties("warn", { outsiders: [7] }))).toContain(
      STRINGS.es.history.partiesOutsiders(["Other Lab"]),
    );
    // Without a check, nothing about parties is said.
    expect(show("en", { ...progress, full: { ...full, history } })).not.toContain("Ask why");
  });

  test("sealed into Ethereum: the line appears only when a seal proof checked out", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const sealedAt = Date.parse("2026-11-13T00:05:00Z") / 1000;
    const withSeal = (outcome: "pass" | "skip" | "fail") => ({
      ...progress,
      full: {
        ...full,
        extended: full.extended.map((c) =>
          c.id === "seal.inclusion"
            ? { ...c, outcome, ...(outcome === "pass" ? { values: { sealedAt } } : {}) }
            : c,
        ),
      },
    });
    const sealed = text(render(withSeal("pass"), env));
    expect(sealed).toContain(STRINGS.en.who.sealed);
    expect(sealed).toContain("2026-11-13");
    expect(text(render(withSeal("pass"), env, "es"))).toContain(STRINGS.es.who.sealed);
    expect(text(render(withSeal("skip"), env))).not.toContain(STRINGS.en.who.sealed);
    expect(text(render(withSeal("fail"), env))).not.toContain(STRINGS.en.who.sealed);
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

  // T17: a COA field carrying markup is shown as text.
  test("text from the COA is rendered as text, never as markup", async () => {
    const { progress, env } = await finalProgress("VALID");
    const bundle = structuredClone(progress.bundle) as NonNullable<Progress["bundle"]>;
    bundle.record.sample.name = '<img src=x onerror="alert(1)">';
    const html = render({ ...progress, bundle }, env);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  test("a regulator's list of licensed labs: named, not named, or a list that was not used (14.1)", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const regEnv = {
      ...env,
      config: {
        ...env.config,
        regulator: {
          issuer: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 3 },
          name: "the Demo State Regulator",
          baseUrl: "https://regulator.example",
        },
      },
    };
    const withCheck = (outcome: "pass" | "warn" | "fail" | "skip") => ({
      ...progress,
      full: { ...full, extended: [...full.extended, { id: "issuer.licensed", outcome } as never] },
    });
    const show = (lang: "en" | "es", p: typeof progress, e: typeof regEnv | typeof env = regEnv) =>
      text(
        renderToStaticMarkup(
          <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
            <Result progress={p} env={e} target="x" />
          </LangContext.Provider>,
        ),
      )
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "");
    const name = "the Demo State Regulator";
    expect(show("en", withCheck("pass"))).toContain(STRINGS.en.who.licensed(name));
    expect(show("en", withCheck("warn"))).toContain(STRINGS.en.who.notLicensed(name));
    expect(show("en", withCheck("fail"))).toContain(STRINGS.en.who.licensedFailed(name));
    expect(show("es", withCheck("warn"))).toContain(STRINGS.es.who.notLicensed(name));
    expect(show("en", withCheck("pass"))).toContain(STRINGS.en.who.licensedNote);
    // Skipped (no list published), no regulator configured, or no such check: nothing is said.
    for (const p of [withCheck("skip"), progress]) {
      const out = show("en", p);
      expect(out).not.toContain("licensed labs kept by");
      expect(out).not.toContain("not named in the list");
    }
    expect(show("en", withCheck("pass"), env)).not.toContain("licensed labs kept by");
  });

  test("the lab's transparency report: counted, not counted, counted as something else, or not usable (14.3)", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const withCheck = (
      outcome: "pass" | "warn" | "fail" | "skip",
      values?: Record<string, unknown>,
    ) => ({
      ...progress,
      full: {
        ...full,
        extended: [
          ...full.extended.filter((c) => c.id !== "transparency.counted"),
          { id: "transparency.counted", outcome, ...(values ? { values } : {}) } as never,
        ],
      },
    });
    const show = (lang: "en" | "es", p: typeof progress) =>
      text(
        renderToStaticMarkup(
          <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
            <Result progress={p} env={env} target="x" />
          </LangContext.Provider>,
        ),
      )
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/&#x27;/g, "'");
    const period = { period: "2026-11" };
    expect(show("en", withCheck("pass", period))).toContain(STRINGS.en.who.transparency("2026-11"));
    expect(show("en", withCheck("warn", { ...period, counted: false }))).toContain(
      STRINGS.en.who.notCounted("2026-11"),
    );
    expect(show("en", withCheck("warn", { ...period, counted: true }))).toContain(
      STRINGS.en.who.countedAs("2026-11"),
    );
    expect(show("en", withCheck("fail", period))).toContain(STRINGS.en.who.transparencyFailed);
    expect(show("es", withCheck("warn", { ...period, counted: false }))).toContain(
      STRINGS.es.who.notCounted("2026-11"),
    );
    // Skipped (nothing published, or the month is not over) or no such check: nothing is said.
    for (const p of [withCheck("skip"), progress]) {
      const out = show("en", p);
      expect(out).not.toContain(STRINGS.en.who.transparencyTitle);
    }
  });

  test("a brand's acknowledgment of this COA appears beside Match it to your product (14.2)", async () => {
    const { progress, env } = await finalProgress("VALID");
    const full = progress.full as NonNullable<Progress["full"]>;
    const brandEnv = {
      ...env,
      config: {
        ...env.config,
        brands: [
          {
            issuer: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 7 },
            name: "Green Valley Gummies",
            baseUrl: "https://brand.example",
          },
        ],
      },
    };
    const withCheck = (outcome: "pass" | "fail" | "skip", values?: Record<string, unknown>) => ({
      ...progress,
      full: {
        ...full,
        extended: [
          ...full.extended.filter((c) => c.id !== "brand.ack"),
          { id: "brand.ack", outcome, ...(values ? { values } : {}) } as never,
        ],
      },
    });
    const show = (
      lang: "en" | "es",
      p: typeof progress,
      e: typeof brandEnv | typeof env = brandEnv,
    ) =>
      text(
        renderToStaticMarkup(
          <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
            <Result progress={p} env={e} target="x" />
          </LangContext.Provider>,
        ),
      )
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, "");
    const acks = { acks: [{ brand: 7, lot: "LOT-42", product: "Hemp Gummies 25mg" }] };
    expect(show("en", withCheck("pass", acks))).toContain(
      STRINGS.en.match.acknowledged("Green Valley Gummies", "LOT-42", "Hemp Gummies 25mg"),
    );
    expect(show("es", withCheck("pass", acks))).toContain(
      STRINGS.es.match.acknowledged("Green Valley Gummies", "LOT-42", "Hemp Gummies 25mg"),
    );
    // A brand the page was not configured with is named by its issuer id, never a name the host chose.
    expect(show("en", withCheck("pass", acks), env)).toContain("this COA is for lot LOT-42");
    expect(show("en", withCheck("fail"))).toContain(STRINGS.en.match.ackFailed);
    // Nothing published, or no such check: nothing is said.
    for (const p of [withCheck("skip"), progress]) {
      expect(show("en", p)).not.toContain("says, on the blockchain");
    }
  });
});

describe("T3: a look-alike site", () => {
  test("a checked verdict names the lab's domain, and links its licence to the regulator's own lookup", async () => {
    const { progress, env } = await finalProgress("VALID");
    const p = JSON.parse(JSON.stringify(progress)) as Progress;
    const meta = p.bundle?.issuerMetadata as NonNullable<Progress["bundle"]>["issuerMetadata"];
    const lookup = "https://licensing.regulator.example/lookup/DSHS-123";
    meta.licenses = meta.licenses.map((l) => ({ ...l, lookupUrl: lookup }));
    const html = render(p, env);
    // The domain a reader compares with the address bar, and the regulator's page, not the lab's.
    expect(text(html)).toContain(meta.domain);
    expect(html).toContain(`href="${lookup}"`);
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

// P10.5: what the automated accessibility checks in the browser tests cannot see.
describe("the bale page", () => {
  for (const lang of ["en", "es"] as const) {
    test(`(${lang}) asks for a proof file, says the bale's file stays on the device, and states what it cannot show`, async () => {
      const { env } = await finalProgress("VALID");
      const t = STRINGS[lang];
      const html = renderToStaticMarkup(
        <LangContext.Provider value={{ lang, t, setLang: () => {} }}>
          <Bale env={env} />
        </LangContext.Provider>,
      );
      expect(text(html)).toContain(t.bale.title);
      expect(text(html)).toContain(t.bale.drop);
      expect(text(html)).toContain(t.bale.fileHint);
      // One status region, empty until a proof is given; no result before then.
      expect(html).toContain('<p role="status" class="visually-hidden"></p>');
      expect(html).not.toContain('class="verdict');
    });
  }

  test("every reason a bale's proof could not be fetched has its words in both languages", () => {
    for (const lang of ["en", "es"] as const) {
      const p = STRINGS[lang].bale.problems;
      expect(Object.keys(p).sort()).toEqual(["missing", "unreachable", "unreadable", "waiting"]);
      for (const words of Object.values(p)) expect(words.length).toBeGreaterThan(0);
      expect(STRINGS[lang].bale.fileHintLinked.length).toBeGreaterThan(0);
    }
  });

  test("(en, es) the journey page asks for a file, and says that the file chooses the parties", async () => {
    const { env } = await finalProgress("VALID");
    for (const lang of ["en", "es"] as const) {
      const t = STRINGS[lang];
      const html = renderToStaticMarkup(
        <LangContext.Provider value={{ lang, t, setLang: () => {} }}>
          <Journey env={env} />
        </LangContext.Provider>,
      );
      expect(text(html)).toContain(t.journey.title);
      expect(text(html)).toContain(t.journey.drop);
      expect(text(html)).toContain(t.journey.caution);
      expect(html).toContain('<p role="status" class="visually-hidden"></p>');
      expect(html).not.toContain("<table");
      expect(Object.keys(t.journey.states).sort()).toEqual(
        [
          "certificate",
          "covered",
          "coveredReplaced",
          "notCovered",
          "notListed",
          "unreachable",
          "unreadable",
          "waiting",
        ].sort(),
      );
    }
  });

  test("every bale verdict has its words in both languages", () => {
    for (const lang of ["en", "es"] as const) {
      const v = STRINGS[lang].bale.verdict;
      expect(Object.keys(v).sort()).toEqual(
        ["CERTIFICATE", "FILE_MISMATCH", "NOT_LISTED", "OK", "OK_SUPERSEDED"].sort(),
      );
      for (const [title, body] of Object.values(v)) {
        expect(title.length).toBeGreaterThan(0);
        expect(body.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("accessibility", () => {
  const inLang = (node: React.ReactNode, lang: Lang = "en") =>
    renderToStaticMarkup(
      <LangContext.Provider value={{ lang, t: STRINGS[lang], setLang: () => {} }}>
        {node}
      </LangContext.Provider>,
    );
  const statuses = (html: string) =>
    [...html.matchAll(/<p role="status"[^>]*>(.*?)<\/p>/g)].map((m) => text(m[1] as string));

  test("the status regions exist, empty, before there is anything to say (WCAG 4.1.3)", () => {
    expect(statuses(inLang(<Status progress={undefined} />))).toEqual(["", ""]);
    expect(statuses(inLang(<Status progress={{ stage: "hashing" }} />))).toEqual([
      STRINGS.en.verify.checking,
      "",
    ]);
  });

  for (const lang of ["en", "es"] as const) {
    for (const v of vectors) {
      test(`${v.name} (${lang}): a screen reader hears the verdict, then how many warnings`, async () => {
        const { progress, env } = await finalProgress(v.name);
        const t = STRINGS[lang];
        const verdict = (progress.full ?? progress.core)?.verdict as keyof typeof t.verdict;
        const [said, warned] = statuses(inLang(<Status progress={progress} />, lang));
        expect(said).toBe(`${t.verdict[verdict][0]}. ${t.verdict[verdict][1]}`);
        // As many warnings as the page lists beside the verdict.
        const page = inLang(<Result progress={progress} env={env} target="x" />, lang);
        const listed = /<div class="warnings">.*?<\/div>/s.exec(page)?.[0] ?? "";
        const n = (listed.match(/<li>/g) ?? []).length;
        expect(warned).toBe(n === 0 ? "" : t.warningCount(n));
      });
    }
  }

  test("every link that opens a new tab says so to a screen reader", async () => {
    const { progress, env } = await finalProgress("VALID");
    const bundle = progress.bundle as NonNullable<Progress["bundle"]>;
    const withLinks = {
      ...progress,
      bundle: {
        ...bundle,
        anchor: bundle.anchor,
        issuerMetadata: {
          ...bundle.issuerMetadata,
          licenses: [
            {
              jurisdiction: "US-TX",
              authority: "TDLR",
              number: "L-1",
              lookupUrl: "https://example.org/l",
            },
          ],
        },
      },
    } as Progress;
    const explorers = { [String(bundle.anchor?.chainId)]: "https://explorer.example/tx/" };
    const html = inLang(
      <Result
        progress={withLinks}
        env={{ ...env, config: { ...env.config, explorers } }}
        target="x"
      />,
    );
    const blank = [...html.matchAll(/<a [^>]*target="_blank"[^>]*>(.*?)<\/a>/gs)];
    expect(blank.length).toBeGreaterThanOrEqual(2);
    for (const [, inner] of blank) expect(text(inner as string)).toContain(STRINGS.en.newTab);
  });

  test("every page has a first-level heading: the QR landing and the missing page too", async () => {
    const { env } = await finalProgress("VALID");
    for (const lang of ["en", "es"] as const) {
      const landing = inLang(<Verify env={env} id={ID} />, lang);
      expect(landing).toContain(`<h1 class="visually-hidden">${STRINGS[lang].verify.title}</h1>`);
      const missing = inLang(<Missing />, lang);
      expect(missing).toContain(`<h1>${STRINGS[lang].notFound.title}</h1>`);
      expect(missing).toContain('href="/"');
    }
  });
});
