// The COA draft editor (spec 9.1): the report, the lab, the sample, the parties, the results with
// panels, summary values, and analytes (typed in or imported from CSV or JSON). Saving returns the
// API's findings: schema problems, what the profile requires and asks for, the link to the intake,
// and the consistency of the results. A draft with no errors is submitted; an approver approves it
// after a fresh code, giving a reason when it names no intake.
import {
  allowedValues,
  type CoaRecord,
  getProfile,
  MATRICES,
  PANEL_CODES,
  PARTY_ROLES,
  PURPOSES,
  type Purpose,
  SUPERSESSION_REASONS,
  sha256Hex,
} from "@vcoa/core";
import { RecordPreview } from "@vcoa/verifier/record-view";
import {
  type ChangeEvent,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";
import type { Api } from "../api.ts";
import { evidenceOf, getPath, type Obj, parseAnalytes, setPath } from "../coa-draft.ts";
import {
  localNow,
  MATRIX_LABELS,
  PANEL_LABELS,
  PARTY_LABELS,
  PURPOSE_LABELS,
  SUPERSESSION_LABELS,
  toTimestamp,
  when,
} from "../labels.ts";
import { can } from "../roles.ts";
import { Cancelled, type Me, useStepUp } from "../session.tsx";
import { ErrorNote, Hash, Link, Page, StateBadge } from "../ui.tsx";
import type { CoaView, Issue } from "./coas.tsx";
import { EvidenceLinks } from "./evidence.tsx";

// ---------------------------------------------------------------- findings

export interface Finding {
  path: string;
  message: string;
  severity: "error" | "warning";
  citation?: string;
}

/** Every finding the API returned, with a path where it has one. */
export function findingsOf(f: CoaView["findings"]): Finding[] {
  if (!f) return [];
  const out: Finding[] = [];
  for (const s of f.schema) {
    const m = /^\$\.?([^:]*): (.*)$/.exec(s);
    const path = m?.[1] ?? "";
    // The file is set from the upload, so its absence means no PDF has been uploaded.
    const message = path === "file" ? "no PDF yet: upload the COA" : (m?.[2] ?? s);
    out.push({ path, message, severity: "error" });
  }
  const issue = (i: Issue): Finding => ({
    path: i.path,
    message: i.message,
    severity: i.severity,
    ...(i.citation ? { citation: i.citation } : {}),
  });
  out.push(...f.profile.errors.map(issue), ...f.links.map(issue), ...f.profile.warnings.map(issue));
  for (const c of f.consistency) out.push({ path: "results", message: c, severity: "warning" });
  return out;
}

const sentence = (s: string) => (s === "" ? s : s[0]?.toUpperCase() + s.slice(1));

// ---------------------------------------------------------------- fields bound to the draft

interface DraftContext {
  draft: Obj;
  update: (path: string, value: unknown) => void;
  findings: Finding[];
  required: (path: string) => boolean;
  disabled: boolean;
}

const Ctx = createContext<DraftContext | null>(null);
const useDraft = () => useContext(Ctx) as DraftContext;
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const idOf = (path: string) => `f-${path.replace(/\./g, "-")}`;
const hintId = (path: string) => `${idOf(path)}-hint`;
/** The id of the `i`th message about exactly `path`, in the order findings list them. */
const noteId = (path: string, i: number) => `${idOf(path)}-m${i}`;

/** A control's error state, and the hint and messages that describe it (WCAG 1.3.1, 3.3.1). */
function described(findings: Finding[], path: string, hint = false) {
  const mine = findings.filter((f) => f.path === path);
  const ids = [...(hint ? [hintId(path)] : []), ...mine.map((_, i) => noteId(path, i))];
  return {
    "aria-invalid": mine.some((f) => f.severity === "error") || undefined,
    "aria-describedby": ids.length > 0 ? ids.join(" ") : undefined,
  };
}

/** A finding in words, with its id for the control it describes. An error and a warning differ
 * in words as well as colour (WCAG 1.4.1). */
function Note({
  finding,
  findings,
  prefix,
}: {
  finding: Finding;
  findings: Finding[];
  /** Which row or part of the field it is about, when the field has several. */
  prefix?: string | undefined;
}) {
  const error = finding.severity === "error";
  const same = findings.filter((f) => f.path === finding.path);
  return (
    <p
      id={noteId(finding.path, same.indexOf(finding))}
      className={error ? "problem" : "warning-note"}
    >
      <strong>{error ? "Error" : "Warning"}:</strong> {prefix ? `${prefix}: ` : ""}
      {sentence(finding.message)}
    </p>
  );
}

/** A path as the form numbers it: rows from 1. */
const shownPath = (path: string) =>
  path.replace(/(^|\.)(\d+)(?=\.|$)/g, (_, dot: string, n: string) => `${dot}${Number(n) + 1}`);

/** "Row 2, Name" for `1.name` under a list whose columns name their keys. */
function rowPart(rest: string, columns: { key: string; label: string }[]): string {
  const [row, key, ...more] = rest.split(".");
  if (row === undefined || !/^\d+$/.test(row)) return shownPath(rest);
  const label = columns.find((c) => c.key === key)?.label ?? key;
  return [`Row ${Number(row) + 1}`, ...(label ? [label] : []), ...more].join(", ");
}

function FieldShell({
  path,
  label,
  hint,
  children,
}: {
  path: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const { findings, required } = useDraft();
  const mine = findings.filter((f) => f.path === path);
  return (
    <div className={`field${mine.some((f) => f.severity === "error") ? " has-problem" : ""}`}>
      <label htmlFor={idOf(path)}>
        {label}
        {required(path) ? "" : <span className="optional"> (optional)</span>}
      </label>
      {hint && (
        <p className="hint" id={hintId(path)}>
          {hint}
        </p>
      )}
      {children}
      {mine.map((f) => (
        <Note key={f.message} finding={f} findings={findings} />
      ))}
    </div>
  );
}

function DText({
  path,
  label,
  hint,
  type = "text",
}: {
  path: string;
  label: string;
  hint?: ReactNode;
  type?: "text" | "date";
}) {
  const { draft, update, disabled, findings } = useDraft();
  return (
    <FieldShell path={path} label={label} hint={hint}>
      <input
        id={idOf(path)}
        {...described(findings, path, hint !== undefined)}
        type={type}
        disabled={disabled}
        value={str(getPath(draft, path))}
        onChange={(e) => update(path, e.currentTarget.value)}
      />
    </FieldShell>
  );
}

/** A protocol timestamp, edited in local time. */
function DTime({ path, label, hint }: { path: string; label: string; hint?: ReactNode }) {
  const { draft, update, disabled, findings } = useDraft();
  const v = str(getPath(draft, path));
  return (
    <FieldShell path={path} label={label} hint={hint}>
      <input
        id={idOf(path)}
        {...described(findings, path, hint !== undefined)}
        type="datetime-local"
        disabled={disabled}
        value={v ? localNow(new Date(v)) : ""}
        onChange={(e) => update(path, toTimestamp(e.currentTarget.value))}
      />
    </FieldShell>
  );
}

function DSelect({
  path,
  label,
  options,
  blank,
}: {
  path: string;
  label: string;
  options: readonly (readonly [string, string])[];
  blank?: string;
}) {
  const { draft, update, disabled, findings } = useDraft();
  return (
    <FieldShell path={path} label={label}>
      <select
        id={idOf(path)}
        {...described(findings, path)}
        disabled={disabled}
        value={str(getPath(draft, path))}
        onChange={(e) => update(path, e.currentTarget.value || undefined)}
      >
        {blank !== undefined && <option value="">{blank}</option>}
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/** A quantity: a decimal value and its unit; clearing the value removes the quantity. */
function DQuantity({ path, label, unit = "%" }: { path: string; label: string; unit?: string }) {
  const { draft, update, disabled, findings } = useDraft();
  const q = (getPath(draft, path) as Obj | undefined) ?? {};
  return (
    <FieldShell path={path} label={label}>
      <div className="quantity">
        <input
          id={idOf(path)}
          {...described(findings, path)}
          inputMode="decimal"
          disabled={disabled}
          value={str(q["value"])}
          onChange={(e) => {
            const value = e.currentTarget.value.trim();
            update(path, value === "" ? undefined : { value, unit: str(q["unit"]) || unit });
          }}
        />
        <input
          className="unit"
          disabled={disabled || q["value"] === undefined}
          value={str(q["unit"])}
          aria-label={`${label} unit`}
          onChange={(e) => update(`${path}.unit`, e.currentTarget.value)}
        />
      </div>
    </FieldShell>
  );
}

interface Column {
  key: string;
  label: string;
  options?: readonly (readonly [string, string])[];
}

/** A list of small objects, one row each, with add and remove. */
function DList({
  path,
  label,
  columns,
  addLabel,
  hint,
}: {
  path: string;
  label: string;
  columns: Column[];
  addLabel: string;
  hint?: ReactNode;
}) {
  const { draft, update, disabled, findings, required } = useDraft();
  const rows = (getPath(draft, path) as Obj[] | undefined) ?? [];
  const mine = findings.filter((f) => f.path === path || f.path.startsWith(`${path}.`));
  return (
    <div className="field list-field">
      <p className="label" id={`${idOf(path)}-label`}>
        {label}
        {required(path) ? "" : <span className="optional"> (optional)</span>}
      </p>
      {hint && (
        <p className="hint" id={hintId(path)}>
          {hint}
        </p>
      )}
      {rows.length > 0 && (
        <table
          className="rows"
          aria-labelledby={`${idOf(path)}-label`}
          aria-describedby={hint ? hintId(path) : undefined}
        >
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col">
                  {c.label}
                </th>
              ))}
              <th>
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c.key}>
                    {c.options ? (
                      <select
                        id={idOf(`${path}.${i}.${c.key}`)}
                        {...described(findings, `${path}.${i}.${c.key}`)}
                        aria-label={`${c.label}, row ${i + 1}`}
                        disabled={disabled}
                        value={str(row[c.key])}
                        onChange={(e) => update(`${path}.${i}.${c.key}`, e.currentTarget.value)}
                      >
                        <option value="">Choose…</option>
                        {c.options.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={idOf(`${path}.${i}.${c.key}`)}
                        {...described(findings, `${path}.${i}.${c.key}`)}
                        aria-label={`${c.label}, row ${i + 1}`}
                        disabled={disabled}
                        value={str(row[c.key])}
                        onChange={(e) => update(`${path}.${i}.${c.key}`, e.currentTarget.value)}
                      />
                    )}
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={disabled}
                    aria-label={`Remove row ${i + 1} of ${label}`}
                    onClick={() => {
                      const next = rows.filter((_, j) => j !== i);
                      update(path, next.length === 0 ? undefined : next);
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!disabled && (
        <button
          type="button"
          className="secondary small"
          onClick={() => update(path, [...rows, {}])}
        >
          {addLabel}
        </button>
      )}
      {mine.map((f) => (
        <Note
          key={`${f.path}${f.message}`}
          finding={f}
          findings={findings}
          prefix={f.path === path ? undefined : rowPart(f.path.slice(path.length + 1), columns)}
        />
      ))}
    </div>
  );
}

const opts = <T extends string>(codes: readonly T[], labels: Readonly<Record<T, string>>) =>
  codes.map((c) => [c, labels[c]] as const);

const RESULT_OPTIONS = [
  ["pass", "Pass"],
  ["fail", "Fail"],
  ["none", "No overall result"],
] as const;
const PANEL_STATUS = [
  ["pass", "Pass"],
  ["fail", "Fail"],
  ["tested", "Tested (no pass or fail)"],
  ["not-tested", "Not tested"],
] as const;
const QUALIFIERS = [
  ["eq", "="],
  ["lt-loq", "<LOQ"],
  ["nd", "ND"],
  ["gt", ">"],
  ["detected", "Detected"],
  ["not-detected", "Not detected"],
] as const;
const SUMMARY = [
  ["delta9Thc", "Delta-9 THC"],
  ["thca", "THCA"],
  ["totalDelta9Thc", "Total delta-9 THC"],
  ["totalThc", "Total THC"],
  ["cbd", "CBD"],
  ["cbda", "CBDA"],
  ["totalCbd", "Total CBD"],
  ["totalCannabinoids", "Total cannabinoids"],
  ["totalTerpenes", "Total terpenes"],
] as const;

// ---------------------------------------------------------------- results

function Analytes({ path }: { path: string }) {
  const { draft, update, disabled, findings } = useDraft();
  const rows = (getPath(draft, path) as Obj[] | undefined) ?? [];
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const cols = [
    ["name", "Analyte"],
    ["value", "Result"],
    ["unit", "Unit"],
    ["lod", "LOD"],
    ["loq", "LOQ"],
  ] as const;
  const readFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0];
    if (f) setText(await f.text());
  };
  const doImport = () => {
    const r = parseAnalytes(text);
    setProblems(r.problems);
    if (r.analytes.length > 0) {
      update(path, r.analytes);
      if (r.problems.length === 0) {
        setImporting(false);
        setText("");
      }
    }
  };
  return (
    <div className="analytes">
      <p className="label" id={`${idOf(path)}-label`}>
        Analytes <span className="optional">(optional)</span>
      </p>
      {rows.length > 0 && (
        <table className="rows analyte-table" aria-labelledby={`${idOf(path)}-label`}>
          <thead>
            <tr>
              <th scope="col">Analyte</th>
              <th scope="col">Qualifier</th>
              {cols.slice(1).map(([, l]) => (
                <th key={l} scope="col">
                  {l}
                </th>
              ))}
              <th scope="col">Status</th>
              <th>
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
              <tr key={i}>
                <td>
                  <input
                    id={idOf(`${path}.${i}.name`)}
                    {...described(findings, `${path}.${i}.name`)}
                    aria-label={`Analyte, row ${i + 1}`}
                    disabled={disabled}
                    value={str(a["name"])}
                    onChange={(e) => update(`${path}.${i}.name`, e.currentTarget.value)}
                  />
                </td>
                <td>
                  <select
                    id={idOf(`${path}.${i}.qualifier`)}
                    {...described(findings, `${path}.${i}.qualifier`)}
                    aria-label={`Qualifier, row ${i + 1}`}
                    disabled={disabled}
                    value={str(a["qualifier"])}
                    onChange={(e) => update(`${path}.${i}.qualifier`, e.currentTarget.value)}
                  >
                    {QUALIFIERS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </td>
                {cols.slice(1).map(([k, l]) => (
                  <td key={k}>
                    <input
                      id={idOf(`${path}.${i}.${k}`)}
                      {...described(findings, `${path}.${i}.${k}`)}
                      aria-label={`${l}, row ${i + 1}`}
                      className={k === "unit" ? "unit" : "num"}
                      disabled={disabled}
                      value={str(a[k])}
                      onChange={(e) => update(`${path}.${i}.${k}`, e.currentTarget.value.trim())}
                    />
                  </td>
                ))}
                <td>
                  <select
                    id={idOf(`${path}.${i}.status`)}
                    {...described(findings, `${path}.${i}.status`)}
                    aria-label={`Status, row ${i + 1}`}
                    disabled={disabled}
                    value={str(a["status"])}
                    onChange={(e) =>
                      update(`${path}.${i}.status`, e.currentTarget.value || undefined)
                    }
                  >
                    <option value="">—</option>
                    <option value="pass">Pass</option>
                    <option value="fail">Fail</option>
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={disabled}
                    aria-label={`Remove analyte row ${i + 1}`}
                    onClick={() => {
                      const next = rows.filter((_, j) => j !== i);
                      update(path, next.length === 0 ? undefined : next);
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {findings
        .filter((f) => f.path.startsWith(`${path}.`))
        .map((f) => (
          <Note
            key={`${f.path}${f.message}`}
            finding={f}
            findings={findings}
            prefix={rowPart(f.path.slice(path.length + 1), [
              ...cols.map(([key, label]) => ({ key, label })),
              { key: "qualifier", label: "Qualifier" },
              { key: "status", label: "Status" },
            ])}
          />
        ))}
      {!disabled && (
        <div className="buttons">
          <button
            type="button"
            className="secondary small"
            onClick={() => update(path, [...rows, { qualifier: "eq" }])}
          >
            Add an analyte
          </button>
          <button
            type="button"
            className="secondary small"
            aria-expanded={importing}
            onClick={() => setImporting((v) => !v)}
          >
            Import from CSV or JSON…
          </button>
        </div>
      )}
      {importing && (
        <div className="import">
          <label htmlFor={`${idOf(path)}-import`}>
            Paste what your LIMS exports, or choose the file
          </label>
          <p className="hint">
            CSV with a header row naming the columns (analyte or name, result or value, unit, LOD,
            LOQ, limit, status), or a JSON array. A result of ND or &lt;LOQ is understood.
            {rows.length > 0 ? ` This replaces the ${rows.length} analytes above.` : ""}
          </p>
          <textarea
            id={`${idOf(path)}-import`}
            rows={6}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
          <input
            type="file"
            accept=".csv,.json,text/csv,application/json"
            aria-label="File to import"
            onChange={readFile}
          />
          <div className="buttons">
            <button type="button" className="small" onClick={doImport}>
              Import
            </button>
          </div>
          {problems.length > 0 && (
            <ul className="problems" aria-label="Rows not imported" role="alert">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Panels() {
  const { draft, update, disabled, findings } = useDraft();
  const panels = (getPath(draft, "results.panels") as Obj[] | undefined) ?? [];
  const used = new Set(panels.map((p) => str(p["code"])));
  const free = PANEL_CODES.filter((c) => !used.has(c));
  return (
    <div className="panels-editor">
      {panels.map((p, i) => {
        const base = `results.panels.${i}`;
        const mine = findings.filter((f) => f.path.startsWith(`${base}.`) || f.path === base);
        return (
          <section key={str(p["code"]) || i} className="panel-card" aria-label={`Panel ${i + 1}`}>
            <div className="panel-head">
              <h3>{PANEL_LABELS[p["code"] as keyof typeof PANEL_LABELS] ?? "New panel"}</h3>
              {!disabled && panels.length > 1 && (
                <button
                  type="button"
                  className="secondary small"
                  onClick={() =>
                    update(
                      "results.panels",
                      panels.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove panel
                </button>
              )}
            </div>
            <div className="grid">
              <DSelect
                path={`${base}.code`}
                label="Panel"
                options={opts(PANEL_CODES, PANEL_LABELS)}
              />
              <DSelect path={`${base}.status`} label="Outcome" options={PANEL_STATUS} />
              <DTime path={`${base}.analyzedAt`} label="Analyzed" />
              <DText path={`${base}.method.technique`} label="Method" hint="For example HPLC-DAD" />
              <DText path={`${base}.subcontractedTo`} label="Subcontracted to" />
            </div>
            <Analytes path={`${base}.analytes`} />
            {mine
              .filter((f) => !f.path.includes(".analytes") || f.path.endsWith(".analytes"))
              .filter(
                (f) =>
                  !/\.(code|status|analyzedAt|method\.technique|subcontractedTo)$/.test(f.path),
              )
              .map((f) => (
                <Note
                  key={`${f.path}${f.message}`}
                  finding={f}
                  findings={findings}
                  prefix={shownPath(f.path.slice(base.length + 1)) || "Panel"}
                />
              ))}
          </section>
        );
      })}
      {!disabled && free.length > 0 && (
        <button
          type="button"
          className="secondary small"
          onClick={() => update("results.panels", [...panels, { code: free[0], status: "tested" }])}
        >
          Add a panel
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- preview

/** The draft as a record the verifier's components can show, once it has the parts they read. */
export function previewable(draft: Obj): CoaRecord | undefined {
  const panels = getPath(draft, "results.panels");
  if (!getPath(draft, "report") || !getPath(draft, "sample") || !Array.isArray(panels)) {
    return undefined;
  }
  return draft as unknown as CoaRecord;
}

/** What a reader will see for this COA, drawn by the verifier's own components. */
export function Preview({
  record,
  note = "As readers will see it in the verifier, once it is approved and recorded.",
}: {
  record: CoaRecord | undefined;
  note?: string;
}) {
  return (
    <section className="preview" aria-label="Preview">
      <p className="preview-note">{note}</p>
      {record ? (
        <RecordPreview record={record} now={Math.floor(Date.now() / 1000)} />
      ) : (
        <p className="muted">Add the sample and at least one panel to see the preview.</p>
      )}
    </section>
  );
}

/** A finding's path, as a link that takes the focus to its field, or the nearest one there is. */
function FieldLink({ path }: { path: string }) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    for (let p = path; p !== ""; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "") {
      const el = document.getElementById(idOf(p));
      if (el) {
        el.focus();
        return;
      }
    }
  };
  return (
    <a href={`#${idOf(path)}`} onClick={go}>
      <code className="path">{shownPath(path)}</code>
    </a>
  );
}

// ---------------------------------------------------------------- a correction

/** What a correcting draft corrects, and why; the profile's checks on it appear with the rest. */
function Correction({
  of,
  value,
  disabled,
  onChange,
}: {
  of: string;
  value: Obj;
  disabled: boolean;
  onChange: (v: Obj) => void;
}) {
  const { findings } = useDraft();
  const set = (k: string, v: unknown) => onChange(setPath(value, k, v));
  const mine = findings.filter((f) => f.path.startsWith("report.supersedes"));
  const auth = value["authorization"] as Obj | undefined;
  return (
    <fieldset className="record-form correction">
      <legend>Correction</legend>
      <p>
        This draft corrects <Link href={`/coas/${of}`}>an earlier COA</Link>. Once it is approved
        and recorded, the verifier shows the earlier COA as replaced and sends readers here.
      </p>
      <div className="grid">
        <div className="field">
          <label htmlFor="cor-reasonCode">What kind of correction</label>
          <select
            id="cor-reasonCode"
            disabled={disabled}
            value={str(value["reasonCode"])}
            onChange={(e) => set("reasonCode", e.currentTarget.value)}
          >
            {SUPERSESSION_REASONS.map((r) => (
              <option key={r} value={r}>
                {SUPERSESSION_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cor-reason">What is being corrected, and why</label>
          <input
            id="cor-reason"
            {...described(findings, "report.supersedes.reason")}
            disabled={disabled}
            value={str(value["reason"])}
            onChange={(e) => set("reason", e.currentTarget.value)}
          />
        </div>
      </div>
      {(auth !== undefined || mine.some((f) => f.path === "report.supersedes.authorization")) && (
        <div className="grid">
          {(
            [
              ["authority", "Authorizing regulator", "text"],
              ["reference", "Authorization reference", "text"],
              ["date", "Authorization date", "date"],
            ] as const
          ).map(([k, l, t]) => (
            <div className="field" key={k}>
              <label htmlFor={`cor-${k}`}>{l}</label>
              <input
                id={`cor-${k}`}
                {...described(findings, `report.supersedes.authorization.${k}`)}
                type={t}
                disabled={disabled}
                value={str(auth?.[k])}
                onChange={(e) => set(`authorization.${k}`, e.currentTarget.value)}
              />
            </div>
          ))}
        </div>
      )}
      {mine.map((f) => (
        <Note key={`${f.path}${f.message}`} finding={f} findings={findings} />
      ))}
    </fieldset>
  );
}

// ---------------------------------------------------------------- the editor

const NO_INTAKE_REASONS = [
  ["legacy", "Issued before intakes were recorded"],
  ["intake-not-recorded", "The intake was not recorded"],
  ["other", "Another reason"],
] as const;

/** Paths the schema itself requires (spec 6.2.1), beyond those the profile adds. */
const SCHEMA_REQUIRED = new Set([
  "report.number",
  "report.issuedAt",
  "report.purpose",
  "report.result",
  "report.approvedBy",
  "lab.name",
  "sample.labSampleId",
  "sample.name",
  "sample.matrix",
  "results.panels",
]);

export function CoaEditor({
  api,
  me,
  coa,
  onChange,
  onReload,
}: {
  api: Api;
  me: Me;
  coa: CoaView;
  onChange: (v: CoaView) => void;
  onReload: () => void;
}) {
  const profile = useMemo(() => getProfile(me.org.profile), [me.org.profile]);
  const [draft, setDraft] = useState<Obj>(() => (coa.draft ?? {}) as Obj);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<string>();
  const [noIntakeReason, setNoIntakeReason] = useState("");
  const [previewing, setPreviewing] = useState(false);
  // A stamped draft's replacement is stamped too, unless the publisher says otherwise.
  const [replaceStamp, setReplaceStamp] = useState<"" | "page" | "corner">(() =>
    coa.file?.sourceSha256 ? "page" : "",
  );
  // A correction's reason (and authorization), saved with the draft (spec 6.3).
  const [supersession, setSupersession] = useState<Obj | null>(coa.supersession);
  const body = () => (coa.supersedesCoaId ? { draft, supersession } : { draft });
  const run = useStepUp();
  const mayEdit = can(me.roles, "coa:write");
  const mayApprove = can(me.roles, "coa:publish");
  const findings = useMemo(() => findingsOf(coa.findings), [coa.findings]);
  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");

  // The overall results the profile allows for this purpose (e.g. Texas: pass or fail on a
  // compliance COA), keeping the one chosen so the select never shows another than the draft has.
  const allowedResults = allowedValues(
    profile,
    "report.result",
    getPath(draft, "report.purpose") as Purpose | undefined,
  );
  const resultOptions = RESULT_OPTIONS.filter(
    ([v]) =>
      allowedResults === undefined ||
      allowedResults.includes(v) ||
      v === getPath(draft, "report.result"),
  );

  const required = (path: string) =>
    SCHEMA_REQUIRED.has(path) ||
    /^results\.panels\.\d+\.(code|status)$/.test(path) ||
    profile.requiredFields.some((r) => path === r || path.startsWith(`${r}.`)) ||
    (path === "parties" && profile.requiredParty !== undefined) ||
    (path === "report.expiresOn" && profile.expiryRequired);

  const ctx: DraftContext = {
    draft,
    update: (path, value) => {
      setDraft((d) => setPath(d, path, value));
      setDirty(true);
    },
    findings,
    required,
    disabled: !mayEdit,
  };

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e);
    } finally {
      setBusy(undefined);
    }
  };
  const save = () =>
    act("save", async () => {
      onChange(await api.send<CoaView>("PATCH", `/api/v1/coas/${coa.coaId}`, body()));
      setDirty(false);
    });
  const submit = () =>
    act("submit", async () => {
      if (dirty) {
        const saved = await api.send<CoaView>("PATCH", `/api/v1/coas/${coa.coaId}`, body());
        setDirty(false);
        onChange(saved);
        if (!saved.ready) return;
      }
      onChange(await api.post<CoaView>(`/api/v1/coas/${coa.coaId}/submit`));
    });
  const approve = () =>
    act("approve", async () => {
      await run(() =>
        api.post(`/api/v1/coas/${coa.coaId}/approve`, coa.intakeId ? {} : { noIntakeReason }),
      );
      onReload();
    });
  const replaceFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0];
    if (!f) return;
    await act("file", async () => {
      const form = new FormData();
      form.set("file", f, f.name);
      form.set("sha256", sha256Hex(new Uint8Array(await f.arrayBuffer())));
      if (replaceStamp) form.set("stamp", replaceStamp);
      onChange(await api.send<CoaView>("PATCH", `/api/v1/coas/${coa.coaId}`, form));
    });
  };

  const number = str(getPath(draft, "report.number"));
  const submitted = coa.state === "submitted";
  return (
    <Ctx.Provider value={ctx}>
      <Page title={number ? `COA ${number}` : "New COA draft"}>
        <div className="status-line">
          <StateBadge state={coa.state} />
          {submitted
            ? mayApprove
              ? "Submitted for approval. Check it, then approve it to record it on the blockchain."
              : "Submitted for approval. Editing it returns it to draft."
            : "A draft. Save to check it; submit it for approval when it has no errors."}
        </div>

        <div className="editor">
          <div className="editor-main">
            {previewing && <Preview record={previewable(draft)} />}
            <div hidden={previewing}>
              {coa.supersedesCoaId && (
                <Correction
                  of={coa.supersedesCoaId}
                  value={supersession ?? {}}
                  disabled={!mayEdit}
                  onChange={(v) => {
                    setSupersession(v);
                    setDirty(true);
                  }}
                />
              )}
              <fieldset className="record-form">
                <legend>Report</legend>
                <div className="grid">
                  <DText path="report.number" label="Report number" />
                  <DTime path="report.issuedAt" label="Issued" />
                  <DSelect
                    path="report.purpose"
                    label="Purpose"
                    options={opts(PURPOSES, PURPOSE_LABELS)}
                  />
                  <DSelect
                    path="report.result"
                    label="Overall result"
                    options={resultOptions}
                    blank="Choose, as the PDF states"
                  />
                  <DText path="report.expiresOn" label="Expires on" type="date" />
                  <DText
                    path="report.language"
                    label="Language of the report (optional, e.g. es)"
                  />
                </div>
                <DList
                  path="report.approvedBy"
                  label="Signed by"
                  hint="The people whose approval the COA states, as printed on it."
                  columns={[
                    { key: "name", label: "Name" },
                    { key: "title", label: "Title" },
                  ]}
                  addLabel="Add a signatory"
                />
              </fieldset>

              <fieldset className="record-form">
                <legend>Sample</legend>
                <div className="grid">
                  <DText path="sample.labSampleId" label="Lab sample ID" />
                  <DText path="sample.name" label="Product name" />
                  <DSelect
                    path="sample.matrix"
                    label="Type of product"
                    options={opts(MATRICES, MATRIX_LABELS)}
                    blank="Choose…"
                  />
                  <DText path="sample.strain" label="Strain" />
                  <DText path="sample.batch.number" label="Batch or lot number" />
                  <DTime path="sample.collectedAt" label="Collected" />
                  <DTime path="sample.receivedAt" label="Received" />
                  <DSelect
                    path="sample.collectedBy"
                    label="Collected by"
                    blank="Not stated"
                    options={[
                      ["lab", "The lab"],
                      ["client", "The client"],
                      ["third-party", "A third party"],
                    ]}
                  />
                  <DText path="sample.sampler.name" label="Sampler's name" />
                  <DText path="sample.sampler.id" label="Sampler's ID" />
                </div>
                <p className="hint">
                  Tracking:{" "}
                  {getPath(draft, "sample.tracking")
                    ? `${str(getPath(draft, "sample.tracking.scheme"))} ${str(getPath(draft, "sample.tracking.id"))} (${str(getPath(draft, "sample.tracking.jurisdiction"))}), from the intake`
                    : "none, so readers will see that this COA's batch history is unavailable"}
                  {coa.intakeId && (
                    <>
                      {" "}
                      · <Link href={`/intakes/${coa.intakeId}`}>the intake</Link>
                    </>
                  )}
                </p>
              </fieldset>

              <fieldset className="record-form">
                <legend>Lab and parties</legend>
                <div className="grid">
                  <DText path="lab.name" label="Lab name" />
                  <DText path="lab.address" label="Lab address" />
                </div>
                <DList
                  path="lab.licenses"
                  label="Lab licences"
                  columns={[
                    { key: "jurisdiction", label: "Jurisdiction" },
                    { key: "number", label: "Number" },
                  ]}
                  addLabel="Add a licence"
                />
                <DList
                  path="parties"
                  label="Parties"
                  hint={
                    profile.requiredParty
                      ? `The ${profile.name} profile needs a ${profile.requiredParty.roles.join(" or ")}${profile.requiredParty.withAddress ? " with an address" : ""}.`
                      : undefined
                  }
                  columns={[
                    { key: "role", label: "Role", options: opts(PARTY_ROLES, PARTY_LABELS) },
                    { key: "name", label: "Name" },
                    { key: "license", label: "Licence" },
                    { key: "address", label: "Address" },
                  ]}
                  addLabel="Add a party"
                />
              </fieldset>

              <fieldset className="record-form">
                <legend>Results</legend>
                <div className="grid">
                  <DSelect
                    path="results.basis"
                    label="Basis"
                    blank="Not stated"
                    options={[
                      ["as-received", "As received"],
                      ["dry-weight", "Dry weight"],
                    ]}
                  />
                </div>
                <h3>Summary values</h3>
                <div className="grid summary">
                  {SUMMARY.map(([k, l]) => (
                    <DQuantity key={k} path={`results.summary.${k}`} label={l} />
                  ))}
                </div>
                <h3>Panels</h3>
                <Panels />
              </fieldset>

              <EvidenceLinks
                api={api}
                links={evidenceOf(draft)}
                sample={str(getPath(draft, "sample.labSampleId"))}
                disabled={!mayEdit}
                onChange={(links) => ctx.update("evidence", links.length > 0 ? links : undefined)}
              />

              <fieldset className="record-form">
                <legend>The PDF</legend>
                {coa.file && (
                  <p>
                    {coa.file.name}, fingerprint <Hash value={coa.file.sha256} />{" "}
                    <a href={`/api/v1/coas/${coa.coaId}/file`} target="_blank" rel="noopener">
                      Open
                    </a>
                  </p>
                )}
                {coa.file?.sourceSha256 && (
                  <p className="hint">
                    Stamped with its QR code by the service; the original's fingerprint{" "}
                    <Hash value={coa.file.sourceSha256} /> is kept with it. Open it to check the
                    layout before it is approved.
                  </p>
                )}
                {!coa.file && (
                  <p className={mayEdit ? "problem" : "muted"}>
                    {coa.supersedesCoaId
                      ? "A correction needs its own PDF: upload the corrected COA."
                      : "No PDF yet."}
                  </p>
                )}
                {mayEdit && (
                  <>
                    <label htmlFor="replace-file">
                      {coa.file ? "Replace the PDF" : "Upload the COA (PDF)"}
                    </label>
                    <input
                      id="replace-file"
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={replaceFile}
                    />
                    <p role="status" className="muted">
                      {busy === "file" ? "Uploading the PDF…" : ""}
                    </p>
                    <label htmlFor="replace-stamp">The QR code on the new PDF</label>
                    <select
                      id="replace-stamp"
                      value={replaceStamp}
                      onChange={(e) =>
                        setReplaceStamp(e.currentTarget.value as "" | "page" | "corner")
                      }
                    >
                      <option value="">Already on it, or on the packaging</option>
                      <option value="page">Add a page at the end</option>
                      <option value="corner">Add it to the first page's corner</option>
                    </select>
                  </>
                )}
              </fieldset>
            </div>
          </div>

          <aside className="editor-side" aria-label="Checks and actions">
            <div className="panel sticky">
              <h2>Checks</h2>
              {dirty && <p className="muted">Unsaved changes. Save to check them.</p>}
              {/* Said again after each save (WCAG 4.1.3). */}
              <p role="status" className={!dirty && errors.length === 0 ? "ok-note" : undefined}>
                {dirty
                  ? ""
                  : errors.length === 0
                    ? "No errors: ready to submit."
                    : `${errors.length} ${errors.length === 1 ? "error" : "errors"} to fix before submitting.`}
              </p>
              {errors.length > 0 && (
                <ul className="findings" aria-label="Errors">
                  {errors.map((f) => (
                    <li key={`${f.path}${f.message}`} className="problem">
                      {f.path && <FieldLink path={f.path} />} {sentence(f.message)}
                      {f.citation && <span className="citation"> ({f.citation})</span>}
                    </li>
                  ))}
                </ul>
              )}
              {warnings.length > 0 && (
                <>
                  <h3>Worth checking</h3>
                  <ul className="findings" aria-label="Warnings">
                    {warnings.map((f) => (
                      <li key={`${f.path}${f.message}`}>
                        {f.path && <code className="path">{f.path}</code>} {sentence(f.message)}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <ErrorNote error={error} />
              <div className="buttons stack">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setPreviewing((v) => !v)}
                >
                  {previewing ? "Back to editing" : "Preview as readers see it"}
                </button>
              </div>
              {mayEdit && (
                <div className="buttons stack">
                  <button type="button" className="secondary" disabled={!!busy} onClick={save}>
                    {busy === "save" ? "Saving…" : "Save draft"}
                  </button>
                  {!submitted && (
                    <button
                      type="button"
                      disabled={!!busy || (!dirty && errors.length > 0)}
                      onClick={submit}
                    >
                      {busy === "submit" ? "Submitting…" : "Submit for approval"}
                    </button>
                  )}
                </div>
              )}
              {submitted && mayApprove && (
                <div className="approve">
                  {!coa.intakeId && (
                    <>
                      <label htmlFor="no-intake">Why there is no intake</label>
                      <select
                        id="no-intake"
                        value={noIntakeReason}
                        onChange={(e) => setNoIntakeReason(e.currentTarget.value)}
                      >
                        <option value="">Choose…</option>
                        {NO_INTAKE_REASONS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={!!busy || dirty || (!coa.intakeId && noIntakeReason === "")}
                    onClick={approve}
                  >
                    {busy === "approve" ? "Approving…" : "Approve and record"}
                  </button>
                  <p className="hint">
                    Approval freezes the COA and records it on the blockchain. It cannot be edited
                    afterwards, only corrected by a new COA or withdrawn.
                  </p>
                </div>
              )}
              {coa.submittedAt && <p className="hint">Submitted {when(coa.submittedAt)}.</p>}
            </div>
          </aside>
        </div>
      </Page>
    </Ctx.Provider>
  );
}
