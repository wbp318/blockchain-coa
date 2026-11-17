// The audit log (spec 9.1, 9.7; plan P6.8), for auditors and administrators: every action, newest
// first, filtered by what, who, subject, and time; whether the hash chain is intact; and an
// export, as CSV for a spreadsheet or JSON lines with every hash, which is itself recorded.
import { type FormEvent, useState } from "react";
import { type Api, ApiError } from "../api.ts";
import { when } from "../labels.ts";
import type { Me } from "../session.tsx";
import { ErrorNote, Link, Page, useLoad } from "../ui.tsx";
import { ACTIONS, who } from "./dashboard.tsx";

interface Entry {
  seq: number;
  at: string;
  actor: string;
  actorName: string | null;
  action: string;
  subject: string | null;
  data: Record<string, unknown>;
  hash: string;
}

interface Page_ {
  chain: { ok: true } | { ok: false; seq: number; reason: string };
  entries: Entry[];
  next?: number;
}

interface Filters {
  action: string;
  actor: string;
  subject: string;
  from: string;
  to: string;
}

const EMPTY: Filters = { action: "", actor: "", subject: "", from: "", to: "" };
/** A date field's value as the start (or the end) of that day, in the browser's time zone. */
/** POST `body` and save the file that comes back, under the name the server gives it. */
export async function saveFrom(path: string, fallbackName: string, body: unknown): Promise<void> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-vcoa-csrf": "1" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
  const name =
    /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const dayStart = (d: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : "");
const dayEnd = (d: string) => (d ? new Date(`${d}T23:59:59.999`).toISOString() : "");

function query(f: Filters, before?: number) {
  const p = new URLSearchParams({ limit: "50" });
  if (f.action) p.set("action", f.action);
  if (f.actor) p.set("actor", f.actor);
  if (f.subject) p.set("subject", f.subject);
  if (f.from) p.set("from", dayStart(f.from));
  if (f.to) p.set("to", dayEnd(f.to));
  if (before !== undefined) p.set("before", String(before));
  return `/api/v1/audit?${p}`;
}

function Subject({ subject }: { subject: string | null }) {
  if (!subject) return null;
  const m = /^(coa|intake):([0-9A-Z]{26})$/.exec(subject);
  if (m) return <Link href={`/${m[1]}s/${m[2]}`}>{subject}</Link>;
  return <code>{subject}</code>;
}

export function AuditPage({ api, me }: { api: Api; me: Me }) {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [more, setMore] = useState<Entry[]>([]);
  const [next, setNext] = useState<number>();
  const [exportError, setExportError] = useState<unknown>();
  const first = useLoad(async () => {
    const r = await api.get<Page_>(query(filters));
    setMore([]);
    setNext(r.next);
    return r;
  }, [filters]);
  const entries = [...(first.data?.entries ?? []), ...more];

  const apply = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setFilters({
      action: String(f.get("action") ?? "").trim(),
      actor: String(f.get("actor") ?? "").trim(),
      subject: String(f.get("subject") ?? "").trim(),
      from: String(f.get("from") ?? ""),
      to: String(f.get("to") ?? ""),
    });
  };
  const loadMore = async () => {
    if (next === undefined) return;
    const r = await api.get<Page_>(query(filters, next));
    setMore((m) => [...m, ...r.entries]);
    setNext(r.next);
  };

  /** The export comes back as a file; the browser saves it. */
  const download = async (format: "csv" | "jsonl") => {
    setExportError(undefined);
    try {
      await saveFrom("/api/v1/audit/export", `audit.${format}`, {
        format,
        ...(filters.from ? { from: dayStart(filters.from) } : {}),
        ...(filters.to ? { to: dayEnd(filters.to) } : {}),
      });
      first.reload();
    } catch (e) {
      setExportError(e);
    }
  };

  const chain = first.data?.chain;
  return (
    <Page
      title="Audit log"
      actions={
        <>
          <button type="button" className="secondary" onClick={() => download("csv")}>
            Export as CSV
          </button>
          <button type="button" className="secondary" onClick={() => download("jsonl")}>
            Export with hashes (JSON lines)
          </button>
        </>
      }
    >
      <p className="lead">
        Every sign-in, change, approval, and export, each entry linked to the one before by its
        hash, so a removed or altered entry shows. Exports cover the dates chosen below, and are
        recorded here too.
      </p>
      {chain &&
        (chain.ok ? (
          <p className="panel notice" role="status">
            The hash chain is intact: no entry has been changed or removed.
          </p>
        ) : (
          <p className="error" role="alert">
            The hash chain is broken at entry {chain.seq} ({chain.reason}). Tell the service
            operator at once.
          </p>
        ))}
      <ErrorNote error={first.error ?? exportError} />
      <search>
        <form className="filters audit-filters" onSubmit={apply}>
          <div>
            <label htmlFor="f-action">What</label>
            <select id="f-action" name="action" defaultValue="">
              <option value="">Anything</option>
              <option value="auth.">Signing in and out</option>
              <option value="intake.">Intakes</option>
              <option value="coa.">COAs</option>
              <option value="user.">Users</option>
              <option value="api-key.">API keys</option>
              <option value="settings.">Settings</option>
              <option value="chain.">The blockchain</option>
              <option value="alert.">Alerts</option>
              <option value="audit.">Exports of this log</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-subject">Subject</label>
            <input id="f-subject" name="subject" placeholder="For example coa:0K…" />
          </div>
          <div>
            <label htmlFor="f-from">From</label>
            <input id="f-from" name="from" type="date" />
          </div>
          <div>
            <label htmlFor="f-to">To</label>
            <input id="f-to" name="to" type="date" />
          </div>
          <input type="hidden" name="actor" value={filters.actor} />
          <div className="filter-buttons">
            <button type="submit">Show</button>
          </div>
        </form>
      </search>
      {filters.actor && (
        <p>
          Only actions by <code>{filters.actor}</code>.{" "}
          <button
            type="button"
            className="link"
            onClick={() => setFilters((f) => ({ ...f, actor: "" }))}
          >
            Everyone
          </button>
        </p>
      )}
      {first.loading && entries.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="empty">Nothing matches.</p>
      ) : (
        <table className="list compact audit">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Subject</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.seq}>
                <td>{e.seq}</td>
                <td>{when(e.at)}</td>
                <td>
                  <button
                    type="button"
                    className="link"
                    title="Only this person's actions"
                    onClick={() => setFilters((f) => ({ ...f, actor: e.actor }))}
                  >
                    {who(e, me)}
                  </button>
                </td>
                <td>
                  {ACTIONS[e.action] ?? e.action} <code className="muted">{e.action}</code>
                </td>
                <td>
                  <Subject subject={e.subject} />
                </td>
                <td>
                  {Object.keys(e.data).length > 0 && (
                    <details>
                      <summary>Data</summary>
                      <pre>{JSON.stringify(e.data, null, 2)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== undefined && (
        <button type="button" className="secondary" onClick={loadMore}>
          Show older entries
        </button>
      )}
      <AuditPackage onBuilt={first.reload} />
    </Page>
  );
}

/**
 * An audit package (spec 9.5): one zip for an auditor, checked with `coa-verify audit` against
 * the chain without trusting the lab: one COA and what stands behind it, a lab sample, or dates.
 */
function AuditPackage({ onBuilt }: { onBuilt: () => void }) {
  const [scope, setScope] = useState<"coa" | "sample" | "dates">("coa");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const build = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    const body =
      scope === "coa"
        ? { coaId: value("pkg-coa") }
        : scope === "sample"
          ? { labSampleId: value("pkg-sample") }
          : { from: dayStart(value("pkg-from")), to: dayEnd(value("pkg-to")) };
    setBusy(true);
    setError(undefined);
    try {
      await saveFrom("/api/v1/audit-packages", "audit-package.zip", body);
      onBuilt();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="pkg-title">
      <h2 id="pkg-title">Audit package</h2>
      <p>
        One zip for an auditor or a regulator: the COAs and their proof bundles and PDFs, their
        intakes, the evidence proofs for their raw data, and the audit-log entries about them up to
        the hourly checkpoint that seals them. The auditor checks it against the blockchain with{" "}
        <code>coa-verify audit</code>, and with <code>--files</code> re-hashes the lab's raw data
        against the evidence. Building one is recorded in this log.
      </p>
      <form onSubmit={build}>
        <fieldset>
          <legend>What it covers</legend>
          <label className="check">
            <input
              type="radio"
              name="pkg-scope"
              checked={scope === "coa"}
              onChange={() => setScope("coa")}
            />{" "}
            One COA, with its corrections, intake, and evidence
          </label>
          <label className="check">
            <input
              type="radio"
              name="pkg-scope"
              checked={scope === "sample"}
              onChange={() => setScope("sample")}
            />{" "}
            Everything for a lab sample
          </label>
          <label className="check">
            <input
              type="radio"
              name="pkg-scope"
              checked={scope === "dates"}
              onChange={() => setScope("dates")}
            />{" "}
            Everything between two dates
          </label>
        </fieldset>
        {scope === "coa" && (
          <>
            <label htmlFor="pkg-coa">COA ID</label>
            <input id="pkg-coa" name="pkg-coa" required spellCheck={false} />
          </>
        )}
        {scope === "sample" && (
          <>
            <label htmlFor="pkg-sample">Lab sample ID</label>
            <input id="pkg-sample" name="pkg-sample" required />
          </>
        )}
        {scope === "dates" && (
          <div className="grid">
            <div>
              <label htmlFor="pkg-from">From</label>
              <input id="pkg-from" name="pkg-from" type="date" required />
            </div>
            <div>
              <label htmlFor="pkg-to">To</label>
              <input id="pkg-to" name="pkg-to" type="date" required />
            </div>
          </div>
        )}
        <div className="buttons">
          <button type="submit" disabled={busy}>
            {busy ? "Building…" : "Build the audit package"}
          </button>
        </div>
      </form>
      <ErrorNote error={error} />
    </section>
  );
}
