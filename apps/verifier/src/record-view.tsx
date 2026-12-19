// What a COA says, as the verifier shows it (spec 9.4, sections 3 and 4): the product to match
// against the label, and the results. The lab console imports these same components for its
// preview, so a lab sees a draft exactly as a reader will (plan P6.3).
import type { CoaRecord } from "@vcoa/core";
import { useT } from "./i18n.ts";

export function Match({
  record,
  acks = [],
  ackFailed = false,
}: {
  record: CoaRecord;
  /** Brands that say, on-chain, that this COA is for their lot and product (14.2). */
  acks?: { name: string; lot: string; product: string }[];
  /** An acknowledgment was served that is not one the brand recorded. */
  ackFailed?: boolean;
}) {
  const { t } = useT();
  const s = record.sample;
  // The lab's own words are marked with the language it says they are in (WCAG 3.1.2).
  const lang = record.report.language;
  return (
    <section className="match">
      <h2>{t.match.title}</h2>
      <p className="callout">{t.match.warning}</p>
      {acks.map((a) => (
        <p className="note" key={`${a.name}${a.lot}${a.product}`}>
          {t.match.acknowledged(a.name, a.lot, a.product)}
        </p>
      ))}
      {ackFailed && <p className="warn">{t.match.ackFailed}</p>}
      <dl>
        <dt>{t.match.product}</dt>
        <dd className="big" lang={lang}>
          {s.name}
        </dd>
        {s.batch?.number && (
          <>
            <dt>{t.match.batch}</dt>
            <dd className="big" lang={lang}>
              {s.batch.number}
            </dd>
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
        <dd>{t.results.matrices[s.matrix] ?? s.matrix}</dd>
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

export function Results({ record, now }: { record: CoaRecord; now: number }) {
  const { t } = useT();
  const r = record.report;
  const expired =
    r.expiresOn !== undefined && r.expiresOn < new Date(now * 1000).toISOString().slice(0, 10);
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
                <dt>{t.results.values[k] ?? k}</dt>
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
            {t.results.panels[p.code] ?? p.code}:{" "}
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
          {t.results.revision} {r.revision}. {t.results.reasonCorrected}:{" "}
          <span lang={r.language}>{r.supersedes.reason}</span>
        </p>
      )}
    </section>
  );
}

/** A COA's record as the verifier's result page shows it, for the console's preview. */
export function RecordPreview({ record, now }: { record: CoaRecord; now: number }) {
  return (
    <>
      <Match record={record} />
      <Results record={record} now={now} />
    </>
  );
}
