// A COA draft (spec 6.2.1, without the envelope the service adds): starting one from its intake,
// reading and writing fields by path, and importing analytes from CSV or JSON. No browser needed,
// so all of it is tested on its own.

export type Obj = Record<string, unknown>;

/** The value at a dotted path, e.g. `report.number` or `results.panels.0.status`. */
export function getPath(o: unknown, path: string): unknown {
  let cur = o;
  for (const p of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Obj)[p];
  }
  return cur;
}

/**
 * A copy of `o` with the value at `path` replaced. An empty string or undefined removes the key,
 * and an object left empty by that is removed too, so a draft never holds empty values the
 * schema would refuse.
 */
export function setPath<T>(o: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const key = head as string;
  const isIndex = /^\d+$/.test(key);
  const base: Obj | unknown[] = Array.isArray(o)
    ? [...o]
    : o !== null && typeof o === "object"
      ? { ...(o as Obj) }
      : isIndex
        ? []
        : {};
  const next =
    rest.length === 0
      ? value
      : setPath(
          (base as Obj)[key] ?? (/^\d+$/.test(rest[0] as string) ? [] : {}),
          rest.join("."),
          value,
        );
  const empty =
    next === undefined ||
    next === "" ||
    (next !== null &&
      typeof next === "object" &&
      !Array.isArray(next) &&
      Object.keys(next as Obj).length === 0);
  if (Array.isArray(base)) {
    base[Number(key)] = next;
  } else if (empty) {
    delete (base as Obj)[key];
  } else {
    (base as Obj)[key] = next;
  }
  return base as T;
}

interface IntakeRecord {
  receivedAt: string;
  purpose: string;
  sample: Obj & { labSampleId: string; matrix: string; name?: string };
  parties?: Obj[];
  requestedPanels?: string[];
}

export interface LabDetails {
  name: string;
  licenses: { jurisdiction: string; number: string }[];
  accreditations?: { standard: string; body: string; certificate: string }[];
}

/** The draft a new COA starts from: what its intake already says, and the lab's own details. */
export function draftFromIntake(
  intake: IntakeRecord | undefined,
  lab: LabDetails,
  issuedAt: string,
): Obj {
  const s = intake?.sample;
  const sample: Obj = {};
  if (s) {
    for (const k of [
      "labSampleId",
      "name",
      "matrix",
      "tracking",
      "batch",
      "sampleSize",
      "collectedAt",
      "collectedBy",
    ]) {
      if (s[k] !== undefined) sample[k] = s[k];
    }
    sample["receivedAt"] = intake.receivedAt;
  }
  const draft: Obj = {
    report: {
      number: "",
      issuedAt,
      purpose: intake?.purpose ?? "compliance",
      // No overall result until the publisher chooses one from the PDF: a default of Pass
      // could be approved unread (plan P10.6, known limitations).
      approvedBy: [],
    },
    lab: {
      name: lab.name,
      licenses: lab.licenses,
      ...(lab.accreditations?.length ? { accreditations: lab.accreditations } : {}),
    },
    sample,
    results: {
      panels: (intake?.requestedPanels ?? ["cannabinoids"]).map((code) => ({
        code,
        status: "tested",
      })),
    },
  };
  if (intake?.parties?.length) draft["parties"] = intake.parties;
  return draft;
}

// ---------------------------------------------------------------- analyte import

const QUALIFIERS = ["eq", "lt-loq", "nd", "gt", "detected", "not-detected"] as const;
const DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

/** What people write in a qualifier or result column, to the protocol's qualifier. */
function qualifierOf(raw: string, value: string | undefined): string | undefined {
  const r = raw.trim().toLowerCase();
  if (r === "") return value === undefined ? undefined : "eq";
  if ((QUALIFIERS as readonly string[]).includes(r)) return r;
  if (r === "<loq" || r === "< loq" || r === "loq") return "lt-loq";
  if (r === "nd" || r === "n.d." || r === "not detected") return "nd";
  if (r === ">" || r === "gt") return "gt";
  if (r === "=") return "eq";
  return undefined;
}

/** A decimal as the protocol writes it: "0.210" stays, "1,234.5" and ".5" are tidied. */
function decimalOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let t = raw.trim().replace(/,/g, "");
  if (t === "") return undefined;
  if (t.startsWith(".")) t = `0${t}`;
  if (t.startsWith("-.")) t = `-0${t.slice(1)}`;
  return DECIMAL.test(t) ? t : undefined;
}

/** One line of CSV, with quoted fields. */
function csvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

const HEADERS: Record<string, string> = {
  name: "name",
  analyte: "name",
  compound: "name",
  key: "key",
  cas: "cas",
  qualifier: "qualifier",
  result: "value",
  value: "value",
  amount: "value",
  unit: "unit",
  units: "unit",
  uncertainty: "uncertainty",
  lod: "lod",
  loq: "loq",
  limit: "limit",
  "action limit": "limit",
  status: "status",
  "pass/fail": "status",
};

export interface Imported {
  analytes: Obj[];
  /** One line per row that could not be read, by row number. */
  problems: string[];
}

/** Analytes from a row's fields, by protocol name; problems are reported, not guessed. */
function analyteFrom(
  fields: Record<string, string | undefined>,
  where: string,
  problems: string[],
) {
  const name = fields["name"]?.trim();
  if (!name) {
    problems.push(`${where}: no analyte name`);
    return undefined;
  }
  const rawValue = fields["value"]?.trim() ?? "";
  // A result column may hold "ND" or "<LOQ" instead of a number.
  const valueIsWord = rawValue !== "" && decimalOf(rawValue) === undefined;
  const value = valueIsWord ? undefined : decimalOf(rawValue);
  const qualifier = qualifierOf(fields["qualifier"] ?? (valueIsWord ? rawValue : ""), value);
  if (qualifier === undefined) {
    problems.push(`${where} (${name}): no result or qualifier that can be read`);
    return undefined;
  }
  if ((qualifier === "eq" || qualifier === "gt") && value === undefined) {
    problems.push(`${where} (${name}): a number is needed`);
    return undefined;
  }
  const a: Obj = { name, qualifier };
  if (value !== undefined) a["value"] = value;
  for (const k of ["key", "cas", "unit"] as const) {
    const v = fields[k]?.trim();
    if (v) a[k] = v;
  }
  for (const k of ["uncertainty", "lod", "loq"] as const) {
    const d = decimalOf(fields[k]);
    if (d !== undefined) a[k] = d;
  }
  const limit = decimalOf(fields["limit"]);
  if (limit !== undefined && a["unit"] !== undefined)
    a["limit"] = { value: limit, unit: a["unit"] };
  const status = fields["status"]?.trim().toLowerCase();
  if (status === "pass" || status === "fail") a["status"] = status;
  return a;
}

/**
 * Analytes from text a LIMS exports: CSV with a header row (name, result or value, unit,
 * qualifier, lod, loq, limit, status, ...), or a JSON array of analyte objects.
 */
export function parseAnalytes(text: string): Imported {
  const problems: string[] = [];
  const analytes: Obj[] = [];
  const t = text.trim();
  if (t === "") return { analytes, problems: ["nothing to import"] };
  if (t.startsWith("[")) {
    let rows: unknown;
    try {
      rows = JSON.parse(t);
    } catch {
      return { analytes, problems: ["the JSON could not be read"] };
    }
    if (!Array.isArray(rows)) return { analytes, problems: ["expected a JSON array of analytes"] };
    rows.forEach((r, i) => {
      if (r === null || typeof r !== "object") {
        problems.push(`item ${i + 1}: not an object`);
        return;
      }
      const o = r as Obj;
      const fields: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(o)) {
        const key = HEADERS[k.toLowerCase()] ?? k;
        if (typeof v === "string" || typeof v === "number") fields[key] = String(v);
        else if (key === "limit" && v && typeof v === "object") {
          fields["limit"] = String((v as Obj)["value"] ?? "");
          fields["unit"] ??= String((v as Obj)["unit"] ?? "");
        }
      }
      const a = analyteFrom(fields, `item ${i + 1}`, problems);
      if (a) analytes.push(a);
    });
    return { analytes, problems };
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = csvLine(lines[0] as string).map((h) => HEADERS[h.toLowerCase()] ?? "");
  if (!header.includes("name")) {
    return {
      analytes,
      problems: ["the first line must name the columns, including name or analyte"],
    };
  }
  lines.slice(1).forEach((line, i) => {
    const cells = csvLine(line);
    // An unquoted comma, as in 1,234.5, shifts every column after it; never guess which.
    if (cells.length > header.length) {
      problems.push(
        `line ${i + 2}: more cells than columns; quote any value with a comma, as in "1,234.5"`,
      );
      return;
    }
    const fields: Record<string, string | undefined> = {};
    header.forEach((h, j) => {
      if (h !== "") fields[h] = cells[j];
    });
    const a = analyteFrom(fields, `line ${i + 2}`, problems);
    if (a) analytes.push(a);
  });
  return { analytes, problems };
}

// ---------------------------------------------------------------- evidence (spec 6.2 `evidence`)

/** A COA's link to an evidence leaf: the leaf, its kind, and an optional label for readers. */
export interface EvidenceLink {
  leaf: string;
  kind: string;
  label?: string;
}

/** The evidence a draft links, leaving out anything that is not a link. */
export function evidenceOf(draft: unknown): EvidenceLink[] {
  const v = getPath(draft, "evidence");
  if (!Array.isArray(v)) return [];
  return v.filter(
    (e): e is EvidenceLink =>
      e !== null && typeof e === "object" && typeof (e as Obj)["leaf"] === "string",
  );
}

/** The list with this link at the end, unless its leaf is already linked. */
export function withEvidence(list: readonly EvidenceLink[], link: EvidenceLink): EvidenceLink[] {
  return list.some((e) => e.leaf === link.leaf) ? [...list] : [...list, link];
}

export function withoutEvidence(list: readonly EvidenceLink[], leaf: string): EvidenceLink[] {
  return list.filter((e) => e.leaf !== leaf);
}

/** The list with one link's label changed; an empty label is removed. */
export function relabelEvidence(
  list: readonly EvidenceLink[],
  leaf: string,
  label: string,
): EvidenceLink[] {
  return list.map((e) => {
    if (e.leaf !== leaf) return e;
    const { label: _, ...rest } = e;
    return label.trim() === "" ? rest : { ...rest, label };
  });
}

/** A label from what a leaf says about itself: its instrument and its run ("LC-7, run-42"). */
export function evidenceLabel(leaf: {
  kind: string;
  source?: { instrument?: string } | null;
  firstPath?: string | null;
}): string | undefined {
  const parts: string[] = [];
  if (leaf.source?.instrument) parts.push(leaf.source.instrument);
  const run = leaf.firstPath?.split("/")[0];
  if (run && leaf.kind !== "audit-log") parts.push(run);
  return parts.length > 0 ? parts.join(", ") : undefined;
}
