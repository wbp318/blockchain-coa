// Intakes (spec 9.1): the list with search, the new-intake form driven by the organization's
// jurisdiction profile, and the detail page with the record, its progress onto the chain, the COAs
// that name it, and revocation with a reason.
import {
  getProfile,
  type JurisdictionProfile,
  MATRICES,
  PANEL_CODES,
  PURPOSES,
  REVOCATION_REASON_CODES,
} from "@vcoa/core";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { type Api, ApiError } from "../api.ts";
import { blankIntake, type IntakeForm, intakeBody, intakeProblems } from "../intake-form.ts";
import {
  localNow,
  MATRIX_LABELS,
  PANEL_LABELS,
  PARTY_LABELS,
  PURPOSE_LABELS,
  REVOCATION_LABELS,
  SCHEME_LABELS,
  when,
} from "../labels.ts";
import { can } from "../roles.ts";
import { navigate } from "../router.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Hash, Link, Page, Shown, StateBadge, useLoad } from "../ui.tsx";

interface IntakeRow {
  intakeId: string;
  labSampleId: string;
  name: string | null;
  trackingId: string | null;
  purpose: string;
  receivedAt: string;
  state: string;
}

interface ChainOp {
  op: string;
  state: string;
  txHash: string | null;
  blockNumber: number | null;
  error: string | null;
  createdAt: string;
}

interface IntakeDetailData {
  intakeId: string;
  state: string;
  recordHash: string;
  batchRef: string | null;
  record: {
    receivedAt: string;
    purpose: string;
    sample: {
      labSampleId: string;
      matrix: string;
      name?: string;
      tracking?: { scheme: string; jurisdiction: string; id: string; samplePackageId?: string };
      batch?: { number?: string };
      collectedAt?: string;
      collectedBy?: string;
      containerCount?: number;
      condition?: string;
      conditionNotes?: string;
    };
    parties?: { role: string; name: string; license?: string }[];
    requestedPanels?: string[];
  };
  revocation: { reasonCode: number; reason: string; at?: string } | null;
  createdBy: string;
  createdAt: string;
  chain: ChainOp[];
  coas: { coaId: string; state: string }[];
}

const STATES = ["queued", "recorded", "finalized", "revoked", "failed"] as const;

// ---------------------------------------------------------------- list

export function IntakeList({ api, me }: { api: Api; me: Me }) {
  const [filters, setFilters] = useState({ q: "", state: "", purpose: "" });
  const [more, setMore] = useState<{ items: IntakeRow[]; next?: string }>({ items: [] });
  const query = (cursor?: string) => {
    const p = new URLSearchParams();
    if (filters.q.trim()) p.set("q", filters.q.trim());
    if (filters.state) p.set("state", filters.state);
    if (filters.purpose) p.set("purpose", filters.purpose);
    if (cursor) p.set("cursor", cursor);
    return `/api/v1/intakes?${p}`;
  };
  const first = useLoad(async () => {
    const r = await api.get<{ items: IntakeRow[]; next?: string }>(query());
    setMore({ items: [] });
    return r;
  }, [filters.q, filters.state, filters.purpose]);
  const items = [...(first.data?.items ?? []), ...more.items];
  const next = more.next ?? (more.items.length === 0 ? first.data?.next : undefined);
  const loadMore = async () => {
    if (!next) return;
    const r = await api.get<{ items: IntakeRow[]; next?: string }>(query(next));
    setMore((m) => ({ items: [...m.items, ...r.items], ...(r.next ? { next: r.next } : {}) }));
  };

  return (
    <Page
      title="Intakes"
      actions={
        can(me.roles, "intake:write") && (
          <Link className="button" href="/intakes/new">
            New intake
          </Link>
        )
      }
    >
      <p className="lead">
        Each sample the lab receives, recorded on the blockchain before any result exists.
      </p>
      <search>
        <form className="filters" onSubmit={(e) => e.preventDefault()}>
          <div>
            <label htmlFor="q">Search</label>
            <input
              id="q"
              type="search"
              placeholder="Lab sample ID, product, or tracking ID"
              defaultValue={filters.q}
              onChange={(e) => {
                const q = e.currentTarget.value;
                setFilters((f) => ({ ...f, q }));
              }}
            />
          </div>
          <div>
            <label htmlFor="state">State</label>
            <select
              id="state"
              value={filters.state}
              onChange={(e) => setFilters((f) => ({ ...f, state: e.currentTarget.value }))}
            >
              <option value="">Any</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {s === "queued" ? "Recording" : s[0]?.toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="purpose">Purpose</label>
            <select
              id="purpose"
              value={filters.purpose}
              onChange={(e) => setFilters((f) => ({ ...f, purpose: e.currentTarget.value }))}
            >
              <option value="">Any</option>
              {PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {PURPOSE_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
        </form>
      </search>
      <ErrorNote error={first.error} />
      <Shown loading={first.loading} count={items.length} noun={["intake", "intakes"]} />
      {first.loading && items.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="empty">
          {filters.q || filters.state || filters.purpose
            ? "No intakes match."
            : "No intakes yet. Record each sample when it arrives."}
        </p>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">Lab sample ID</th>
              <th scope="col">Product</th>
              <th scope="col">Tracking ID</th>
              <th scope="col">Purpose</th>
              <th scope="col">Received</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.intakeId}>
                <td>
                  <Link href={`/intakes/${r.intakeId}`}>{r.labSampleId}</Link>
                </td>
                <td>{r.name ?? ""}</td>
                <td>{r.trackingId ?? ""}</td>
                <td>{PURPOSE_LABELS[r.purpose as keyof typeof PURPOSE_LABELS] ?? r.purpose}</td>
                <td>{when(r.receivedAt)}</td>
                <td>
                  <StateBadge state={r.state} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next && (
        <button type="button" className="secondary" onClick={loadMore}>
          Show more
        </button>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- new

function Field({
  id,
  label,
  hint,
  problem,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  problem?: string | undefined;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`field${problem ? " has-problem" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required ? "" : <span className="optional"> (optional)</span>}
      </label>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {children}
      {problem && (
        <p className="problem" id={`${id}-problem`}>
          {problem}
        </p>
      )}
    </div>
  );
}

/** Field-level messages from the API's 400 (schema) and 422 (profile) answers. */
function serverProblems(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const issues = error.body["issues"];
  const errors = error.body["errors"];
  const out: string[] = [];
  if (Array.isArray(issues)) out.push(...issues.map(String));
  if (Array.isArray(errors)) {
    for (const e of errors as { path?: string; message?: string }[]) {
      out.push(`${e.path ?? ""}: ${e.message ?? ""}`);
    }
  }
  return out;
}

export function NewIntake({ api, me }: { api: Api; me: Me }) {
  const profile: JurisdictionProfile = useMemo(() => getProfile(me.org.profile), [me.org.profile]);
  const [form, setForm] = useState<IntakeForm>(() => blankIntake(profile, localNow()));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  // One key per form: a double click or a retry after a lost answer records one intake.
  const [key] = useState(() => crypto.randomUUID());
  const problems = touched ? intakeProblems(profile, form) : new Map<string, string>();
  const set =
    <K extends keyof IntakeForm>(k: K) =>
    (v: IntakeForm[K]) =>
      setForm((f) => ({ ...f, [k]: v }));
  const tracking = profile.trackingSchemes;

  if (!can(me.roles, "intake:write")) {
    return (
      <Page title="New intake">
        <p>Recording intakes needs the sample receiver role.</p>
      </Page>
    );
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTouched(true);
    if (intakeProblems(profile, form).size > 0) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.post<{ intakeId: string }>("/api/v1/intakes", intakeBody(form), {
        idempotencyKey: key,
      });
      navigate(`/intakes/${r.intakeId}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="New intake">
      <p className="lead">
        Record the sample as it arrives, before any testing. It is committed to the blockchain
        within minutes, so anyone can later see it was received before its results existed.
      </p>
      <form className="record-form" onSubmit={submit} noValidate={false}>
        <fieldset>
          <legend>The sample</legend>
          <Field id="labSampleId" label="Lab sample ID" required>
            <input
              id="labSampleId"
              required
              value={form.labSampleId}
              onChange={(e) => set("labSampleId")(e.currentTarget.value)}
            />
          </Field>
          <Field id="name" label="Product name">
            <input
              id="name"
              value={form.name}
              onChange={(e) => set("name")(e.currentTarget.value)}
            />
          </Field>
          <Field id="matrix" label="Type of product" required>
            <select
              id="matrix"
              required
              value={form.matrix}
              onChange={(e) => set("matrix")(e.currentTarget.value as IntakeForm["matrix"])}
            >
              <option value="" disabled>
                Choose…
              </option>
              {MATRICES.map((m) => (
                <option key={m} value={m}>
                  {MATRIX_LABELS[m]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="purpose" label="Purpose of the test" required>
            <select
              id="purpose"
              value={form.purpose}
              onChange={(e) => set("purpose")(e.currentTarget.value as IntakeForm["purpose"])}
            >
              {PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {PURPOSE_LABELS[p]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="receivedAt"
            label="Received"
            hint="When the lab took custody of the sample."
            required
          >
            <input
              id="receivedAt"
              type="datetime-local"
              required
              value={form.receivedAt}
              onChange={(e) => set("receivedAt")(e.currentTarget.value)}
            />
          </Field>
        </fieldset>

        <fieldset>
          <legend>Tracking</legend>
          <p className="hint">
            The batch's identifier in the state's tracking system or the producer's lot number. It
            links every sample and COA for the batch; on the blockchain it appears only as an
            unreadable reference.
            {tracking.required ? ` The ${profile.name} profile requires it.` : ""}
          </p>
          <Field
            id="scheme"
            label="Scheme"
            problem={problems.get("scheme")}
            required={tracking.required}
          >
            <select
              id="scheme"
              value={form.scheme}
              aria-describedby={form.scheme === "" ? "no-tracking" : undefined}
              onChange={(e) => set("scheme")(e.currentTarget.value as IntakeForm["scheme"])}
            >
              {!tracking.required && <option value="">None</option>}
              {tracking.offered.map((s) => (
                <option key={s} value={s}>
                  {SCHEME_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
          {form.scheme === "" && (
            <p className="warning-note" id="no-tracking">
              {NO_TRACKING}
            </p>
          )}
          {form.scheme !== "" && (
            <>
              {!profile.jurisdiction && (
                <Field
                  id="jurisdiction"
                  label="Jurisdiction"
                  hint="Country and state, for example US-TX."
                  required
                >
                  <input
                    id="jurisdiction"
                    required
                    pattern="[A-Za-z]{2}(-[A-Za-z0-9]{1,3})?"
                    value={form.jurisdiction}
                    onChange={(e) => set("jurisdiction")(e.currentTarget.value)}
                  />
                </Field>
              )}
              <Field
                id="trackingId"
                label="Tracking ID"
                hint={tracking.idHint}
                problem={problems.get("trackingId")}
                required
              >
                <input
                  id="trackingId"
                  required
                  value={form.trackingId}
                  aria-invalid={problems.has("trackingId") || undefined}
                  aria-describedby={problems.has("trackingId") ? "trackingId-problem" : undefined}
                  onChange={(e) => set("trackingId")(e.currentTarget.value)}
                />
              </Field>
              <Field id="samplePackageId" label="Sample package ID">
                <input
                  id="samplePackageId"
                  value={form.samplePackageId}
                  onChange={(e) => set("samplePackageId")(e.currentTarget.value)}
                />
              </Field>
            </>
          )}
          <Field id="batchNumber" label="Batch or lot number as printed">
            <input
              id="batchNumber"
              value={form.batchNumber}
              onChange={(e) => set("batchNumber")(e.currentTarget.value)}
            />
          </Field>
        </fieldset>

        <fieldset>
          <legend>Collection and condition</legend>
          <Field id="collectedAt" label="Collected">
            <input
              id="collectedAt"
              type="datetime-local"
              value={form.collectedAt}
              onChange={(e) => set("collectedAt")(e.currentTarget.value)}
            />
          </Field>
          <Field id="collectedBy" label="Collected by">
            <select
              id="collectedBy"
              value={form.collectedBy}
              onChange={(e) =>
                set("collectedBy")(e.currentTarget.value as IntakeForm["collectedBy"])
              }
            >
              <option value="">Not stated</option>
              <option value="lab">The lab</option>
              <option value="client">The client</option>
              <option value="third-party">A third party</option>
            </select>
          </Field>
          <Field id="containerCount" label="Containers received">
            <input
              id="containerCount"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={form.containerCount}
              onChange={(e) => set("containerCount")(e.currentTarget.value)}
            />
          </Field>
          <Field id="condition" label="Condition on arrival">
            <select
              id="condition"
              value={form.condition}
              onChange={(e) => set("condition")(e.currentTarget.value as IntakeForm["condition"])}
            >
              <option value="">Not stated</option>
              <option value="accepted">Accepted</option>
              <option value="accepted-with-deviation">Accepted with a deviation</option>
              <option value="rejected">Rejected</option>
            </select>
          </Field>
          {form.condition !== "" && form.condition !== "accepted" && (
            <Field id="conditionNotes" label="Notes on the condition">
              <textarea
                id="conditionNotes"
                rows={2}
                value={form.conditionNotes}
                onChange={(e) => set("conditionNotes")(e.currentTarget.value)}
              />
            </Field>
          )}
        </fieldset>

        <fieldset>
          <legend>Client and tests</legend>
          <Field id="clientName" label="Client">
            <input
              id="clientName"
              value={form.clientName}
              onChange={(e) => set("clientName")(e.currentTarget.value)}
            />
          </Field>
          {form.clientName.trim() !== "" && (
            <Field id="clientLicense" label="Client's licence number">
              <input
                id="clientLicense"
                value={form.clientLicense}
                onChange={(e) => set("clientLicense")(e.currentTarget.value)}
              />
            </Field>
          )}
          <fieldset className="checks">
            <legend>
              Tests requested <span className="optional">(optional)</span>
            </legend>
            {PANEL_CODES.map((p) => (
              <label key={p} className="check">
                <input
                  type="checkbox"
                  checked={form.panels.includes(p)}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setForm((f) => ({
                      ...f,
                      panels: on ? [...f.panels, p] : f.panels.filter((x) => x !== p),
                    }));
                  }}
                />{" "}
                {PANEL_LABELS[p]}
              </label>
            ))}
          </fieldset>
        </fieldset>

        <ErrorNote error={error} />
        {serverProblems(error).length > 0 && (
          <ul className="problems">
            {serverProblems(error).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="buttons">
          <button type="submit" disabled={busy}>
            {busy ? "Recording…" : "Record intake"}
          </button>
          <Link className="button secondary" href="/intakes">
            Cancel
          </Link>
        </div>
      </form>
    </Page>
  );
}

// ---------------------------------------------------------------- detail

/** Spec 6.3, "Records with no tracking key" (plan P7.3). */
const NO_TRACKING =
  "Without a tracking ID, readers of this sample's COAs will see that its batch history is unavailable: they cannot tell how many samples and COAs the lab recorded for the batch.";

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === undefined || children === null || children === "") return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** An operation's progress onto the chain, in words. */
const OP_STATES: Record<string, string> = {
  queued: "Waiting",
  submitted: "Sent",
  confirmed: "Confirmed",
  finalized: "Final",
  failed: "Failed",
};

const PROGRESS: Record<string, string> = {
  queued: "Waiting to be recorded on the blockchain. This takes a minute or so.",
  recorded: "Recorded on the blockchain. It becomes final once the chain finalizes its block.",
  finalized: "Recorded on the blockchain and final.",
  revoked: "Withdrawn by the lab. It still counts in the batch's history, shown as withdrawn.",
  failed: "The blockchain refused this record. The service operator has been alerted.",
};

export function IntakeDetail({ api, me, id }: { api: Api; me: Me; id: string }) {
  const { data, error, loading, reload } = useLoad(
    () => api.get<IntakeDetailData>(`/api/v1/intakes/${id}`),
    [id],
  );
  if (loading && !data) return <p className="muted">Loading…</p>;
  if (!data) {
    return (
      <Page title="Intake">
        <ErrorNote error={error} />
        <p>
          <Link href="/intakes">Back to intakes</Link>
        </p>
      </Page>
    );
  }
  const r = data.record;
  const s = r.sample;
  return (
    <Page
      title={`Intake ${s.labSampleId}`}
      actions={
        <button type="button" className="secondary small" onClick={reload}>
          Refresh
        </button>
      }
    >
      <p className="status-line">
        <StateBadge state={data.state} /> {PROGRESS[data.state] ?? ""}
      </p>
      <div className="columns">
        <section>
          <h2>The sample</h2>
          <dl className="facts">
            <Row label="Lab sample ID">{s.labSampleId}</Row>
            <Row label="Product">{s.name}</Row>
            <Row label="Type">
              {MATRIX_LABELS[s.matrix as keyof typeof MATRIX_LABELS] ?? s.matrix}
            </Row>
            <Row label="Purpose">
              {PURPOSE_LABELS[r.purpose as keyof typeof PURPOSE_LABELS] ?? r.purpose}
            </Row>
            <Row label="Received">{when(r.receivedAt)}</Row>
            <Row label="Tracking">
              {s.tracking ? (
                `${SCHEME_LABELS[s.tracking.scheme as keyof typeof SCHEME_LABELS] ?? s.tracking.scheme} ${s.tracking.id} (${s.tracking.jurisdiction})`
              ) : (
                <>
                  None. <span className="muted">{NO_TRACKING}</span>
                </>
              )}
            </Row>
            <Row label="Sample package ID">{s.tracking?.samplePackageId}</Row>
            <Row label="Batch or lot number">{s.batch?.number}</Row>
            <Row label="Collected">{when(s.collectedAt)}</Row>
            <Row label="Collected by">{s.collectedBy}</Row>
            <Row label="Containers">{s.containerCount?.toString()}</Row>
            <Row label="Condition">{s.condition}</Row>
            <Row label="Condition notes">{s.conditionNotes}</Row>
            {(r.parties ?? []).map((p) => (
              <Row
                key={`${p.role}-${p.name}`}
                label={PARTY_LABELS[p.role as keyof typeof PARTY_LABELS] ?? p.role}
              >
                {p.license ? `${p.name} (${p.license})` : p.name}
              </Row>
            ))}
            <Row label="Tests requested">
              {(r.requestedPanels ?? [])
                .map((p) => PANEL_LABELS[p as keyof typeof PANEL_LABELS] ?? p)
                .join(", ")}
            </Row>
          </dl>
        </section>
        <section>
          <h2>COAs for this sample</h2>
          {can(me.roles, "coa:write") && data.state !== "revoked" && data.state !== "failed" && (
            <p>
              <Link className="button" href={`/coas/new?intake=${data.intakeId}`}>
                Publish a COA for this sample
              </Link>
            </p>
          )}
          {data.coas.length === 0 ? (
            <p className="muted">None yet.</p>
          ) : (
            <ul className="plain">
              {data.coas.map((c) => (
                <li key={c.coaId}>
                  <Link href={`/coas/${c.coaId}`}>{c.coaId}</Link> <StateBadge state={c.state} />
                </li>
              ))}
            </ul>
          )}
          {data.revocation && (
            <>
              <h2>Withdrawn</h2>
              <p>
                {REVOCATION_LABELS[data.revocation.reasonCode as keyof typeof REVOCATION_LABELS] ??
                  data.revocation.reasonCode}
                : {data.revocation.reason}
              </p>
            </>
          )}
          {can(me.roles, "coa:publish") &&
            (data.state === "recorded" ||
              data.state === "finalized" ||
              data.state === "queued") && <RevokeIntake api={api} id={id} onDone={reload} />}
        </section>
      </div>
      <section>
        <h2>On the blockchain</h2>
        <dl className="facts">
          <Row label="Record hash">
            <Hash value={data.recordHash} />
          </Row>
          <Row label="Batch reference">
            <Hash value={data.batchRef} />
          </Row>
        </dl>
        {data.chain.length > 0 && (
          <table className="list compact">
            <thead>
              <tr>
                <th scope="col">Operation</th>
                <th scope="col">State</th>
                <th scope="col">Transaction</th>
                <th scope="col">Block</th>
              </tr>
            </thead>
            <tbody>
              {data.chain.map((o) => (
                <tr key={`${o.op}-${o.createdAt}`}>
                  <td>{o.op === "record" ? "Record" : o.op === "revoke" ? "Withdraw" : o.op}</td>
                  <td>
                    {OP_STATES[o.state] ?? o.state}
                    {o.error ? ` (${o.error})` : ""}
                  </td>
                  <td>
                    <Hash value={o.txHash} />
                  </td>
                  <td>{o.blockNumber ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <details className="technical">
          <summary>The record as recorded</summary>
          <pre>{JSON.stringify(r, null, 2)}</pre>
        </details>
      </section>
    </Page>
  );
}

function RevokeIntake({ api, id, onDone }: { api: Api; id: string; onDone: () => void }) {
  const run = useStepUp();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <p>
        <button type="button" className="danger secondary" onClick={() => setOpen(true)}>
          Withdraw this intake…
        </button>
      </p>
    );
  }
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await run(() =>
        api.post(`/api/v1/intakes/${id}/revoke`, {
          reasonCode: Number(f.get("reasonCode")),
          reason: String(f.get("reason") ?? "").trim(),
        }),
      );
      setOpen(false);
      onDone();
    } catch (err) {
      if (!(err instanceof Cancelled)) setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel" onSubmit={submit}>
      <h2>Withdraw this intake</h2>
      <p className="hint">
        For an intake entered in error. It stays in the batch's history, shown as withdrawn, with
        your reason. This cannot be undone.
      </p>
      <label htmlFor="reasonCode">Reason</label>
      <select id="reasonCode" name="reasonCode" required defaultValue="">
        <option value="" disabled>
          Choose…
        </option>
        {REVOCATION_REASON_CODES.map((c) => (
          <option key={c} value={c}>
            {REVOCATION_LABELS[c]}
          </option>
        ))}
      </select>
      <label htmlFor="reason">Explanation</label>
      <textarea id="reason" name="reason" rows={2} required />
      <ErrorNote error={error} />
      <div className="buttons">
        <button type="submit" className="danger" disabled={busy}>
          {busy ? "Withdrawing…" : "Withdraw intake"}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
