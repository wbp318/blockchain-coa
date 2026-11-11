// The public verifier (spec 9.4): a static single-page application. Every check runs here.
import { useEffect, useMemo, useState } from "react";
import { accentColor, loadConfig, type VerifierConfig } from "./config.ts";
import { type Lang, LangContext, pickLang, STRINGS } from "./i18n.ts";
import { About, Home, Independent, Missing, Verify } from "./pages.tsx";
import { navigate, parseRoute, usePath } from "./router.ts";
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

  const link = (to: string, label: string) => (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
    >
      {label}
    </a>
  );

  return (
    <LangContext.Provider value={{ lang, t, setLang }}>
      <header>
        <nav aria-label="main">
          {link("/", t.nav.home)}
          {link("/about", t.nav.about)}
          {link("/independent", t.nav.independent)}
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
      <main>
        {configError && <p className="warn">{configError}</p>}
        {route.name === "about" && <About />}
        {route.name === "independent" && <Independent />}
        {route.name === "missing" && <Missing />}
        {env && route.name === "home" && <Home env={env} />}
        {env && route.name === "verify" && <Verify env={env} id={route.id} />}
      </main>
    </LangContext.Provider>
  );
}
