// The result page (spec 9.4, sections 1 to 8; plan P5.3). The verdict shows as soon as the core
// checks finish; extended results fill in beside it, and a failed or warning one is shown as a
// warning, never left out. Everything from the COA is untrusted input and is rendered as text.
import type { Check, CoaBundle, CoaRecord, HistoryEntry, VerificationResult } from "@vcoa/core";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useT } from "./i18n.ts";
import { type Env, type Progress, recordedFile } from "./verify.ts";

// pdf.js is fetched only when a reader asks to see the document (plan P5.6).
const PdfViewer = lazy(() => import("./PdfViewer.tsx"));

const ICON: Record<string, string> = {
  VALID: "✓",
  VALID_SUPERSEDED: "↻",
  REVOKED: "⊘",
  PENDING: "…",
  INVALID: "✕",
  NOT_FOUND: "?",
  ERROR: "!",
};

/** Verdicts whose bundle details were checked against the chain, or reported as pending. */
const SHOWS_DETAILS = new Set(["VALID", "VALID_SUPERSEDED", "REVOKED", "PENDING"]);

const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : "");
const fromUnix = (s: number) =>
  `${new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16)} UTC`;

export function Result({
  progress,
  env,
  target,
}: {
  progress: Progress;
  env: Env;
  target: string;
}) {
  const { t } = useT();
  const result = progress.full ?? progress.core;
  if (result === undefined) {
    return (
      <section className="verdict pending" aria-live="polite">
        <p className="stage">{t.stage[progress.stage === "done" ? "checking" : progress.stage]}</p>
      </section>
    );
  }
  const bundle = progress.bundle;
  const details = SHOWS_DETAILS.has(result.verdict) && bundle?.record !== undefined;
  // A record not yet final is valid, with a note beside its recording time (spec 8.6) rather than
  // a warning: on Base that is every record's first 20 minutes or so.
  const noted = (c: Check) => details && c.id === "chain.finality" && c.outcome === "warn";
  const warnings = (progress.full?.extended ?? []).filter(
    (c) => (c.outcome === "fail" || c.outcome === "warn") && !noted(c),
  );
  return (
    <>
      <Verdict result={result} progress={progress} warnings={warnings} env={env} />
      {details && bundle && <WhoWhen bundle={bundle} result={result} />}
      {details && bundle && <Match record={bundle.record} />}
      {details && bundle && <Results record={bundle.record} env={env} />}
      {details && <History result={progress.full} pending={progress.stage !== "done"} />}
      {details && bundle && <Document bundle={bundle} env={env} file={progress.file} />}
      <Limits />
      <Technical result={result} bundle={bundle} env={env} target={target} />
    </>
  );
}

function Verdict({
  result,
  progress,
  warnings,
  env,
}: {
  result: VerificationResult;
  progress: Progress;
  warnings: Check[];
  env: Env;
}) {
  const { t } = useT();
  const successor = useSuccessor(
    env,
    result.verdict === "VALID_SUPERSEDED" ? result.status?.successor : undefined,
  );
  const [title, body] = t.verdict[result.verdict];
  return (
    <section className={`verdict v-${result.verdict.toLowerCase()}`} aria-live="polite">
      <h2>
        <span className="icon" aria-hidden="true">
          {ICON[result.verdict]}
        </span>{" "}
        {title}
      </h2>
      <p>{body}</p>
      {progress.failure && (
        <p className="failure">
          {
            t.failure[
              progress.failure === "unreachable" && result.verdict !== "ERROR"
                ? "detailsUnavailable"
                : progress.failure
            ]
          }
        </p>
      )}
      {successor && (
        <p>
          <a href={successor}>{t.openCorrected}</a>
        </p>
      )}
      {result.verdict === "ERROR" && result.error && <p className="error-detail">{result.error}</p>}
      {progress.stage !== "done" && <p className="stage">{t.stage[progress.stage]}</p>}
      {warnings.length > 0 && (
        <div className="warnings" role="alert">
          <h3>{t.warningsTitle}</h3>
          <ul>
            {warnings.map((w) => (
              <li key={w.id}>
                <strong>{w.id}</strong>
                {w.detail ? `: ${w.detail}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function WhoWhen({ bundle, result }: { bundle: CoaBundle; result: VerificationResult }) {
  const { t } = useT();
  const meta = bundle.issuerMetadata;
  const pendingFinal = result.extended.some(
    (c) => c.id === "chain.finality" && c.outcome === "warn",
  );
  return (
    <section>
      <h2>{t.who.title}</h2>
      <dl>
        <dt>{t.who.lab}</dt>
        <dd>{meta.displayName ?? meta.name}</dd>
        <dt>{t.who.domain}</dt>
        <dd>{meta.domain}</dd>
        {meta.licenses.length > 0 && (
          <>
            <dt>{t.who.licenses}</dt>
            <dd>
              <ul>
                {meta.licenses.map((l) => (
                  <li key={`${l.jurisdiction}${l.number}`}>
                    {l.authority} {l.number}{" "}
                    {l.lookupUrl && (
                      <a href={l.lookupUrl} rel="noopener noreferrer" target="_blank">
                        ({t.who.lookup})
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {meta.accreditations.length > 0 && (
          <>
            <dt>{t.who.accreditations}</dt>
            <dd>
              <ul>
                {meta.accreditations.map((a) => (
                  <li key={a.certificate}>
                    {a.standard}, {a.body} {a.certificate}{" "}
                    {a.lookupUrl && (
                      <a href={a.lookupUrl} rel="noopener noreferrer" target="_blank">
                        ({t.who.lookup})
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>{t.who.issued}</dt>
        <dd>{day(bundle.record.report.issuedAt)}</dd>
        {result.status && (
          <>
            <dt>{t.who.recorded}</dt>
            <dd>
              {fromUnix(result.status.recordedAt)}
              {pendingFinal && <span className="note"> {t.who.finalPending}</span>}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function Match({ record }: { record: CoaRecord }) {
  const { t } = useT();
  const s = record.sample;
  return (
    <section className="match">
      <h2>{t.match.title}</h2>
      <p className="callout">{t.match.warning}</p>
      <dl>
        <dt>{t.match.product}</dt>
        <dd className="big">{s.name}</dd>
        {s.batch?.number && (
          <>
            <dt>{t.match.batch}</dt>
            <dd className="big">{s.batch.number}</dd>
          </>
        )}
        {s.tracking && (
          <>
            <dt>{t.match.tracking}</dt>
            <dd className="big">{s.tracking.id}</dd>
          </>
        )}
        <dt>{t.match.sampleId}</dt>
        <dd>{s.labSampleId}</dd>
        <dt>{t.match.matrix}</dt>
        <dd>{s.matrix}</dd>
      </dl>
    </section>
  );
}

const POTENCY = [
  "totalThc",
  "totalDelta9Thc",
  "delta9Thc",
  "thca",
  "totalCbd",
  "cbd",
  "cbda",
  "totalCannabinoids",
  "totalTerpenes",
] as const;

function Results({ record, env }: { record: CoaRecord; env: Env }) {
  const { t } = useT();
  const r = record.report;
  const expired =
    r.expiresOn !== undefined &&
    r.expiresOn < new Date(env.now() * 1000).toISOString().slice(0, 10);
  const summary = record.results.summary ?? {};
  const potency = POTENCY.filter((k) => summary[k] !== undefined);
  return (
    <section>
      <h2>{t.results.title}</h2>
      <p>
        {t.results.overall}: <strong>{t.results[r.result]}</strong>
      </p>
      {potency.length > 0 && (
        <>
          <h3>{t.results.potency}</h3>
          <dl>
            {potency.map((k) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>
                  {summary[k]?.value} {summary[k]?.unit}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <ul className="panels">
        {record.results.panels.map((p) => (
          <li key={p.code}>
            {p.code}:{" "}
            <strong>
              {p.status === "pass"
                ? t.results.pass
                : p.status === "fail"
                  ? t.results.fail
                  : p.status === "tested"
                    ? t.results.tested
                    : t.results.notTested}
            </strong>
          </li>
        ))}
      </ul>
      {r.expiresOn && (
        <p className={expired ? "warn" : ""}>
          {t.results.expires}: {r.expiresOn}
          {expired && ` ${t.results.expired}`}
        </p>
      )}
      {r.supersedes && (
        <p>
          {t.results.revision} {r.revision}. {t.results.reasonCorrected}: {r.supersedes.reason}
        </p>
      )}
    </section>
  );
}

function History({
  result,
  pending,
}: {
  result: VerificationResult | undefined;
  pending: boolean;
}) {
  const { t } = useT();
  if (result === undefined) {
    return (
      <section>
        <h2>{t.history.title}</h2>
        <p className="stage">{pending ? t.stage.extended : ""}</p>
      </section>
    );
  }
  const proof = result.extended.find((c) => c.id === "batch.proof");
  const history: HistoryEntry[] = result.history ?? [];
  const samples = history.filter((h) => h.kind === 1).length;
  const coas = history.filter((h) => h.kind === 2).length;
  return (
    <section>
      <h2>{t.history.title}</h2>
      {proof?.outcome === "skip" && <p>{t.history.noTracking}</p>}
      {proof?.outcome === "fail" && (
        <p className="warn" role="alert">
          {t.history.proofFailed}
        </p>
      )}
      {history.length > 0 && (
        <>
          <p>{t.history.summary(samples, coas)}</p>
          <ol className="timeline">
            {[...history]
              .sort((a, b) => a.recordedAt - b.recordedAt)
              .map((h) => (
                <li key={h.recordHash} className={h.status === "void" ? "void" : ""}>
                  {day(new Date(h.recordedAt * 1000).toISOString())} ·{" "}
                  {t.history.kind[h.kind] ?? `kind ${h.kind}`}
                  {t.history.status[h.status] ? ` · ${t.history.status[h.status]}` : ""}
                  {h.recordHash === result.recordHash ? ` · ${t.history.thisOne}` : ""}
                  {h.status === "void" && <span className="note"> {t.history.voidNote}</span>}
                </li>
              ))}
          </ol>
        </>
      )}
    </section>
  );
}

function Document({
  bundle,
  env,
  file,
}: {
  bundle: CoaBundle;
  env: Env;
  file: Uint8Array | undefined;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [bytes, setBytes] = useState<Uint8Array>();
  const [problem, setProblem] = useState<"noFile" | "mismatch">();
  const href = `${env.base}/public/v1/coas/${bundle.record.coaId}/file`;
  const show = async () => {
    setOpen(true);
    if (file) {
      setBytes(file);
      return;
    }
    const got = await recordedFile(env, bundle);
    if ("bytes" in got) setBytes(got.bytes);
    else setProblem(got.problem);
  };
  return (
    <section>
      <h2>{t.document.title}</h2>
      <p>
        {!open && (
          <button type="button" onClick={() => void show()}>
            {t.document.view}
          </button>
        )}{" "}
        <a href={href} download={bundle.record.file.name} rel="noopener noreferrer">
          {t.document.download}
        </a>{" "}
        ({bundle.record.file.name})
      </p>
      {problem && <p className="warn">{t.document[problem]}</p>}
      {bytes && (
        <Suspense fallback={<p className="stage">{t.document.loading}</p>}>
          <PdfViewer bytes={bytes} />
        </Suspense>
      )}
    </section>
  );
}

function Limits() {
  const { t } = useT();
  return (
    <section className="limits">
      <h2>{t.limits.title}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t.limits.proves}</th>
            <th scope="col">{t.limits.doesNot}</th>
          </tr>
        </thead>
        <tbody>
          {t.limits.pairs.map(([yes, no]) => (
            <tr key={yes}>
              <td>{yes}</td>
              <td>{no}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function CheckList({ checks }: { checks: Check[] }) {
  const { t } = useT();
  return (
    <ul className="checks">
      {checks.map((c) => (
        <li key={c.id} className={`o-${c.outcome}`}>
          <code>{c.id}</code>: {t.technical.outcome[c.outcome]}
          {c.detail ? ` (${c.detail})` : ""}
        </li>
      ))}
    </ul>
  );
}

function Technical({
  result,
  bundle,
  env,
  target,
}: {
  result: VerificationResult;
  bundle: CoaBundle | undefined;
  env: Env;
  target: string;
}) {
  const { t } = useT();
  const bundleUrl = useMemo(
    () =>
      bundle
        ? URL.createObjectURL(
            new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }),
          )
        : undefined,
    [bundle],
  );
  useEffect(() => () => (bundleUrl ? URL.revokeObjectURL(bundleUrl) : undefined), [bundleUrl]);
  const anchor = bundle?.anchor;
  const explorer = anchor ? env.config.explorers?.[String(anchor.chainId)] : undefined;
  const rpc = Object.values(env.config.rpc)[0] ?? [];
  return (
    <details className="technical">
      <summary>{t.technical.title}</summary>
      <h3>{t.technical.core}</h3>
      <CheckList checks={result.core} />
      <h3>{t.technical.extended}</h3>
      <CheckList checks={result.extended} />
      <dl>
        {result.recordHash && (
          <>
            <dt>{t.technical.recordHash}</dt>
            <dd>
              <code>{result.recordHash}</code>
            </dd>
          </>
        )}
        {bundle && (
          <>
            <dt>{t.technical.registry}</dt>
            <dd>
              <code>
                {bundle.record.issuer.registry} (chain {bundle.record.issuer.chainId})
              </code>
            </dd>
            <dt>{t.technical.issuer}</dt>
            <dd>
              <code>{bundle.record.issuer.issuerId}</code>
            </dd>
          </>
        )}
        {anchor && (
          <>
            <dt>{t.technical.transaction}</dt>
            <dd>
              {explorer ? (
                <a href={`${explorer}${anchor.txHash}`} rel="noopener noreferrer" target="_blank">
                  <code>{anchor.txHash}</code>
                </a>
              ) : (
                <code>{anchor.txHash}</code>
              )}
            </dd>
          </>
        )}
      </dl>
      {bundleUrl && (
        <p>
          <a href={bundleUrl} download="coa-bundle.json">
            {t.technical.bundle}
          </a>
        </p>
      )}
      <p>{t.technical.cli}</p>
      <pre>
        <code>{`coa-verify ${target} ${rpc.map((u) => `--rpc ${u}`).join(" ")}`}</code>
      </pre>
    </details>
  );
}

/** The corrected COA's link, for a superseded one: looked up by the successor's record hash. */
export function useSuccessor(env: Env, successor: string | undefined): string | undefined {
  const [link, setLink] = useState<string>();
  useEffect(() => {
    if (successor === undefined) return;
    let live = true;
    env
      .fetchBytes(`${env.base}/public/v1/coas/by-record/${successor}`)
      .then((r) => {
        if (!live || r.status !== 200) return;
        const b = JSON.parse(new TextDecoder().decode(r.bytes)) as { record?: { coaId?: string } };
        if (b.record?.coaId) setLink(`/v/${b.record.coaId}`);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [env, successor]);
  return link;
}
