// The pages: home (drop a file or a saved proof bundle, or type an id), the verification landing,
// about, independent.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { Result, Status, verdictTitle } from "./Result.tsx";
import { idFromInput, navigate } from "./router.ts";
import {
  type BaleFetch,
  type BaleProofFile,
  type BaleVerdict,
  baleVerdict,
  type Env,
  fetchBaleProof,
  type JourneyRow,
  type JourneyState,
  type Progress,
  readBaleProof,
  readJourney,
  verifyBale,
  verifyBundle,
  verifyFile,
  verifyJourney,
  verifyLink,
} from "./verify.ts";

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

const BALE_TONE: Record<BaleVerdict, [string, string]> = {
  OK: ["v-valid", "✓"],
  OK_SUPERSEDED: ["v-valid_superseded", "!"],
  NOT_LISTED: ["v-invalid", "✗"],
  FILE_MISMATCH: ["v-invalid", "✗"],
  CERTIFICATE: ["v-error", "!"],
};

const JOURNEY_TONE: Record<JourneyState, [string, string]> = {
  covered: ["v-valid", "✓"],
  coveredReplaced: ["v-valid_superseded", "!"],
  notListed: ["v-superseded", "?"],
  notCovered: ["v-invalid", "✗"],
  certificate: ["v-error", "!"],
  waiting: ["v-pending", "…"],
  unreachable: ["v-error", "!"],
  unreadable: ["v-error", "!"],
};

/**
 * One bale across the parties (spec 6.4): a journey file names each party's host, certificate and
 * the bale's leaf; each is checked as one bale is, and a party that has no proof for the bale shows
 * as a gap to ask about. The file chooses the parties, so who each is is shown.
 */
export function Journey({ env }: { env: Env }) {
  const { t } = useT();
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState(false);
  const [rows, setRows] = useState<JourneyRow[]>();
  const [total, setTotal] = useState(0);
  useTitle(t.journey.title);

  const check = async (list: FileList | null | undefined) => {
    const f = [...(list ?? [])].find(isBundle);
    if (f === undefined) return;
    const file = readJourney(new Uint8Array(await f.arrayBuffer()));
    if (file === "unreadable") {
      setBad(true);
      setRows(undefined);
      return;
    }
    setBad(false);
    setRows([]);
    setTotal(file.steps.length);
    await verifyJourney(file, env, setRows);
  };

  const finished = rows !== undefined && rows.length === total && total > 0;
  const nameOf = (r: JourneyRow) => r.party ?? new URL(r.step.base).host;
  const covered = rows?.filter((r) => r.state === "covered" || r.state === "coveredReplaced") ?? [];
  const gaps = rows?.filter((r) => r.state === "notListed") ?? [];
  const tags = [...new Set(rows?.flatMap((r) => (r.tag === undefined ? [] : [r.tag])) ?? [])];
  return (
    <>
      <h1>{t.journey.title}</h1>
      <p>{t.journey.intro}</p>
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
        <span className="drop-title">{t.journey.drop}</span>
        <span>{t.journey.choose}</span>
        <input type="file" onChange={(e) => void check(e.target.files)} />
      </label>
      <p className="hint">{t.journey.caution}</p>
      {bad && (
        <p className="warn" role="alert">
          {t.journey.bad}
        </p>
      )}
      <p role="status" className="visually-hidden">
        {finished ? t.journey.summary(covered.length, total) : rows ? t.journey.checking : ""}
      </p>
      {rows !== undefined && rows.length > 0 && (
        <>
          <h2>{finished ? t.journey.summary(covered.length, total) : t.journey.checking}</h2>
          {tags.length > 1 && <p className="warn">{t.journey.tagsDiffer(tags)}</p>}
          {finished && gaps.length > 0 && (
            <p className="warn">{t.journey.gaps(gaps.map(nameOf))}</p>
          )}
          <table className="list">
            <caption className="visually-hidden">{t.journey.title}</caption>
            <thead>
              <tr>
                <th scope="col">{t.journey.party}</th>
                <th scope="col">{t.journey.tag}</th>
                <th scope="col">{t.journey.result}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const tone = JOURNEY_TONE[r.state];
                return (
                  <tr key={`${r.step.base}${r.step.coaId}${i}`}>
                    <th scope="row">
                      {nameOf(r)}
                      {r.domain ? <span className="note"> ({r.domain})</span> : null}
                    </th>
                    <td>{r.tag ?? "—"}</td>
                    <td className={tone[0]}>
                      <span aria-hidden="true">{tone[1]}</span> {t.journey.states[r.state]}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="note">{t.journey.limits}</p>
        </>
      )}
    </>
  );
}

/** One bale (spec 6.4): its proof file, and optionally its own file, against its certificate. */
export function Bale({
  env,
  link,
}: {
  env: Env;
  link?: { coaId: string; leaf: string } | undefined;
}) {
  const { t } = useT();
  // The proof a link led to, kept so the bale's own file can be added to it afterwards.
  const [linked, setLinked] = useState<BaleProofFile>();
  const [problem, setProblem] = useState<Exclude<BaleFetch, BaleProofFile>>();
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const verdict = progress && baleVerdict(progress);
  useTitle(verdict ? t.bale.verdict[verdict]?.[0] : t.bale.title);

  // Arriving by a bale tag's QR: fetch the proof from this host and check it at once.
  useEffect(() => {
    if (link === undefined) return;
    let current = true;
    setLinked(undefined);
    setProblem(undefined);
    setProgress({ stage: "hashing" });
    void fetchBaleProof(env, link.coaId, link.leaf).then((p) => {
      if (!current) return;
      if (typeof p === "string") {
        setProblem(p);
        setProgress(undefined);
        return;
      }
      setLinked(p);
      void verifyBale(p, undefined, env, (x) => current && setProgress(x));
    });
    return () => {
      current = false;
    };
  }, [env, link?.coaId, link?.leaf]);

  /** The proof file (.json), and the bale's own file if the reader has it. */
  const check = async (list: FileList | null | undefined) => {
    const files = [...(list ?? [])];
    const proofFile = files.find(isBundle);
    const baleFile = files.find((f) => !isBundle(f));
    if (files.length === 0) return;
    // With no proof file, the bale's own file is added to the proof the link led to.
    const proof = proofFile ? readBaleProof(new Uint8Array(await proofFile.arrayBuffer())) : linked;
    if (proof === undefined || proof === "unreadable") {
      setBad(true);
      setProgress(undefined);
      return;
    }
    setBad(false);
    setProblem(undefined);
    setProgress({ stage: "hashing" });
    // Read and hashed here; the bale's file never leaves this device (9.4).
    const bytes = baleFile ? new Uint8Array(await baleFile.arrayBuffer()) : undefined;
    await verifyBale(proof, bytes, env, setProgress);
  };

  const tone = verdict ? BALE_TONE[verdict] : undefined;
  const bale = progress?.bale;
  return (
    <>
      <h1>{t.bale.title}</h1>
      <p>{t.bale.intro}</p>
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
        <span className="drop-title">{t.bale.drop}</span>
        <span>{t.bale.choose}</span>
        <input
          type="file"
          multiple
          aria-describedby="bale-hint"
          onChange={(e) => void check(e.target.files)}
        />
      </label>
      <p className="hint" id="bale-hint">
        {linked ? t.bale.fileHintLinked : t.bale.fileHint}
      </p>
      {problem && (
        <p className="warn" role="alert">
          {t.bale.problems[problem]}
        </p>
      )}
      {bad && (
        <p className="warn" role="alert">
          {t.bale.bad}
        </p>
      )}
      <p role="status" className="visually-hidden">
        {verdict ? t.bale.verdict[verdict]?.join(". ") : progress ? t.bale.checking : ""}
      </p>
      {progress && bale && (
        <>
          {verdict && tone ? (
            <section className={`verdict ${tone[0]}`}>
              <h2>
                <span className="icon" aria-hidden="true">
                  {tone[1]}
                </span>{" "}
                {t.bale.verdict[verdict]?.[0]}
              </h2>
              <p>{t.bale.verdict[verdict]?.[1]}</p>
            </section>
          ) : (
            <section className="verdict pending">
              <p className="stage">{t.bale.checking}</p>
            </section>
          )}
          <section>
            <h2>{t.bale.factsTitle}</h2>
            <dl className="facts">
              {bale.tag && (
                <>
                  <dt>{t.bale.tag}</dt>
                  <dd>{bale.tag}</dd>
                </>
              )}
              <dt>{t.bale.leaf}</dt>
              <dd>
                <code className="hash">{bale.leafHash}</code>
              </dd>
              <dt>{t.bale.root}</dt>
              <dd>
                <code className="hash">{bale.root}</code>
              </dd>
              <dt>{t.bale.file}</dt>
              <dd>
                {bale.fileMatches === undefined
                  ? t.bale.noFile
                  : bale.fileMatches
                    ? t.bale.fileMatches
                    : t.bale.fileDiffers}
              </dd>
            </dl>
            <p className="hint">{t.bale.limits}</p>
          </section>
          <h2>{t.bale.certificate}</h2>
          <Result progress={progress} env={env} target={`${env.base}/v/${bale.coaId}`} />
        </>
      )}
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
