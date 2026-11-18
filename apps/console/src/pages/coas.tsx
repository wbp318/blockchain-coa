// COAs (spec 9.1): the list, starting a new one from its intake and its PDF, and the COA's page,
// which is the editor while it is a draft and the issued record afterwards.
import { getProfile, sha256Hex } from "@vcoa/core";
import { type ChangeEvent, type FormEvent, useMemo, useState } from "react";
import type { Api } from "../api.ts";
import { draftFromIntake, type LabDetails, type Obj } from "../coa-draft.ts";
import { PURPOSE_LABELS, when } from "../labels.ts";
import { can } from "../roles.ts";
import { navigate } from "../router.ts";
import type { Me } from "../session.tsx";
import { ErrorNote, Hash, Link, Page, Shown, StateBadge, useLoad } from "../ui.tsx";
import { CoaEditor } from "./coa-editor.tsx";
import { CoaIssued } from "./coa-issued.tsx";

export interface Issue {
  path: string;
  message: string;
  severity: "error" | "warning";
  citation?: string;
}

export interface CoaView {
  coaId: string;
  state: string;
  link: string;
  draft: Obj | null;
  record: Obj | null;
  recordHash: string | null;
  batchRef: string | null;
  /** `sourceSha256`: stamped mode's original, before the service added the QR code. */
  file: { name: string; size: number; sha256: string; sourceSha256?: string } | null;
  intakeId: string | null;
  noIntakeReason: string | null;
  supersedesCoaId: string | null;
  supersession: Obj | null;
  revocation: { reasonCode: number; reason: string } | null;
  submittedBy: string | null;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  unpublishedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  findings?: {
    schema: string[];
    profile: { errors: Issue[]; warnings: Issue[] };
    links: Issue[];
    consistency: string[];
  };
  ready?: boolean;
}

interface CoaRow {
  coaId: string;
  state: string;
  reportNumber: string | null;
  labSampleId: string | null;
  productName: string | null;
  updatedAt: string;
}

const STATES = [
  "reserved",
  "draft",
  "submitted",
  "approved",
  "recorded",
  "finalized",
  "superseded",
  "revoked",
] as const;

// ---------------------------------------------------------------- list

export function CoaList({ api, me }: { api: Api; me: Me }) {
  // The dashboard links here with ?state=, e.g. the COAs waiting for approval.
  const [filters, setFilters] = useState(() => ({
    q: "",
    state: new URLSearchParams(location.search).get("state") ?? "",
  }));
  const [more, setMore] = useState<{ items: CoaRow[]; next?: string }>({ items: [] });
  const query = (cursor?: string) => {
    const p = new URLSearchParams();
    if (filters.q.trim()) p.set("q", filters.q.trim());
    if (filters.state) p.set("state", filters.state);
    if (cursor) p.set("cursor", cursor);
    return `/api/v1/coas?${p}`;
  };
  const first = useLoad(async () => {
    const r = await api.get<{ items: CoaRow[]; next?: string }>(query());
    setMore({ items: [] });
    return r;
  }, [filters.q, filters.state]);
  const items = [...(first.data?.items ?? []), ...more.items];
  const next = more.next ?? (more.items.length === 0 ? first.data?.next : undefined);
  const loadMore = async () => {
    if (!next) return;
    const r = await api.get<{ items: CoaRow[]; next?: string }>(query(next));
    setMore((m) => ({ items: [...m.items, ...r.items], ...(r.next ? { next: r.next } : {}) }));
  };
  return (
    <Page
      title="COAs"
      actions={
        can(me.roles, "coa:write") && (
          <Link className="button" href="/coas/new">
            New COA
          </Link>
        )
      }
    >
      <p className="lead">
        Certificates of analysis: drafts, those waiting for approval, and those issued and recorded
        on the blockchain.
      </p>
      <search>
        <form className="filters two" onSubmit={(e) => e.preventDefault()}>
          <div>
            <label htmlFor="q">Search</label>
            <input
              id="q"
              type="search"
              placeholder="Report number, lab sample ID, or product"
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
                  {s[0]?.toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </form>
      </search>
      <ErrorNote error={first.error} />
      <Shown loading={first.loading} count={items.length} noun={["COA", "COAs"]} />
      {first.loading && items.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="empty">{filters.q || filters.state ? "No COAs match." : "No COAs yet."}</p>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th scope="col">Report</th>
              <th scope="col">Product</th>
              <th scope="col">Lab sample ID</th>
              <th scope="col">Updated</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.coaId}>
                <td>
                  <Link href={`/coas/${r.coaId}`}>{r.reportNumber || r.coaId}</Link>
                </td>
                <td>{r.productName ?? ""}</td>
                <td>{r.labSampleId ?? ""}</td>
                <td>{when(r.updatedAt)}</td>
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

interface IntakeRow {
  intakeId: string;
  labSampleId: string;
  name: string | null;
  trackingId: string | null;
  purpose: string;
  receivedAt: string;
  state: string;
}

interface IntakeFull {
  intakeId: string;
  state: string;
  record: Parameters<typeof draftFromIntake>[0];
}

interface Reserved {
  coaId: string;
  link: string;
  qr: { content: string; svg: string; png: string };
}

/** The lab's own details for a new COA, from the issuer document it publishes (spec 6.5). */
async function labDetails(api: Api, me: Me): Promise<LabDetails> {
  const r = await api.get<{ active: { document: Obj } | null }>("/api/v1/settings/issuer-metadata");
  const doc = r.active?.document;
  if (!doc) return { name: me.org.name, licenses: [] };
  const licenses = ((doc["licenses"] as Obj[] | undefined) ?? []).map((l) => ({
    jurisdiction: String(l["jurisdiction"]),
    number: String(l["number"]),
  }));
  const accreditations = ((doc["accreditations"] as Obj[] | undefined) ?? []).map((a) => ({
    standard: String(a["standard"]),
    body: String(a["body"]),
    certificate: String(a["certificate"]),
  }));
  return { name: String(doc["name"] ?? me.org.name), licenses, accreditations };
}

const nowTimestamp = () => `${new Date().toISOString().slice(0, 19)}Z`;
const size = (n: number) =>
  n < 1024
    ? `${n} bytes`
    : n < 1048576
      ? `${(n / 1024).toFixed(0)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

export function NewCoa({ api, me }: { api: Api; me: Me }) {
  const profile = useMemo(() => getProfile(me.org.profile), [me.org.profile]);
  const params = new URLSearchParams(location.search);
  const preset = params.get("intake") ?? undefined;
  const presetReserved = params.get("reserved") ?? undefined;
  const [q, setQ] = useState("");
  const [intakeId, setIntakeId] = useState<string | null | undefined>(preset);
  const [file, setFile] = useState<{ file: File; sha256: string }>();
  // Stamped mode (spec 6.8) by default where the profile says the service adds the code.
  const [stamp, setStamp] = useState<"" | "page" | "corner">(() =>
    profile.qrMode.default === "stamped" ? "page" : "",
  );
  const [reserved, setReserved] = useState<Reserved | undefined>(() =>
    presetReserved
      ? {
          coaId: presetReserved,
          link: "",
          qr: {
            content: "",
            svg: `/api/v1/coas/${presetReserved}/qr.svg`,
            png: `/api/v1/coas/${presetReserved}/qr.png`,
          },
        }
      : undefined,
  );
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const intakes = useLoad(
    () =>
      api.get<{ items: IntakeRow[] }>(
        `/api/v1/intakes?limit=20${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`,
      ),
    [q],
  );
  const chosen = useLoad(
    () =>
      intakeId ? api.get<IntakeFull>(`/api/v1/intakes/${intakeId}`) : Promise.resolve(undefined),
    [intakeId],
  );

  if (!can(me.roles, "coa:write")) {
    return (
      <Page title="New COA">
        <p>Creating COAs needs the publisher role.</p>
      </Page>
    );
  }

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0];
    setError(undefined);
    if (!f) {
      setFile(undefined);
      return;
    }
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) {
      setError(new Error("Choose the COA as a PDF file"));
      setFile(undefined);
      return;
    }
    // Hashed here and again by the server; the two must match (spec 9.1).
    const sha256 = sha256Hex(new Uint8Array(await f.arrayBuffer()));
    setFile({ file: f, sha256 });
  };

  const reserve = async () => {
    setError(undefined);
    try {
      setReserved(await api.post<Reserved>("/api/v1/coas/reserve"));
    } catch (e) {
      setError(e);
    }
  };

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!file || intakeId === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const draft = draftFromIntake(chosen.data?.record, await labDetails(api, me), nowTimestamp());
      const form = new FormData();
      form.set("draft", JSON.stringify(draft));
      form.set("file", file.file, file.file.name);
      form.set("sha256", file.sha256);
      if (intakeId) form.set("intakeId", intakeId);
      if (reserved) form.set("coaId", reserved.coaId);
      if (stamp) form.set("stamp", stamp);
      const r = await api.post<CoaView>("/api/v1/coas", form);
      navigate(`/coas/${r.coaId}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const usable = (r: IntakeRow) => r.state !== "revoked" && r.state !== "failed";
  return (
    <Page title="New COA">
      <p className="lead">
        Start from the sample's intake and the finished COA as a PDF. The details the intake already
        holds are filled in for you.
      </p>
      <form className="record-form" onSubmit={create}>
        <fieldset>
          <legend>1. The sample</legend>
          {intakeId ? (
            <div className="chosen">
              {chosen.data ? (
                <p>
                  <strong>{chosen.data.record?.sample.labSampleId}</strong>{" "}
                  {chosen.data.record?.sample.name ?? ""} · received{" "}
                  {when(chosen.data.record?.receivedAt)} <StateBadge state={chosen.data.state} />
                </p>
              ) : (
                <ErrorNote error={chosen.error} />
              )}
              <button
                type="button"
                className="secondary small"
                onClick={() => setIntakeId(undefined)}
              >
                Choose another
              </button>
            </div>
          ) : intakeId === null ? (
            <div className="chosen">
              <p>
                No intake. The approver will have to say why, and the verifier will show that the
                sample was not recorded before its results.
              </p>
              <button
                type="button"
                className="secondary small"
                onClick={() => setIntakeId(undefined)}
              >
                Choose an intake
              </button>
            </div>
          ) : (
            <>
              <label htmlFor="intake-q">Find the intake</label>
              <input
                id="intake-q"
                type="search"
                placeholder="Lab sample ID, product, or tracking ID"
                value={q}
                onChange={(e) => setQ(e.currentTarget.value)}
              />
              <ul className="picker" aria-label="Intakes">
                {(intakes.data?.items ?? []).filter(usable).map((r) => (
                  <li key={r.intakeId}>
                    <button type="button" className="pick" onClick={() => setIntakeId(r.intakeId)}>
                      <strong>{r.labSampleId}</strong> {r.name ?? ""}
                      <span className="muted">
                        {" "}
                        · {r.trackingId ?? "no tracking ID"} ·{" "}
                        {PURPOSE_LABELS[r.purpose as keyof typeof PURPOSE_LABELS] ?? r.purpose} ·
                        received {when(r.receivedAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p role="status" className="muted">
                {intakes.data && intakes.data.items.filter(usable).length === 0
                  ? "No intakes match."
                  : ""}
              </p>
              <p>
                <button type="button" className="link" onClick={() => setIntakeId(null)}>
                  This sample has no intake
                </button>
              </p>
            </>
          )}
        </fieldset>

        <fieldset>
          <legend>2. The COA as a PDF</legend>
          {(profile.qrMode.default === "reserved-link" || reserved) && (
            <div className="reserve">
              <p className="hint">
                The {profile.name} profile expects the COA to carry its own QR code. Reserve the
                link first, put its QR code on the COA in your LIMS, then upload the finished PDF.
              </p>
              {reserved ? (
                <div className="reserved">
                  <img
                    src={reserved.qr.svg}
                    alt={`QR code for ${reserved.link}`}
                    width={120}
                    height={120}
                  />
                  <div>
                    <p>
                      Reserved COA <code>{reserved.coaId}</code>
                      {reserved.link && (
                        <>
                          , link <code>{reserved.link}</code>
                        </>
                      )}
                    </p>
                    <p>
                      <a href={reserved.qr.png} download={`qr-${reserved.coaId}.png`}>
                        Download the QR code (PNG)
                      </a>{" "}
                      ·{" "}
                      <a href={reserved.qr.svg} download={`qr-${reserved.coaId}.svg`}>
                        SVG
                      </a>
                    </p>
                  </div>
                </div>
              ) : (
                <button type="button" className="secondary" onClick={reserve}>
                  Reserve the link and QR code
                </button>
              )}
            </div>
          )}
          <label htmlFor="pdf">PDF file</label>
          <input id="pdf" type="file" accept="application/pdf,.pdf" onChange={pick} required />
          {file && (
            <p className="hint">
              {file.file.name}, {size(file.file.size)}, fingerprint <Hash value={file.sha256} />
            </p>
          )}
          <fieldset className="checks stamp">
            <legend>The QR code</legend>
            {(
              [
                ["", "It is already on the PDF, or goes on the packaging separately"],
                ["page", "Add a page at the end with the QR code and the link"],
                ["corner", "Add the QR code to the bottom-right corner of the first page"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="check">
                <input
                  type="radio"
                  name="stamp"
                  value={v}
                  checked={stamp === v}
                  onChange={() => setStamp(v)}
                />{" "}
                {label}
              </label>
            ))}
            {stamp !== "" && (
              <p className="hint">
                The service adds the code to the PDF and records the stamped file; the original's
                fingerprint is kept with it. A locked or digitally signed PDF cannot be stamped.
                {stamp === "corner" &&
                  " Check the stamped PDF before approving: the code lands on the COA itself."}
              </p>
            )}
          </fieldset>
        </fieldset>
        <ErrorNote error={error} />
        <div className="buttons">
          <button type="submit" disabled={busy || !file || intakeId === undefined}>
            {busy ? "Creating…" : "Create the draft"}
          </button>
          <Link className="button secondary" href="/coas">
            Cancel
          </Link>
        </div>
      </form>
    </Page>
  );
}

// ---------------------------------------------------------------- one COA

export function CoaPage({ api, me, id }: { api: Api; me: Me; id: string }) {
  const { data, error, loading, reload } = useLoad(
    () => api.get<CoaView>(`/api/v1/coas/${id}`),
    [id],
  );
  const [view, setView] = useState<CoaView>();
  const coa = view && view.updatedAt >= (data?.updatedAt ?? "") ? view : data;
  if (loading && !coa) return <p className="muted">Loading…</p>;
  if (!coa) {
    return (
      <Page title="COA">
        <ErrorNote error={error} />
        <p>
          <Link href="/coas">Back to COAs</Link>
        </p>
      </Page>
    );
  }
  const refresh = () => {
    setView(undefined);
    reload();
  };
  if (coa.state === "draft" || coa.state === "submitted") {
    return <CoaEditor api={api} me={me} coa={coa} onChange={setView} onReload={refresh} />;
  }
  if (coa.state === "reserved") {
    return (
      <Page title="Reserved COA">
        <p>
          This link is reserved: <code>{coa.link}</code>.{" "}
          <Link href={`/coas/new?reserved=${coa.coaId}`}>Upload its PDF</Link> to start the draft.
        </p>
      </Page>
    );
  }
  return <CoaIssued api={api} me={me} coa={coa} onReload={refresh} />;
}
