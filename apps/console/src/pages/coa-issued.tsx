// An approved COA (spec 9.1): frozen, recording or recorded on the blockchain. Its link and QR
// artwork, a print sheet, the PDF and the proof bundle, and the record as the verifier shows it.
import type { CoaRecord } from "@vcoa/core";
import type { Api } from "../api.ts";
import { getPath, type Obj } from "../coa-draft.ts";
import { REVOCATION_LABELS, when } from "../labels.ts";
import type { Me } from "../session.tsx";
import { Hash, Link, Page, StateBadge } from "../ui.tsx";
import { Preview, previewable } from "./coa-editor.tsx";
import type { CoaView } from "./coas.tsx";

const PROGRESS: Record<string, string> = {
  approved: "Approved and waiting to be recorded on the blockchain. This takes a minute or so.",
  recorded: "Recorded on the blockchain. It becomes final once the chain finalizes its block.",
  finalized: "Recorded on the blockchain and final.",
  superseded: "Replaced by a corrected COA. The verifier links readers to the correction.",
  revoked: "Withdrawn by the lab. The verifier shows it as withdrawn, with the reason.",
  unpublished: "Unpublished: the record stays on the blockchain, but the lab no longer serves it.",
};

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export function CoaIssued({
  coa,
  onReload,
}: {
  api: Api;
  me: Me;
  coa: CoaView;
  onReload: () => void;
}) {
  const r = (coa.record ?? coa.draft ?? {}) as Obj;
  const number = str(getPath(r, "report.number")) || coa.coaId;
  const base = `/api/v1/coas/${coa.coaId}`;
  const product = str(getPath(r, "sample.name"));
  const lot = str(getPath(r, "sample.batch.number")) || str(getPath(r, "sample.tracking.id"));
  return (
    <Page
      title={`COA ${number}`}
      actions={
        <button type="button" className="secondary small" onClick={onReload}>
          Refresh
        </button>
      }
    >
      <p className="status-line">
        <StateBadge state={coa.state} /> {PROGRESS[coa.state] ?? ""}
      </p>
      {coa.revocation && (
        <p className="panel">
          Withdrawn:{" "}
          {REVOCATION_LABELS[coa.revocation.reasonCode as keyof typeof REVOCATION_LABELS] ??
            coa.revocation.reasonCode}
          . {coa.revocation.reason}
        </p>
      )}
      <div className="columns">
        <section>
          <h2>Share and print</h2>
          <p>
            Verification link: <a href={coa.link}>{coa.link}</a>
          </p>
          <div className="qr-block">
            <img src={`${base}/qr.svg`} alt={`QR code for ${coa.link}`} width={160} height={160} />
            <ul className="plain">
              <li>
                <a href={`${base}/qr.png`} download={`qr-${number}.png`}>
                  QR code for print (PNG, 1024 px)
                </a>
              </li>
              <li>
                <a href={`${base}/qr.svg`} download={`qr-${number}.svg`}>
                  QR code as a vector (SVG)
                </a>
              </li>
              <li>
                <button type="button" className="link" onClick={() => print()}>
                  Print a sheet with the QR code
                </button>
              </li>
            </ul>
          </div>
        </section>
        <section>
          <h2>Files</h2>
          <ul className="plain">
            <li>
              <a href={`${base}/file`} download={coa.file?.name ?? `${number}.pdf`}>
                The COA (PDF)
              </a>{" "}
              {coa.file && (
                <span className="muted">
                  fingerprint <Hash value={coa.file.sha256} />
                </span>
              )}
            </li>
            <li>
              <a href={`${base}/bundle`} download={`${number}-proof.json`}>
                The proof bundle (JSON)
              </a>{" "}
              <span className="muted">for checking the COA without this lab's site</span>
            </li>
          </ul>
          <h2>On the blockchain</h2>
          <dl className="facts">
            <dt>Record hash</dt>
            <dd>
              <Hash value={coa.recordHash} />
            </dd>
            {coa.batchRef && (
              <>
                <dt>Batch reference</dt>
                <dd>
                  <Hash value={coa.batchRef} />
                </dd>
              </>
            )}
            {coa.approvedAt && (
              <>
                <dt>Approved</dt>
                <dd>{when(coa.approvedAt)}</dd>
              </>
            )}
            {coa.intakeId && (
              <>
                <dt>Intake</dt>
                <dd>
                  <Link href={`/intakes/${coa.intakeId}`}>The sample's intake</Link>
                </dd>
              </>
            )}
            {coa.supersedesCoaId && (
              <>
                <dt>Corrects</dt>
                <dd>
                  <Link href={`/coas/${coa.supersedesCoaId}`}>The COA it replaces</Link>
                </dd>
              </>
            )}
          </dl>
        </section>
      </div>
      <h2>As readers see it</h2>
      <Preview
        record={coa.record ? (coa.record as unknown as CoaRecord) : previewable(r)}
        note="As readers see it in the verifier."
      />
      <details className="technical">
        <summary>The record as recorded</summary>
        <pre>{JSON.stringify(r, null, 2)}</pre>
      </details>

      {/* Shown only when printed: the QR code large, with what it is for. */}
      <div className="print-sheet" aria-hidden="true">
        <p className="print-lab">{str(getPath(r, "lab.name"))}</p>
        <p className="print-product">{product}</p>
        {lot && <p>Lot {lot}</p>}
        <p>Report {number}</p>
        <img src={`${base}/qr.svg`} alt="" width={320} height={320} />
        <p>Scan to verify this certificate of analysis</p>
        <p className="print-link">{coa.link}</p>
      </div>
    </Page>
  );
}
