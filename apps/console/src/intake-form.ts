// The new-intake form's values, and the intake the API is sent from them (spec 6.2.2). Kept apart
// from the page so the rules are tested without a browser.
import {
  type JurisdictionProfile,
  type MATRICES,
  type PANEL_CODES,
  type PURPOSES,
  type TRACKING_SCHEMES,
  validateIntakeDraft,
} from "@vcoa/core";
import { toTimestamp } from "./labels.ts";

export interface IntakeForm {
  labSampleId: string;
  name: string;
  matrix: (typeof MATRICES)[number] | "";
  purpose: (typeof PURPOSES)[number];
  receivedAt: string;
  scheme: (typeof TRACKING_SCHEMES)[number] | "";
  jurisdiction: string;
  trackingId: string;
  samplePackageId: string;
  batchNumber: string;
  collectedAt: string;
  collectedBy: "" | "lab" | "client" | "third-party";
  containerCount: string;
  condition: "" | "accepted" | "accepted-with-deviation" | "rejected";
  conditionNotes: string;
  clientName: string;
  clientLicense: string;
  panels: (typeof PANEL_CODES)[number][];
}

/** A blank form, with the profile's tracking scheme and jurisdiction filled in. */
export function blankIntake(profile: JurisdictionProfile, receivedAt: string): IntakeForm {
  const scheme =
    profile.trackingSchemes.default ??
    (profile.trackingSchemes.required ? (profile.trackingSchemes.offered[0] ?? "") : "");
  return {
    labSampleId: "",
    name: "",
    matrix: "",
    purpose: "compliance",
    receivedAt,
    scheme,
    jurisdiction: profile.jurisdiction ?? "",
    trackingId: "",
    samplePackageId: "",
    batchNumber: "",
    collectedAt: "",
    collectedBy: "",
    containerCount: "",
    condition: "",
    conditionNotes: "",
    clientName: "",
    clientLicense: "",
    panels: [],
  };
}

const text = (v: string) => {
  const t = v.trim();
  return t === "" ? undefined : t;
};

/** The request body: the intake record without the envelope the service adds. */
export function intakeBody(f: IntakeForm): Record<string, unknown> {
  const sample: Record<string, unknown> = {
    labSampleId: f.labSampleId.trim(),
    matrix: f.matrix,
  };
  const name = text(f.name);
  if (name) sample["name"] = name;
  if (f.scheme !== "") {
    const tracking: Record<string, unknown> = {
      scheme: f.scheme,
      jurisdiction: f.jurisdiction.trim().toUpperCase(),
      id: f.trackingId.trim(),
    };
    const pkg = text(f.samplePackageId);
    if (pkg) tracking["samplePackageId"] = pkg;
    sample["tracking"] = tracking;
  }
  const batch = text(f.batchNumber);
  if (batch) sample["batch"] = { number: batch };
  const collectedAt = toTimestamp(f.collectedAt);
  if (collectedAt) sample["collectedAt"] = collectedAt;
  if (f.collectedBy !== "") sample["collectedBy"] = f.collectedBy;
  if (f.containerCount.trim() !== "") sample["containerCount"] = Number(f.containerCount);
  if (f.condition !== "") sample["condition"] = f.condition;
  const notes = text(f.conditionNotes);
  if (notes) sample["conditionNotes"] = notes;

  const body: Record<string, unknown> = { purpose: f.purpose, sample };
  const receivedAt = toTimestamp(f.receivedAt);
  if (receivedAt) body["receivedAt"] = receivedAt;
  const client = text(f.clientName);
  if (client) {
    const party: Record<string, unknown> = { role: "client", name: client };
    const license = text(f.clientLicense);
    if (license) party["license"] = license;
    body["parties"] = [party];
  }
  if (f.panels.length > 0) body["requestedPanels"] = f.panels;
  return body;
}

/** What the profile says about the form as it stands, by form field. */
export function intakeProblems(profile: JurisdictionProfile, f: IntakeForm): Map<string, string> {
  const found = new Map<string, string>();
  if (f.scheme === "" && profile.trackingSchemes.required) {
    found.set("trackingId", "This profile needs a tracking key");
  }
  if (f.scheme !== "" && f.trackingId.trim() !== "") {
    for (const e of validateIntakeDraft(profile, intakeBody(f)).errors) {
      const field = e.path === "sample.tracking.scheme" ? "scheme" : "trackingId";
      found.set(field, e.message.charAt(0).toUpperCase() + e.message.slice(1));
    }
  }
  return found;
}
