// Words for the protocol's codes, as lab staff say them. The codes themselves come from core.
import type {
  MATRICES,
  PANEL_CODES,
  PARTY_ROLES,
  PURPOSES,
  REVOCATION_REASON_CODES,
  SUPERSESSION_REASONS,
  TRACKING_SCHEMES,
} from "@vcoa/core";

type Labels<T extends string | number> = Readonly<Record<T, string>>;

export const PURPOSE_LABELS: Labels<(typeof PURPOSES)[number]> = {
  compliance: "Compliance",
  rnd: "Research and development",
  retest: "Retest",
  qa: "Quality assurance",
  regulatory: "Regulatory",
  other: "Other",
};

export const MATRIX_LABELS: Labels<(typeof MATRICES)[number]> = {
  flower: "Flower",
  preroll: "Pre-roll",
  "infused-preroll": "Infused pre-roll",
  concentrate: "Concentrate",
  vape: "Vape",
  edible: "Edible",
  beverage: "Beverage",
  tincture: "Tincture",
  topical: "Topical",
  capsule: "Capsule",
  "plant-material": "Plant material",
  "cotton-lint": "Cotton lint",
  cottonseed: "Cottonseed",
  other: "Other",
};

export const PANEL_LABELS: Labels<(typeof PANEL_CODES)[number]> = {
  cannabinoids: "Cannabinoids",
  terpenes: "Terpenes",
  pesticides: "Pesticides",
  "heavy-metals": "Heavy metals",
  microbials: "Microbials",
  mycotoxins: "Mycotoxins",
  "residual-solvents": "Residual solvents",
  moisture: "Moisture",
  "water-activity": "Water activity",
  "foreign-material": "Foreign material",
  hvi: "Fiber properties (HVI)",
  other: "Other",
};

export const SCHEME_LABELS: Labels<(typeof TRACKING_SCHEMES)[number]> = {
  metrc: "Metrc",
  biotrack: "BioTrack",
  ccrs: "CCRS (Washington)",
  lot: "Lot number",
  pbi: "Permanent bale ID (PBI)",
  other: "Other",
};

export const PARTY_LABELS: Labels<(typeof PARTY_ROLES)[number]> = {
  client: "Client",
  distributor: "Distributor",
  cultivator: "Cultivator",
  manufacturer: "Manufacturer",
  processor: "Processor",
  ginner: "Ginner",
  warehouse: "Warehouse",
  merchant: "Merchant",
  mill: "Mill",
  other: "Other",
};

export const REVOCATION_LABELS: Labels<(typeof REVOCATION_REASON_CODES)[number]> = {
  1: "Entered in error",
  2: "Sample or data found invalid",
  3: "Directed by a regulator",
  4: "Duplicate",
  5: "Clean-up after a key compromise",
  255: "Other",
};

export const SUPERSESSION_LABELS: Labels<(typeof SUPERSESSION_REASONS)[number]> = {
  "minor-correction": "A minor correction (the results do not change)",
  "result-correction": "A correction to the results",
  administrative: "An administrative change",
  other: "Another reason",
};

/** Business states of intakes and COAs, and how sure the chain is of them. */
export const STATE_LABELS: Readonly<Record<string, string>> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved, recording",
  queued: "Recording",
  recorded: "Recorded",
  finalized: "Final",
  superseded: "Replaced",
  revoked: "Withdrawn",
  failed: "Failed to record",
  unpublished: "Unpublished",
  waiting: "Waiting for its batch",
  batched: "In a batch, recording",
};

export const STATE_TONE: Readonly<Record<string, "ok" | "progress" | "warn" | "bad" | "plain">> = {
  draft: "plain",
  submitted: "progress",
  approved: "progress",
  queued: "progress",
  recorded: "ok",
  finalized: "ok",
  superseded: "warn",
  revoked: "bad",
  failed: "bad",
  unpublished: "warn",
  waiting: "progress",
  batched: "progress",
};

/** Evidence leaf kinds (spec 6.4). */
export const EVIDENCE_KIND_LABELS: Readonly<Record<string, string>> = {
  "raw-data": "Raw data",
  sequence: "Sequence",
  calibration: "Calibration",
  qc: "Quality control",
  worksheet: "Worksheet",
  "audit-log": "Audit-log checkpoint",
  document: "Document",
  "bale-record": "Bale record",
  other: "Other",
};

/** A timestamp as the lab's staff read it: local date and time, to the minute. */
export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A protocol timestamp (UTC, whole seconds) from a datetime-local field's value. */
export function toTimestamp(local: string): string | undefined {
  if (local === "") return undefined;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? undefined : `${d.toISOString().slice(0, 19)}Z`;
}

/** Now, as a datetime-local field's value. */
export function localNow(at = new Date()): string {
  const shifted = new Date(at.getTime() - at.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
