// Evidence (spec 9.1, 6.4; plan P9.4): the leaves the lab agent and instruments submitted, found by
// lab sample, kind, or batch; the batches whose roots are on the blockchain; a leaf's files and
// its proof; and the editor's section that links leaves to a COA (spec 6.2 `evidence`).
import { type ReactNode, useState } from "react";
import type { Api } from "../api.ts";
import {
  type EvidenceLink,
  evidenceLabel,
  relabelEvidence,
  withEvidence,
  withoutEvidence,
} from "../coa-draft.ts";
import { EVIDENCE_KIND_LABELS, when } from "../labels.ts";
import { ErrorNote, Hash, Link, Page, Shown, StateBadge, useLoad } from "../ui.tsx";

export interface LeafRow {
  leafHash: string;
  kind: string;
  createdAt: string;
  source: { instrument?: string; host?: string; software?: string } | null;
  labSampleIds: string[];
  files: number;
  firstPath: string;
  state: string;
  batch: { id: number; root: string; index: number } | null;
}

interface ManifestEntry {
  path: string;
  size: number;
  sha256: string;
}

export interface LeafView {
  leafHash: string;
  leaf: {
    kind: string;
    createdAt: string;
    source?: LeafRow["source"];
    labSampleIds?: string[];
    manifest: ManifestEntry[];
  };
  state: string;
  createdAt: string;
  batch: {
    id: number;
    root: string;
    size: number;
    index: number;
    closedAt: string | null;
    anchor: { txHash: string; blockNumber: number; recordedAt: string } | null;
  } | null;
  coas: { coaId: string; state: string; reportNumber: string | null }[];
}

interface BatchRow {
  id: number;
  root: string;
  size: number;
  state: string;
  closedAt: string | null;
  anchor: { txHash: string; blockNumber: number; recordedAt: string } | null;
}

type Paged<T> = { items: T[]; next?: string };

const kindLabel = (k: string) => EVIDENCE_KIND_LABELS[k] ?? k;
const onChain = (state: string) => state === "recorded" || state === "finalized";
const SHOWN_FILES = 500;

/** What a leaf holds, in a few words: its first file and how many more. */
function contents(r: { kind: string; files: number; firstPath: string }): string {
  if (r.kind === "audit-log") {
    const m = /^audit-log\/(\d+)-(\d+)$/.exec(r.firstPath);
    return m ? `Audit-log entries ${m[1]} to ${m[2]}` : r.firstPath;
  }
  return r.files > 1 ? `${r.firstPath} and ${r.files - 1} more` : r.firstPath;
}

function bytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[u]}`;
}

// ---------------------------------------------------------------- list

export function EvidenceList({ api }: { api: Api }) {
  // A COA's page links here with ?labSampleId=.
  const [filters, setFilters] = useState(() => {
    const p = new URLSearchParams(location.search);
    return { sample: p.get("labSampleId") ?? "", kind: p.get("kind") ?? "", batch: "" };
  });
  const [more, setMore] = useState<Paged<LeafRow>>({ items: [] });
  const query = (cursor?: string) => {
    const p = new URLSearchParams();
    if (filters.sample.trim()) p.set("labSampleId", filters.sample.trim());
    if (filters.kind) p.set("kind", filters.kind);
    if (filters.batch) p.set("batch", filters.batch);
    if (cursor) p.set("cursor", cursor);
    return `/api/v1/evidence?${p}`;
  };
  const first = useLoad(async () => {
    const r = await api.get<Paged<LeafRow>>(query());
    setMore({ items: [] });
    return r;
  }, [filters.sample, filters.kind, filters.batch]);
  const batches = useLoad(() => api.get<Paged<BatchRow>>("/api/v1/evidence-batches?limit=20"), []);
  const items = [...(first.data?.items ?? []), ...more.items];
  const next = more.next ?? (more.items.length === 0 ? first.data?.next : undefined);
  const loadMore = async () => {
    if (!next) return;
    const r = await api.get<Paged<LeafRow>>(query(next));
    setMore((m) => ({ items: [...m.items, ...r.items], ...(r.next ? { next: r.next } : {}) }));
  };
  const filtered = filters.sample.trim() !== "" || filters.kind !== "" || filters.batch !== "";
  return (
    <Page title="Evidence">
      <p className="lead">
        Fingerprints of the files behind the lab's results: raw data, sequences, calibrations, and
        worksheets, sent by the lab agent on each instrument PC. The files themselves never leave
        the lab. Every ten minutes the waiting leaves go into one batch, whose root is recorded on
        the blockchain; from then on each leaf has a proof that its files existed, unchanged, at
        that time.
      </p>
      <search>
        <form className="filters two" onSubmit={(e) => e.preventDefault()}>
          <div>
            <label htmlFor="ev-sample">Lab sample ID</label>
            <input
              id="ev-sample"
              type="search"
              defaultValue={filters.sample}
              onChange={(e) => {
                const sample = e.currentTarget.value;
                setFilters((f) => ({ ...f, sample }));
              }}
            />
          </div>
          <div>
            <label htmlFor="ev-kind">Kind</label>
            <select
              id="ev-kind"
              value={filters.kind}
              onChange={(e) => setFilters((f) => ({ ...f, kind: e.currentTarget.value }))}
            >
              <option value="">Any</option>
              {Object.entries(EVIDENCE_KIND_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </form>
      </search>
      {filters.batch && (
        <p>
          The leaves of batch {filters.batch}.{" "}
          <button
            type="button"
            className="link"
            onClick={() => setFilters((f) => ({ ...f, batch: "" }))}
          >
            Show every batch's
          </button>
        </p>
      )}
      <ErrorNote error={first.error} />
      <Shown
        loading={first.loading}
        count={items.length}
        noun={["evidence leaf", "evidence leaves"]}
      />
      {first.loading && items.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="empty">
          {filtered
            ? "No evidence matches."
            : "No evidence yet. The lab agent sends it from instrument PCs (coa-agent notarize)."}
        </p>
      ) : (
        <table className="list" aria-label="Evidence leaves">
          <thead>
            <tr>
              <th scope="col">Files</th>
              <th scope="col">Kind</th>
              <th scope="col">Lab samples</th>
              <th scope="col">Instrument</th>
              <th scope="col">Made</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.leafHash}>
                <td>
                  <Link href={`/evidence/${r.leafHash}`}>{contents(r)}</Link>
                </td>
                <td>{kindLabel(r.kind)}</td>
                <td>{r.labSampleIds.join(", ")}</td>
                <td>{r.source?.instrument ?? ""}</td>
                <td>{when(r.createdAt)}</td>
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

      <h2>Batches</h2>
      <ErrorNote error={batches.error} />
      {batches.data && batches.data.items.length === 0 ? (
        <p className="empty">No batches yet.</p>
      ) : (
        batches.data && (
          <table className="list" aria-label="Evidence batches">
            <thead>
              <tr>
                <th scope="col">Batch</th>
                <th scope="col">Closed</th>
                <th scope="col">Leaves</th>
                <th scope="col">Root</th>
                <th scope="col">On the blockchain</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {batches.data.items.map((b) => (
                <tr key={b.id}>
                  <td>
                    <button
                      type="button"
                      className="link"
                      onClick={() => setFilters((f) => ({ ...f, batch: String(b.id) }))}
                    >
                      Batch {b.id}
                    </button>
                  </td>
                  <td>{when(b.closedAt)}</td>
                  <td>{b.size}</td>
                  <td>
                    <Hash value={b.root} />
                  </td>
                  <td>
                    {b.anchor ? `Block ${b.anchor.blockNumber}, ${when(b.anchor.recordedAt)}` : ""}
                  </td>
                  <td>
                    <StateBadge state={b.state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- one leaf

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  );
}

export function EvidenceLeaf({ api, hash }: { api: Api; hash: string }) {
  const loaded = useLoad(() => api.get<LeafView>(`/api/v1/evidence/${hash}`), [hash]);
  const v = loaded.data;
  if (!v) {
    return (
      <Page title="Evidence">
        {loaded.loading ? <p className="muted">Loading…</p> : <ErrorNote error={loaded.error} />}
      </Page>
    );
  }
  const { leaf } = v;
  const total = leaf.manifest.reduce((s, f) => s + f.size, 0);
  const audit = leaf.kind === "audit-log";
  return (
    <Page title={`Evidence: ${kindLabel(leaf.kind).toLowerCase()}`}>
      <div className="status-line">
        <StateBadge state={v.state} />
        {onChain(v.state)
          ? "Its batch's root is on the blockchain: the proof below shows these files existed, unchanged, when it was recorded."
          : "Waiting for its batch's root to be recorded on the blockchain; the proof is ready then."}
      </div>
      {audit && (
        <p className="hint">
          The service's hourly checkpoint of the lab's audit log: the fingerprint of the last entry
          it covers, so anyone holding the proof can show the log up to that entry was never
          rewritten.
        </p>
      )}
      <div className="columns">
        <section>
          <h2>The leaf</h2>
          <dl className="facts">
            <Fact term="Fingerprint">
              <Hash value={v.leafHash} />
            </Fact>
            <Fact term="Made">{when(leaf.createdAt)}</Fact>
            {leaf.source?.instrument && <Fact term="Instrument">{leaf.source.instrument}</Fact>}
            {leaf.source?.host && <Fact term="Computer">{leaf.source.host}</Fact>}
            {leaf.source?.software && <Fact term="Sent by">{leaf.source.software}</Fact>}
            {leaf.labSampleIds && leaf.labSampleIds.length > 0 && (
              <Fact term="Lab samples">
                {leaf.labSampleIds.map((s, i) => (
                  <span key={s}>
                    {i > 0 && ", "}
                    <Link href={`/evidence?labSampleId=${encodeURIComponent(s)}`}>{s}</Link>
                  </span>
                ))}
              </Fact>
            )}
            <Fact term="Files">
              {leaf.manifest.length}, {bytes(total)}
            </Fact>
          </dl>
        </section>
        <section>
          <h2>On the blockchain</h2>
          {v.batch ? (
            <dl className="facts">
              <Fact term="Batch">
                {v.batch.id}: leaf {v.batch.index + 1} of {v.batch.size}
              </Fact>
              <Fact term="Root">
                <Hash value={v.batch.root} />
              </Fact>
              {v.batch.anchor && (
                <>
                  <Fact term="Recorded">
                    {when(v.batch.anchor.recordedAt)}, block {v.batch.anchor.blockNumber}
                  </Fact>
                  <Fact term="Transaction">
                    <Hash value={v.batch.anchor.txHash} />
                  </Fact>
                </>
              )}
            </dl>
          ) : (
            <p className="muted">Not in a batch yet: the next one closes within ten minutes.</p>
          )}
          {onChain(v.state) ? (
            <p>
              <a
                className="button secondary"
                href={`/api/v1/evidence/${v.leafHash}/proof`}
                download={`evidence-${v.leafHash.slice(0, 16)}.json`}
              >
                Download the proof
              </a>
            </p>
          ) : (
            <p className="hint">The proof can be downloaded once the batch's root is recorded.</p>
          )}
          <h2>COAs it supports</h2>
          {v.coas.length === 0 ? (
            <p className="muted">No COA links this leaf.</p>
          ) : (
            <ul className="plain">
              {v.coas.map((c) => (
                <li key={c.coaId}>
                  <Link href={`/coas/${c.coaId}`}>{c.reportNumber ?? c.coaId}</Link>{" "}
                  <StateBadge state={c.state} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <h2>Files</h2>
      <table className="list" aria-label="Files">
        <thead>
          <tr>
            <th scope="col">Path</th>
            <th scope="col">Size</th>
            <th scope="col">SHA-256</th>
          </tr>
        </thead>
        <tbody>
          {leaf.manifest.slice(0, SHOWN_FILES).map((f) => (
            <tr key={f.path}>
              <td>
                <code>{f.path}</code>
              </td>
              <td>{bytes(f.size)}</td>
              <td>
                <Hash value={f.sha256} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {leaf.manifest.length > SHOWN_FILES && (
        <p className="hint">
          The first {SHOWN_FILES} of {leaf.manifest.length} files; the proof holds every one.
        </p>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- linking leaves to a COA

/**
 * The COA editor's evidence: the leaves the draft links, with their labels and states, and the
 * leaves of its lab sample to add. The checks beside the editor say when a link is wrong.
 */
export function EvidenceLinks({
  api,
  links,
  sample,
  disabled,
  onChange,
}: {
  api: Api;
  links: EvidenceLink[];
  sample: string;
  disabled: boolean;
  onChange: (links: EvidenceLink[]) => void;
}) {
  const [found, setFound] = useState<LeafRow[]>();
  const [error, setError] = useState<unknown>();
  const [hash, setHash] = useState("");
  const leaves = links.map((l) => l.leaf).join(",");
  const states = useLoad(async () => {
    const out: Record<string, string> = {};
    for (const l of links) {
      try {
        out[l.leaf] = (await api.get<LeafView>(`/api/v1/evidence/${l.leaf}`)).state;
      } catch {
        out[l.leaf] = "unknown";
      }
    }
    return out;
  }, [leaves]);
  const find = async () => {
    setError(undefined);
    try {
      const r = await api.get<Paged<LeafRow>>(
        `/api/v1/evidence?labSampleId=${encodeURIComponent(sample)}&limit=50`,
      );
      setFound(r.items);
    } catch (e) {
      setError(e);
    }
  };
  const linkByHash = async () => {
    setError(undefined);
    try {
      const v = await api.get<LeafView>(`/api/v1/evidence/${hash.trim().toLowerCase()}`);
      const label = evidenceLabel({
        kind: v.leaf.kind,
        source: v.leaf.source ?? null,
        firstPath: v.leaf.manifest[0]?.path ?? null,
      });
      onChange(
        withEvidence(links, { leaf: v.leafHash, kind: v.leaf.kind, ...(label ? { label } : {}) }),
      );
      setHash("");
    } catch (e) {
      setError(e);
    }
  };
  const candidates = (found ?? []).filter((r) => !links.some((l) => l.leaf === r.leafHash));
  return (
    <fieldset className="record-form">
      <legend>Evidence</legend>
      <p className="hint">
        The raw data and records behind these results, as the lab agent fingerprinted them. Each
        link goes into the COA's record; an auditor given the lab's files can then check them
        against it. Link evidence whose batch is already on the blockchain, so it is recorded before
        the COA.
      </p>
      {links.length === 0 ? (
        <p className="muted">No evidence linked.</p>
      ) : (
        <table className="list" aria-label="Linked evidence">
          <thead>
            <tr>
              <th scope="col">Leaf</th>
              <th scope="col">Kind</th>
              <th scope="col">Label</th>
              <th scope="col">State</th>
              {!disabled && (
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {links.map((l) => (
              <tr key={l.leaf}>
                <td>
                  <Link href={`/evidence/${l.leaf}`}>
                    <Hash value={l.leaf} />
                  </Link>
                </td>
                <td>{kindLabel(l.kind)}</td>
                <td>
                  <input
                    aria-label={`Label for leaf ${l.leaf.slice(0, 10)}`}
                    value={l.label ?? ""}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange(relabelEvidence(links, l.leaf, e.currentTarget.value))
                    }
                  />
                </td>
                <td>
                  {states.data?.[l.leaf] && <StateBadge state={states.data[l.leaf] as string} />}
                </td>
                {!disabled && (
                  <td>
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => onChange(withoutEvidence(links, l.leaf))}
                    >
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!disabled && (
        <>
          <div className="buttons">
            <button type="button" className="secondary" disabled={!sample} onClick={find}>
              {sample
                ? `Find evidence for sample ${sample}`
                : "Enter the lab sample ID to find its evidence"}
            </button>
          </div>
          {found && candidates.length === 0 && (
            <p className="muted">No other evidence names sample {sample}.</p>
          )}
          {candidates.length > 0 && (
            <table className="list" aria-label={`Evidence for sample ${sample}`}>
              <thead>
                <tr>
                  <th scope="col">Files</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Instrument</th>
                  <th scope="col">Made</th>
                  <th scope="col">State</th>
                  <th scope="col">
                    <span className="visually-hidden">Link</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((r) => {
                  const label = evidenceLabel(r);
                  return (
                    <tr key={r.leafHash}>
                      <td>{contents(r)}</td>
                      <td>{kindLabel(r.kind)}</td>
                      <td>{r.source?.instrument ?? ""}</td>
                      <td>{when(r.createdAt)}</td>
                      <td>
                        <StateBadge state={r.state} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="small"
                          aria-label={`Link ${contents(r)}`}
                          onClick={() =>
                            onChange(
                              withEvidence(links, {
                                leaf: r.leafHash,
                                kind: r.kind,
                                ...(label ? { label } : {}),
                              }),
                            )
                          }
                        >
                          Link
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              void linkByHash();
            }}
          >
            <label htmlFor="ev-hash">Or link a leaf by its fingerprint</label>
            <input
              id="ev-hash"
              value={hash}
              spellCheck={false}
              onChange={(e) => setHash(e.currentTarget.value)}
            />
            <button
              type="submit"
              className="secondary"
              disabled={!/^[0-9a-fA-F]{64}$/.test(hash.trim())}
            >
              Link
            </button>
          </form>
        </>
      )}
      <ErrorNote error={error} />
    </fieldset>
  );
}
