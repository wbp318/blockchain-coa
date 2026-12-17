// The public verifier (spec 9.4): a static single-page application. Every check runs here.
import { useEffect, useMemo, useRef, useState } from "react";
import { accentColor, loadConfig, type VerifierConfig } from "./config.ts";
import { type Lang, LangContext, pickLang, STRINGS } from "./i18n.ts";
import { About, Bale, Home, Independent, Journey, Link, Missing, Verify } from "./pages.tsx";
import { parseRoute, usePath } from "./router.ts";
import { browserEnv, type Env } from "./verify.ts";

export function App({ env: given }: { env?: Env }) {
  const [lang, setLangState] = useState<Lang>(() =>
    pickLang(window.location.search, navigator.languages ?? []),
  );
  const [config, setConfig] = useState<VerifierConfig>();
  const [configError, setConfigError] = useState<string>();
  const path = usePath();
  const route = parseRoute(path);

  useEffect(() => {
    if (given) return;
    loadConfig().then(setConfig, (e: Error) => setConfigError(e.message));
  }, [given]);
  const env = useMemo(() => given ?? (config ? browserEnv(config) : undefined), [given, config]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // A new page without a reload: start at its top, with focus on its heading, as a page load
  // would (WCAG 2.4.3); a screen reader then reads where the reader is. Not on the first load.
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) {
      loaded.current = true;
      return;
    }
    window.scrollTo(0, 0);
    const h = document.querySelector<HTMLElement>("main h1");
    if (h) {
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    }
  }, [path]);

  useEffect(() => {
    const c = config && accentColor(config);
    if (c) document.documentElement.style.setProperty("--brand", c);
  }, [config]);

  const setLang = (l: Lang) => {
    setLangState(l);
    const q = new URLSearchParams(window.location.search);
    q.set("lang", l);
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  };
  const t = STRINGS[lang];

  return (
    <LangContext.Provider value={{ lang, t, setLang }}>
      <a className="skip" href="#main">
        {t.skip}
      </a>
      <header>
        <nav aria-label={t.nav.label}>
          <Link to="/">{t.nav.home}</Link>
          <Link to="/bale">{t.nav.bale}</Link>
          <Link to="/journey">{t.nav.journey}</Link>
          <Link to="/about">{t.nav.about}</Link>
          <Link to="/independent">{t.nav.independent}</Link>
        </nav>
        <button
          type="button"
          className="lang"
          onClick={() => setLang(lang === "en" ? "es" : "en")}
          lang={lang === "en" ? "es" : "en"}
        >
          {t.otherLanguage}
        </button>
      </header>
      <main id="main" tabIndex={-1}>
        {configError && (
          <p className="warn" role="alert">
            {configError}
          </p>
        )}
        {route.name === "about" && <About />}
        {route.name === "independent" && <Independent />}
        {route.name === "missing" && <Missing />}
        {env && route.name === "home" && <Home env={env} />}
        {env && route.name === "bale" && <Bale env={env} link={route.link} />}
        {env && route.name === "journey" && <Journey env={env} />}
        {env && route.name === "verify" && <Verify env={env} id={route.id} />}
      </main>
    </LangContext.Provider>
  );
}
