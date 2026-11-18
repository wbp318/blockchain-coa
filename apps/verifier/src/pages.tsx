// The pages: home (drop a file or a saved proof bundle, or type an id), the verification landing,
// about, independent.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { Result, Status, verdictTitle } from "./Result.tsx";
import { idFromInput, navigate } from "./router.ts";
import { type Env, type Progress, verifyBundle, verifyFile, verifyLink } from "./verify.ts";

/** The tab's title: the page's, then the site's (WCAG 2.4.2), in the reader's language. */
export function useTitle(page: string | undefined) {
  const { t } = useT();
  useEffect(() => {
    document.title = page ? `${page} · ${t.appTitle}` : t.appTitle;
  }, [page, t]);
}

/** A link within the verifier that changes the page without reloading it. */
export function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

const isBundle = (f: File) => f.type === "application/json" || /\.json$/i.test(f.name);

export function Home({ env }: { env: Env }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const [fileName, setFileName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useTitle(progress && verdictTitle(t, progress));

  /** A COA file, or a saved proof bundle with the COA's file if the reader drops both. */
  const check = async (list: FileList | null | undefined) => {
    const files = [...(list ?? [])];
    const bundle = files.find(isBundle);
    const file = files.find((f) => !isBundle(f));
    if (bundle === undefined && file === undefined) return;
    setFileName((file ?? bundle)?.name ?? "");
    setProgress({ stage: "hashing" });
    // Read and hashed here; only the hash, and lookups by it, leave this device (9.4).
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : undefined;
    if (bundle) {
      await verifyBundle(new Uint8Array(await bundle.arrayBuffer()), bytes, env, setProgress);
    } else {
      await verifyFile(bytes as Uint8Array, env, setProgress);
    }
  };

  return (
    <>
      <h1>{t.home.title}</h1>
      <p>{t.home.intro}</p>
      <label
        className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void check(e.dataTransfer.files);
        }}
      >
        <span className="drop-title">{t.home.drop}</span>
        <span>{t.home.choose}</span>
        <input
          ref={input}
          type="file"
          multiple
          accept="application/pdf,.pdf,application/json,.json"
          aria-describedby="bundle-hint"
          onChange={(e) => void check(e.target.files)}
        />
      </label>
      <p className="hint" id="bundle-hint">
        {t.home.bundleHint}
      </p>
      <form
        className="id-form"
        onSubmit={(e) => {
          e.preventDefault();
          const id = idFromInput(text);
          setBad(id === undefined);
          if (id) navigate(`/v/${id}`);
        }}
      >
        <label htmlFor="coa-id">{t.home.idLabel}</label>
        <div className="row">
          <input
            id="coa-id"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? "coa-id-error" : undefined}
          />
          <button type="submit">{t.home.idSubmit}</button>
        </div>
        {bad && (
          <p className="warn" id="coa-id-error" role="alert">
            {t.home.badId}
          </p>
        )}
      </form>
      <Status progress={progress} />
      {progress && <Result progress={progress} env={env} target={fileName || "coa.pdf"} />}
    </>
  );
}

export function Verify({ env, id }: { env: Env; id: string }) {
  const { t } = useT();
  const [progress, setProgress] = useState<Progress>({ stage: "resolving" });
  useTitle(verdictTitle(t, progress));
  useEffect(() => {
    let live = true;
    setProgress({ stage: "resolving" });
    void verifyLink(id, env, (p) => {
      if (live) setProgress(p);
    });
    return () => {
      live = false;
    };
  }, [env, id]);
  // The verdict is the page's first visible heading, at the second level, so it reads the same
  // here and below the home page's form; screen readers get the page's own first-level heading.
  return (
    <>
      <h1 className="visually-hidden">{t.verify.title}</h1>
      <Status progress={progress} />
      <Result progress={progress} env={env} target={`${env.base}/v/${id}`} />
    </>
  );
}

export function About() {
  const { t } = useT();
  useTitle(t.about.title);
  return (
    <>
      <h1>{t.about.title}</h1>
      {t.about.body.map((p) => (
        <p key={p}>{p}</p>
      ))}
    </>
  );
}

export function Independent() {
  const { t } = useT();
  useTitle(t.independent.title);
  const [hash, setHash] = useState<string | null>();
  useEffect(() => {
    let live = true;
    fetch("/build.json", { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { hash?: unknown } | null) => {
        if (live)
          setHash(typeof m?.hash === "string" && /^[0-9a-f]{64}$/.test(m.hash) ? m.hash : null);
      })
      .catch(() => live && setHash(null));
    return () => {
      live = false;
    };
  }, []);
  return (
    <>
      <h1>{t.independent.title}</h1>
      {t.independent.body.map((p) => (
        <p key={p}>{p}</p>
      ))}
      <h2>{t.independent.buildTitle}</h2>
      {t.independent.buildBody.map((p) => (
        <p key={p}>{p}</p>
      ))}
      <p>
        {t.independent.buildHash}:{" "}
        {hash ? (
          <code className="hash">{hash}</code>
        ) : hash === null ? (
          t.independent.buildUnknown
        ) : (
          "…"
        )}
      </p>
    </>
  );
}

export function Missing() {
  const { t } = useT();
  useTitle(t.notFound.title);
  return (
    <>
      <h1>{t.notFound.title}</h1>
      <p>
        {t.notFound.body} <Link to="/">{t.notFound.home}</Link>
      </p>
    </>
  );
}
