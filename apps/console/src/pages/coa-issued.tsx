// An approved COA (spec 9.1): frozen, recording or recorded on the blockchain. Its link and QR
// artwork, a print sheet, the PDF and the proof bundle, and the record as the verifier shows it.
import {
  type CoaRecord,
  getProfile,
  REVOCATION_REASON_CODES,
  SUPERSESSION_REASONS,
} from "@vcoa/core";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Api, ApiError } from "../api.ts";
import { evidenceOf, getPath, type Obj } from "../coa-draft.ts";
import { EVIDENCE_KIND_LABELS, REVOCATION_LABELS, SUPERSESSION_LABELS, when } from "../labels.ts";
import { can } from "../roles.ts";
import { navigate } from "../router.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Hash, Link, Page, StateBadge } from "../ui.tsx";
import { saveFrom } from "./audit.tsx";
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

/** Print the sheet of bale tags rather than the certificate's: a class on the page says which. */
function printBaleTags(): void {
  document.body.classList.add("print-bale-tags");
  window.addEventListener("afterprint", () => document.body.classList.remove("print-bale-tags"), {
    once: true,
  });
  print();
}

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export function CoaIssued({
  api,
  me,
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
  const evidence = evidenceOf(r);
  // A bale's tag carries a QR that leads to its page in the verifier (spec 6.4, 6.8).
  const bales = evidence.filter((e) => e.kind === "bale-record");
  const [packageError, setPackageError] = useState<unknown>();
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
      {coa.unpublishedAt && (
        <p className="panel">
          Unpublished {when(coa.unpublishedAt)}. The record stays on the blockchain, but the service
          no longer serves the PDF or its proof bundle, and the verification link says the COA is
          gone.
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
                  {coa.file.sourceSha256 && (
                    <>
                      , stamped by the service from an original with fingerprint{" "}
                      <Hash value={coa.file.sourceSha256} />
                    </>
                  )}
                </span>
              )}
            </li>
            <li>
              <a href={`${base}/bundle`} download={`${number}-proof.json`}>
                The proof bundle (JSON)
              </a>{" "}
              <span className="muted">for checking the COA without this lab's site</span>
            </li>
            {can(me.roles, "audit") && (
              <li>
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    saveFrom("/api/v1/audit-packages", `audit-${number}.zip`, {
                      coaId: coa.coaId,
                    }).catch(setPackageError)
                  }
                >
                  The audit package (zip)
                </button>{" "}
                <span className="muted">
                  with its intake, evidence, and audit log, for an auditor
                </span>
                <ErrorNote error={packageError} />
              </li>
            )}
          </ul>
          {evidence.length > 0 && (
            <>
              <h2>Evidence</h2>
              <ul className="plain" aria-label="Evidence">
                {evidence.map((e) => (
                  <li key={e.leaf}>
                    <Link href={`/evidence/${e.leaf}`}>
                      {e.label ?? EVIDENCE_KIND_LABELS[e.kind] ?? e.kind}
                    </Link>{" "}
                    <span className="muted">
                      {(EVIDENCE_KIND_LABELS[e.kind] ?? e.kind).toLowerCase()}, leaf{" "}
                      <Hash value={e.leaf} />
                    </span>
                    {e.kind === "bale-record" && (
                      <>
                        {" "}
                        <a
                          href={`${base}/evidence/${e.leaf}/qr.png`}
                          aria-label={`Bale tag QR for ${e.label ?? e.leaf.slice(0, 12)} (PNG)`}
                          download={`qr-${e.label ?? e.leaf.slice(0, 12)}.png`}
                        >
                          Bale tag QR (PNG)
                        </a>
                        {" · "}
                        <a
                          href={`${base}/evidence/${e.leaf}/qr.svg`}
                          aria-label={`Bale tag QR for ${e.label ?? e.leaf.slice(0, 12)} as a vector (SVG)`}
                          download={`qr-${e.label ?? e.leaf.slice(0, 12)}.svg`}
                        >
                          (SVG)
                        </a>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {bales.length > 0 && (
                <p>
                  <button type="button" className="link" onClick={() => printBaleTags()}>
                    Print a sheet of the {bales.length} bale tag QR codes
                  </button>{" "}
                  <span className="muted">
                    each leads to that bale's page in the verifier, which checks it against this COA
                  </span>
                </p>
              )}
            </>
          )}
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
      {can(me.roles, "coa:publish") && (correctable(coa) || unpublishable(coa)) && (
        <IssuedActions api={api} me={me} coa={coa} onChanged={onReload} />
      )}
      <h2>As readers see it</h2>
      <Preview
        record={coa.record ? (coa.record as unknown as CoaRecord) : previewable(r)}
        note="As readers see it in the verifier."
      />
      <details className="technical">
        <summary>The record as recorded</summary>
        <pre>{JSON.stringify(r, null, 2)}</pre>
      </details>

      {/* Shown only when the bale tags are printed: each bale's QR code and its tag. */}
      <div className="print-tags" aria-hidden="true">
        <p className="print-lab">{str(getPath(r, "lab.name"))}</p>
        <ul>
          {bales.map((e) => (
            <li key={e.leaf}>
              <img src={`${base}/evidence/${e.leaf}/qr.svg`} alt="" width={160} height={160} />
              <p>{e.label ?? e.leaf.slice(0, 12)}</p>
            </li>
          ))}
        </ul>
      </div>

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

// ---------------------------------------------------------------- correct, withdraw, unpublish

/** A COA that can still be corrected or withdrawn: issued, and neither replaced nor withdrawn. */
const correctable = (coa: CoaView) => coa.state === "approved" || coa.state === "recorded";

/** A COA whose file and bundle the service still serves (spec 9.8; the API's unpublish route). */
const unpublishable = (coa: CoaView) =>
  coa.unpublishedAt === null &&
  ["approved", "recorded", "superseded", "revoked"].includes(coa.state);

type Action = "correct" | "withdraw" | "unpublish";

/**
 * Correcting a COA starts a new draft that supersedes it (spec 6.3); withdrawing revokes it on the
 * blockchain with a reason (7.4); unpublishing stops the service serving its file and bundle, while
 * the record stays on the chain (9.8). Each needs a fresh code, and the profile may require a
 * regulator's authorization for a correction or forbid correcting results.
 */
function IssuedActions({
  api,
  me,
  coa,
  onChanged,
}: {
  api: Api;
  me: Me;
  coa: CoaView;
  onChanged: () => void;
}) {
  const profile = getProfile(me.org.profile);
  const run = useStepUp();
  const [open, setOpen] = useState<Action>();
  // Cancel gives focus back to the button that opened the form, not just the first of those
  // that come back in its place (WCAG 2.4.3).
  const correctButton = useRef<HTMLButtonElement>(null);
  const withdrawButton = useRef<HTMLButtonElement>(null);
  const unpublishButton = useRef<HTMLButtonElement>(null);
  const [back, setBack] = useState<Action>();
  useEffect(() => {
    if (open !== undefined || back === undefined) return;
    const button = { correct: correctButton, withdraw: withdrawButton, unpublish: unpublishButton };
    button[back].current?.focus();
    setBack(undefined);
  }, [open, back]);
  const cancel = () => {
    setBack(open);
    setOpen(undefined);
  };
  const [reasonCode, setReasonCode] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const needsAuthorization =
    profile.supersessionAuthorization === "always" ||
    (profile.supersessionAuthorization === "when-results-change" &&
      reasonCode === "result-correction");
  const forbidden = reasonCode === "result-correction" && !profile.resultCorrectionAllowed;

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      if (e instanceof Cancelled) return;
      // A correction already started: go to it rather than start another.
      if (e instanceof ApiError && e.status === 409 && typeof e.body["coaId"] === "string") {
        navigate(`/coas/${e.body["coaId"]}`);
        return;
      }
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const correct = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: Obj = { reasonCode, reason: String(f.get("reason") ?? "").trim() };
    if (needsAuthorization) {
      body["authorization"] = {
        authority: String(f.get("authority") ?? "").trim(),
        reference: String(f.get("reference") ?? "").trim(),
        date: String(f.get("date") ?? ""),
      };
    }
    void act(async () => {
      const next = await run(() => api.post<CoaView>(`/api/v1/coas/${coa.coaId}/supersede`, body));
      navigate(`/coas/${next.coaId}`);
    });
  };

  const withdraw = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act(async () => {
      await run(() =>
        api.post(`/api/v1/coas/${coa.coaId}/revoke`, {
          reasonCode: Number(f.get("reasonCode")),
          reason: String(f.get("reason") ?? "").trim(),
        }),
      );
      setOpen(undefined);
      onChanged();
    });
  };

  const unpublish = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act(async () => {
      await run(() =>
        api.post(`/api/v1/coas/${coa.coaId}/unpublish`, {
          reason: String(f.get("reason") ?? "").trim(),
        }),
      );
      setOpen(undefined);
      onChanged();
    });
  };

  if (open === undefined) {
    return (
      <div className="buttons actions-row">
        {correctable(coa) && (
          <>
            <button
              ref={correctButton}
              type="button"
              className="secondary"
              onClick={() => setOpen("correct")}
            >
              Correct this COA…
            </button>
            <button
              ref={withdrawButton}
              type="button"
              className="danger secondary"
              onClick={() => setOpen("withdraw")}
            >
              Withdraw this COA…
            </button>
          </>
        )}
        {unpublishable(coa) && (
          <button
            ref={unpublishButton}
            type="button"
            className="secondary"
            onClick={() => setOpen("unpublish")}
          >
            Unpublish this COA…
          </button>
        )}
      </div>
    );
  }
  if (open === "unpublish") {
    return (
      <form className="panel" onSubmit={unpublish}>
        <h2>Unpublish this COA</h2>
        <p className="hint">
          The service stops serving the PDF and its proof bundle, and the verification link says the
          COA is gone. The record stays on the blockchain, and anyone who already has the PDF or the
          bundle can still check it. This does not withdraw the COA: withdraw it first if it should
          not be relied on. It cannot be undone.
        </p>
        <label htmlFor="unp-reason">Why</label>
        <textarea id="unp-reason" name="reason" rows={2} required />
        <ErrorNote error={error} />
        <div className="buttons">
          <button type="submit" className="danger" disabled={busy}>
            {busy ? "Unpublishing…" : "Unpublish the COA"}
          </button>
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  if (open === "correct") {
    return (
      <form className="panel" onSubmit={correct}>
        <h2>Correct this COA</h2>
        <p className="hint">
          This starts a corrected COA, filled in from this one, for you to edit and send for
          approval. Once the correction is approved, the verifier shows this COA as replaced and
          sends readers to the correction. This COA itself never changes.
        </p>
        <label htmlFor="sup-reasonCode">What kind of correction</label>
        <select
          id="sup-reasonCode"
          required
          value={reasonCode}
          onChange={(e) => setReasonCode(e.currentTarget.value)}
        >
          <option value="" disabled>
            Choose…
          </option>
          {SUPERSESSION_REASONS.map((r) => (
            <option key={r} value={r}>
              {SUPERSESSION_LABELS[r]}
            </option>
          ))}
        </select>
        {forbidden && (
          <p className="problem">
            The {profile.name} profile does not allow correcting results. Withdraw this COA and
            issue a new one instead.
          </p>
        )}
        <label htmlFor="sup-reason">What is being corrected, and why</label>
        <textarea id="sup-reason" name="reason" rows={2} required />
        {needsAuthorization && (
          <fieldset className="checks">
            <legend>The regulator's authorization</legend>
            <p className="hint">The {profile.name} profile requires it for this correction.</p>
            <label htmlFor="sup-authority">Authority</label>
            <input id="sup-authority" name="authority" required />
            <label htmlFor="sup-reference">Reference</label>
            <input id="sup-reference" name="reference" required />
            <label htmlFor="sup-date">Date</label>
            <input id="sup-date" name="date" type="date" required />
          </fieldset>
        )}
        <ErrorNote error={error} />
        <div className="buttons">
          <button type="submit" disabled={busy || forbidden}>
            {busy ? "Starting…" : "Start the correction"}
          </button>
          <button type="button" className="secondary" onClick={cancel}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  return (
    <form className="panel" onSubmit={withdraw}>
      <h2>Withdraw this COA</h2>
      <p className="hint">
        The withdrawal is recorded on the blockchain with your reason, and the verifier shows the
        COA as withdrawn. This cannot be undone.
      </p>
      <label htmlFor="rev-reasonCode">Reason</label>
      <select id="rev-reasonCode" name="reasonCode" required defaultValue="">
        <option value="" disabled>
          Choose…
        </option>
        {REVOCATION_REASON_CODES.map((c) => (
          <option key={c} value={c}>
            {REVOCATION_LABELS[c]}
          </option>
        ))}
      </select>
      <label htmlFor="rev-reason">Explanation</label>
      <textarea id="rev-reason" name="reason" rows={2} required />
      <ErrorNote error={error} />
      <div className="buttons">
        <button type="submit" className="danger" disabled={busy}>
          {busy ? "Withdrawing…" : "Withdraw the COA"}
        </button>
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
