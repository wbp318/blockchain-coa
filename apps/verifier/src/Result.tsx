// The result page (spec 9.4, sections 1 to 8; plan P5.3). The verdict shows as soon as the core
// checks finish; extended results fill in beside it, and a failed or warning one is shown as a
// warning, never left out. Everything from the COA is untrusted input and is rendered as text.
import type { Check, CoaBundle, HistoryEntry, VerificationResult } from "@vcoa/core";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { type Strings, useT } from "./i18n.ts";
import { Match, Results } from "./record-view.tsx";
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

/** Whether the result page shows the COA's details, and the warnings beside the verdict. */
function shown(progress: Progress) {
  const result = progress.full ?? progress.core;
  const details =
    result !== undefined &&
    SHOWS_DETAILS.has(result.verdict) &&
    progress.bundle?.record !== undefined;
  // A record not yet final is valid, with a note beside its recording time (spec 8.6) rather than
  // a warning: on Base that is every record's first 20 minutes or so.
  const noted = (c: Check) => details && c.id === "chain.finality" && c.outcome === "warn";
  const warnings = (progress.full?.extended ?? []).filter(
    (c) => (c.outcome === "fail" || c.outcome === "warn") && !noted(c),
  );
  return { result, details, warnings };
}

/** The page's title while it checks, then the verdict's (WCAG 2.4.2). */
export const verdictTitle = (t: Strings, progress: Progress) => {
  const result = progress.full ?? progress.core;
  return result ? t.verdict[result.verdict][0] : t.verify.checking;
};

/**
 * What a screen reader hears (WCAG 4.1.3): that the check started, then the verdict, then how many
 * warnings. Always rendered, empty until there is something to say, so the regions exist before
 * their text changes; the verdict and the warnings are separate so the second does not repeat
 * the first.
 */
export function Status({ progress }: { progress: Progress | undefined }) {
  const { t } = useT();
  const s = progress && shown(progress);
  const verdict = s?.result
    ? t.verdict[s.result.verdict].join(". ")
    : progress
      ? t.verify.checking
      : "";
  return (
    <>
      <p role="status" className="visually-hidden">
        {verdict}
      </p>
      <p role="status" className="visually-hidden">
        {s && s.warnings.length > 0 ? t.warningCount(s.warnings.length) : ""}
      </p>
    </>
  );
}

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
  const { result, details, warnings } = shown(progress);
  if (result === undefined) {
    return (
      <section className="verdict pending">
        <p className="stage">{t.stage[progress.stage === "done" ? "checking" : progress.stage]}</p>
      </section>
    );
  }
  const bundle = progress.bundle;
  return (
    <>
      <Verdict result={result} progress={progress} warnings={warnings} env={env} />
      {details && bundle && <WhoWhen bundle={bundle} result={result} env={env} />}
      {details && bundle && <Match record={bundle.record} {...brandsSaying(result, env, t)} />}
      {details && bundle && <Results record={bundle.record} now={env.now()} />}
      {details && (
        <History
          result={progress.full}
          pending={progress.stage !== "done"}
          env={env}
          ownIssuer={progress.bundle?.record.issuer.issuerId}
        />
      )}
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
    <section className={`verdict v-${result.verdict.toLowerCase()}`}>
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
        <div className="warnings">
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

/** What brands say of this COA (14.2), for the match section: who, which lot, which product. */
function brandsSaying(result: VerificationResult, env: Env, t: Strings) {
  const c = result.extended.find((x) => x.id === "brand.ack");
  const acks =
    c?.outcome === "pass"
      ? ((c.values?.["acks"] ?? []) as { brand: number; lot: string; product: string }[]).map(
          (a) => ({
            name:
              env.config.brands?.find((b) => b.issuer.issuerId === a.brand)?.name ??
              t.history.lab(a.brand),
            lot: a.lot,
            product: a.product,
          }),
        )
      : [];
  return { acks, ackFailed: c?.outcome === "fail" };
}

function WhoWhen({
  bundle,
  result,
  env,
}: {
  bundle: CoaBundle;
  result: VerificationResult;
  env: Env;
}) {
  const { t } = useT();
  const meta = bundle.issuerMetadata;
  const pendingFinal = result.extended.some(
    (c) => c.id === "chain.finality" && c.outcome === "warn",
  );
  // Sealed into Ethereum (spec 8.5): only when a seal proof checked out.
  const seal = result.extended.find((c) => c.id === "seal.inclusion" && c.outcome === "pass");
  const sealedAt = (seal?.values as { sealedAt?: number } | undefined)?.sealedAt;
  // The regulator's list of licensed labs (14.1), when this verifier reads one.
  const regulator = env.config.regulator;
  const licensed = result.extended.find((c) => c.id === "issuer.licensed");
  // Whether the lab's transparency report for the COA's month counts it (14.3).
  const counted = result.extended.find((c) => c.id === "transparency.counted");
  const month = (counted?.values?.["period"] as string | undefined) ?? "";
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
                        ({t.who.lookup})<NewTab t={t} />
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
                        ({t.who.lookup})<NewTab t={t} />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {regulator !== undefined && licensed !== undefined && licensed.outcome !== "skip" && (
          <>
            <dt>{regulator.name}</dt>
            <dd>
              {licensed.outcome === "pass" && t.who.licensed(regulator.name)}
              {licensed.outcome === "warn" && (
                <span className="warn">{t.who.notLicensed(regulator.name)}</span>
              )}
              {licensed.outcome === "fail" && (
                <span className="warn">{t.who.licensedFailed(regulator.name)}</span>
              )}
              <span className="note"> {t.who.licensedNote}</span>
            </dd>
          </>
        )}
        {counted !== undefined && counted.outcome !== "skip" && (
          <>
            <dt>{t.who.transparencyTitle}</dt>
            <dd>
              {counted.outcome === "pass" && t.who.transparency(month)}
              {counted.outcome === "warn" && counted.values?.["counted"] === false && (
                <span className="warn">{t.who.notCounted(month)}</span>
              )}
              {counted.outcome === "warn" && counted.values?.["counted"] === true && (
                <span className="warn">{t.who.countedAs(month)}</span>
              )}
              {counted.outcome === "fail" && (
                <span className="warn">{t.who.transparencyFailed}</span>
              )}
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
        {sealedAt !== undefined && (
          <>
            <dt>{t.who.sealed}</dt>
            <dd>
              {fromUnix(sealedAt)} <span className="note">{t.who.sealedNote}</span>
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function History({
  result,
  pending,
  env,
  ownIssuer,
}: {
  result: VerificationResult | undefined;
  pending: boolean;
  env: Env;
  ownIssuer: number | undefined;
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
  // Every record counts, whatever became of it (threat T6); the breakdown says what did.
  const parts = (["superseded", "revoked", "void"] as const).flatMap((s) => {
    const n = history.filter((h) => h.status === s).length;
    return n > 0 ? [t.history.counted[s](n)] : [];
  });
  const date = (unix: number) => day(new Date(unix * 1000).toISOString());
  // State mode (14.1): every lab's records for the batch, each with its lab.
  const state = env.config.state;
  // The state's own entry in the history is its list of the lot's parties, not a lab's records.
  const labOf = (id: number) =>
    state?.labs?.[String(id)] ??
    (state !== undefined && id === state.authority.issuerId ? state.name : t.history.lab(id));
  const labs = [
    ...new Set(
      history.flatMap((h) => (h.issuerId === undefined || h.kind === 4 ? [] : [h.issuerId])),
    ),
  ];
  // The lot authority's list of its parties (14.1): who recorded under the lot without being one.
  const parties = result.extended.find((c) => c.id === "batch.parties");
  const outsiders = ((parties?.values?.["outsiders"] as number[] | undefined) ?? []).map(labOf);
  const across = state !== undefined && labs.length > 0;
  return (
    <section>
      <h2>{t.history.title}</h2>
      {proof?.outcome === "skip" && <p>{t.history.noTracking}</p>}
      {proof?.outcome === "fail" && <p className="warn">{t.history.proofFailed}</p>}
      {proof?.outcome === "warn" && <p className="warn">{t.history.lostKey}</p>}
      {parties?.outcome === "fail" && <p className="warn">{t.history.partiesFailed}</p>}
      {parties?.outcome === "warn" && (
        <p className="warn">{t.history.partiesOutsiders(outsiders)}</p>
      )}
      {parties?.outcome === "pass" && state !== undefined && (
        <p className="note">{t.history.partiesAll(state.name)}</p>
      )}
      {history.length > 0 && (
        <>
          <p>
            {across
              ? t.history.acrossSummary(samples, coas, labs.length)
              : t.history.summary(samples, coas)}
            {parts.length > 0 ? ` ${t.history.breakdown(parts)}` : ""}
          </p>
          {across && (
            <>
              <ul className="labs">
                {labs.map((id) => {
                  const mine = history.filter((h) => h.issuerId === id);
                  return (
                    <li key={id}>
                      {labOf(id)}
                      {id === ownIssuer ? ` (${t.history.thisLab})` : ""}:{" "}
                      {t.history.labCounts(
                        mine.filter((h) => h.kind === 1).length,
                        mine.filter((h) => h.kind === 2).length,
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="note">{t.history.stateNote(state.name)}</p>
            </>
          )}
          <ol className="timeline">
            {[...history]
              .sort((a, b) => a.recordedAt - b.recordedAt)
              .map((h) => {
                const purpose = t.history.purpose[h.purpose];
                const status = (h.kind === 1 ? t.history.sampleStatus : t.history.status)[h.status];
                return (
                  <li key={h.recordHash} className={h.status === "void" ? "void" : ""}>
                    {date(h.recordedAt)} ·{" "}
                    {across && h.issuerId !== undefined ? `${labOf(h.issuerId)} · ` : ""}
                    {t.history.kind[h.kind] ?? `kind ${h.kind}`}
                    {purpose ? ` · ${purpose}` : ""}
                    {status ? ` · ${status}` : ""}
                    {h.recordHash === result.recordHash ? ` · ${t.history.thisOne}` : ""}
                    {h.party === false ? ` · ${t.history.notParty}` : ""}
                    {h.status === "void" && (
                      <span className="note">
                        {" "}
                        {t.history.voidNote(h.voidFrom === undefined ? "?" : date(h.voidFrom))}
                      </span>
                    )}
                  </li>
                );
              })}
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
  const download = useRef<HTMLAnchorElement>(null);
  const href = `${env.base}/public/v1/coas/${bundle.record.coaId}/file`;
  const show = async () => {
    // The button goes once pressed: focus moves to the link beside it, not to the page's start.
    download.current?.focus();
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
        <a ref={download} href={href} download={bundle.record.file.name} rel="noopener noreferrer">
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

/** Said, not shown: the link leaves this tab (an advisory technique for WCAG 3.2.5). */
const NewTab = ({ t }: { t: Strings }) => <span className="visually-hidden"> {t.newTab}</span>;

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
                  <NewTab t={t} />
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
