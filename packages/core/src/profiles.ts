// Jurisdiction profiles, spec section 9.9. A profile is configuration that makes the console
// ask for the right things. It never changes what verifies.
import { z } from "zod";
import { normalizeTrackingId } from "./batch-ref.ts";
import { ProtocolError } from "./errors.ts";
import { JurisdictionSchema } from "./scalars.ts";
import { PANEL_CODES, PARTY_ROLES, PURPOSES, type Purpose, TRACKING_SCHEMES } from "./schemas.ts";

const QR_MODES = ["as-is", "reserved-link", "stamped"] as const;

export const JurisdictionProfileSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  /** Absent for a profile that applies anywhere. */
  jurisdiction: JurisdictionSchema.optional(),
  trackingSchemes: z.strictObject({
    offered: z.array(z.enum(TRACKING_SCHEMES)).min(1),
    default: z.enum(TRACKING_SCHEMES).optional(),
    required: z.boolean(),
    /** What the console tells the user to enter as the id. */
    idHint: z.string().optional(),
  }),
  /** Record paths the console insists on, dotted, e.g. `report.expiresOn`. */
  requiredFields: z.array(z.string()),
  /**
   * Record paths limited to some of the values the schema allows, e.g. an overall result that
   * must be pass or fail; for reports of the given purposes only, when `purposes` is set.
   */
  restrictedValues: z
    .array(
      z.strictObject({
        path: z.string(),
        values: z.array(z.string()).min(1),
        purposes: z.array(z.enum(PURPOSES)).min(1).optional(),
      }),
    )
    .optional(),
  /** At least one party with one of these roles, with an address when `withAddress`. */
  requiredParty: z
    .strictObject({ roles: z.array(z.enum(PARTY_ROLES)).min(1), withAddress: z.boolean() })
    .optional(),
  /**
   * The analyte keys a panel is expected to use, so that two labs spell one measurement one way:
   * `key`, a name for the reader, and the units it is given in, if they are fixed. A key outside
   * the list, or a unit outside its own, is a warning, never an error: the schema leaves analyte
   * keys free, and a profile never changes what verifies.
   */
  analyteKeys: z
    .partialRecord(
      z.enum(PANEL_CODES),
      z
        .array(
          z.strictObject({
            key: z.string().regex(/^[a-z][A-Za-z0-9]*$/),
            name: z.string().min(1),
            units: z.array(z.string().min(1)).min(1).optional(),
          }),
        )
        .min(1),
    )
    .optional(),
  /** Each tested panel needs `analyzedAt`. */
  analysisDateRequired: z.boolean(),
  /** Warn when analytes are entered without a method, LOD or LOQ, or uncertainty. */
  askForMethodDetail: z.boolean(),
  qrMode: z.strictObject({ default: z.enum(QR_MODES), fallback: z.enum(QR_MODES).optional() }),
  expiryRequired: z.boolean(),
  supersessionAuthorization: z.enum(["never", "always", "when-results-change"]),
  resultCorrectionAllowed: z.boolean(),
  minimumRetentionYears: z.int().min(0),
  /** Setting name to the rules it comes from. */
  citations: z.record(z.string(), z.string()),
  /** Where the profile's reading of the rules is not settled. */
  notes: z.array(z.string()).optional(),
});

export type JurisdictionProfile = z.infer<typeof JurisdictionProfileSchema>;

const TAC = "25 TAC Chapter 300 as amended effective 2026-03-31 (re-read 2026-11-19)";

export const PROFILES: Readonly<Record<string, JurisdictionProfile>> = {
  generic: {
    id: "generic",
    name: "Generic",
    trackingSchemes: { offered: [...TRACKING_SCHEMES], required: false },
    requiredFields: [],
    analysisDateRequired: false,
    askForMethodDetail: false,
    qrMode: { default: "as-is" },
    expiryRequired: false,
    supersessionAuthorization: "never",
    resultCorrectionAllowed: true,
    minimumRetentionYears: 0,
    citations: {},
  },
  "cotton-classing": {
    id: "cotton-classing",
    name: "Cotton classing and bale records",
    trackingSchemes: {
      offered: ["lot", "pbi"],
      default: "lot",
      required: true,
      idHint:
        "For a lot: the gin's code or the producer's identifier, then |, then the lot number. For one bale: its twelve-digit Permanent Bale Identification (PBI) number",
    },
    requiredFields: ["sample.tracking", "sample.receivedAt"],
    restrictedValues: [{ path: "sample.matrix", values: ["cotton-lint", "cottonseed"] }],
    analyteKeys: {
      hvi: [
        { key: "micronaire", name: "Micronaire" },
        { key: "length", name: "Staple length", units: ["in", "mm"] },
        { key: "strength", name: "Strength", units: ["g/tex"] },
        { key: "uniformity", name: "Length uniformity", units: ["%"] },
        { key: "color", name: "Color grade" },
        { key: "leaf", name: "Leaf grade" },
        { key: "rd", name: "Reflectance (Rd)", units: ["%"] },
        { key: "plusB", name: "Yellowness (+b)" },
        { key: "trash", name: "Trash" },
      ],
    },
    analysisDateRequired: false,
    askForMethodDetail: false,
    qrMode: { default: "as-is" },
    expiryRequired: false,
    supersessionAuthorization: "never",
    resultCorrectionAllowed: true,
    minimumRetentionYears: 0,
    citations: {
      trackingSchemes:
        "National Cotton Council, Permanent Bale ID Tag Numbering System (https://www.cotton.org/tech/bale/pbi-tag.cfm): a PBI number is twelve digits, a five-digit gin code and a seven-digit gin bale number",
      analyteKeys:
        "USDA AMS Cotton and Tobacco Program, classification by HVI instruments: length, strength, length uniformity, micronaire, color and trash (https://www.ams.usda.gov/sites/default/files/media/NationalDatabase-Overview.pdf)",
    },
    notes: [
      "A profile of practice, not of a rule. No regulator sets what a cotton classing certificate or a bale record must say, so nothing here is required by law; the settings ask for what lets the gin, the classing office, the warehouse and the mill read one another's records the same way. Unlike the Texas profile, its settings are not cited to a rule, and they are this prototype's reading, to be settled with the co-op and the classing office.",
      "The analyte keys are a recommendation: a key outside the list is a warning. The list is the HVI measurements the classing literature names, with the keys this project chose; a classing office's own data may name more, which would be added here.",
      "No retention period, expiry, or supersession authorization is set: none is known for cotton records.",
    ],
  },
  "us-tx-hemp": {
    id: "us-tx-hemp",
    name: "Texas consumable hemp",
    jurisdiction: "US-TX",
    trackingSchemes: {
      offered: ["lot"],
      default: "lot",
      required: true,
      idHint:
        "The producer's Texas consumable-hemp licence or registration number, then |, then the lot number",
    },
    requiredFields: [
      "report.expiresOn",
      "sample.sampler",
      "sample.batch.number",
      "sample.receivedAt",
      "sample.tracking",
      "results.summary.delta9Thc",
      "results.summary.totalDelta9Thc",
      "results.summary.totalThc",
    ],
    restrictedValues: [
      {
        path: "report.result",
        values: ["pass", "fail"],
        purposes: ["compliance", "retest", "regulatory"],
      },
    ],
    requiredParty: { roles: ["cultivator", "processor", "manufacturer"], withAddress: true },
    analysisDateRequired: true,
    askForMethodDetail: true,
    qrMode: { default: "reserved-link", fallback: "stamped" },
    expiryRequired: true,
    supersessionAuthorization: "never",
    resultCorrectionAllowed: true,
    minimumRetentionYears: 3,
    citations: {
      trackingSchemes: `${TAC}, §300.301(d)(5): the lot identification number of the sample; §300.101(7): a batch identification includes the manufacturer's, processor's, or distributor's number and a sequence`,
      requiredFields: `${TAC}, §300.301(d): sampler identification (3), lot identification number (5), sample received date (6), expiration date (9), and the percentage of delta-9 THC, total delta-9 THC, and total THC (12); §300.101(45) defines total delta-9 THC`,
      restrictedValues: `${TAC}, §300.101(10): a COA "states whether a sample passed or failed content analysis limits"`,
      requiredParty: `${TAC}, §300.301(d)(2): the hemp cultivator's, processor's, or manufacturer's name and address`,
      analysisDateRequired: `${TAC}, §300.301(d)(6): the dates of sample analyses`,
      askForMethodDetail: `${TAC}, §300.301(c)(2) and (d)(7), (8), (11): units of measure, analytical methods and instrumentation with LOD and LOQ, and measurement of uncertainty`,
      qrMode: `${TAC}, §300.301(d)(10): a QR code on the COA verifying the authenticity of testing conducted at an accredited laboratory; §300.402(a)(6): a label URL reaching the COA in three or fewer steps`,
      expiryRequired: `${TAC}, §300.301(d)(9): an expiration date; §300.301(f): expired COAs are not valid`,
      supersessionAuthorization: `${TAC}: no procedure for amending a COA; §300.301(e): forging, falsifying, or altering the results of a laboratory test is a violation`,
      resultCorrectionAllowed: `${TAC}: no procedure for amending a COA; §300.301(e): forging, falsifying, or altering the results of a laboratory test is a violation`,
      minimumRetentionYears: `${TAC}, §300.203(c): records kept no less than three years; §300.303(f): test results kept at least three years`,
    },
    notes: [
      "Supersession settings are a reading of the rule to be confirmed in legal review (spec O6). The rule sets no procedure for amending a COA, and §300.301(e) makes altering the results of a laboratory test a violation, without the words 'with the intent to deceive' that DSHS removed in March 2026. A correction recorded openly, naming the COA it replaces and why, is read here as not altering results; counsel should confirm it.",
      "§300.301(d) also requires units, methods and instrumentation with LOD and LOQ, and measurement uncertainty on the COA. The PDF carries them; the record's analytes are optional, so the profile asks for them when analytes are entered rather than requiring them.",
      "§300.301(d)(1) requires the laboratory's name, address, and contact information, which come from the lab's issuer details rather than the record.",
      "§300.101(10) defines a COA as stating whether the sample passed or failed content analysis limits, so a compliance, retest, or regulatory report must give pass or fail as its overall result. A research, quality-control, or other report is read here as not a COA in the rule's sense and may give no overall result; to be confirmed in legal review (spec O6).",
    ],
  },
};

/**
 * The values a profile allows at `path` for a report of this purpose, or undefined when it does
 * not restrict them. The console offers only these; `validateDraft` refuses others.
 */
export function allowedValues(
  profile: JurisdictionProfile,
  path: string,
  purpose: Purpose | undefined,
): readonly string[] | undefined {
  const r = profile.restrictedValues?.find(
    (v) =>
      v.path === path &&
      (v.purposes === undefined || (purpose !== undefined && v.purposes.includes(purpose))),
  );
  return r?.values;
}

export function getProfile(id: string): JurisdictionProfile {
  const p = PROFILES[id];
  if (p === undefined) throw new ProtocolError("profile.unknown", `no profile ${id}`);
  return p;
}

export interface DraftIssue {
  path: string;
  message: string;
  severity: "error" | "warning";
  citation?: string;
}

export interface DraftValidation {
  errors: DraftIssue[];
  warnings: DraftIssue[];
}

type Obj = Record<string, unknown>;

function get(v: unknown, path: string): unknown {
  let cur = v;
  for (const p of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Obj)[p];
  }
  return cur;
}

type Report = (path: string, message: string, setting: string) => void;

/** The profile's tracking rules: whether a key is required, which schemes, and a valid id. */
function checkTracking(
  profile: JurisdictionProfile,
  draft: unknown,
  missingReported: boolean,
  error: Report,
): void {
  const tracking = get(draft, "sample.tracking") as { scheme?: string; id?: string } | undefined;
  if (tracking === undefined) {
    if (profile.trackingSchemes.required && !missingReported) {
      error("sample.tracking", "a tracking key is required", "trackingSchemes");
    }
    return;
  }
  const scheme = tracking.scheme as (typeof TRACKING_SCHEMES)[number];
  if (!profile.trackingSchemes.offered.includes(scheme)) {
    error(
      "sample.tracking.scheme",
      `use ${profile.trackingSchemes.offered.join(" or ")}`,
      "trackingSchemes",
    );
    return;
  }
  try {
    normalizeTrackingId(scheme, tracking.id ?? "");
  } catch (e) {
    if (!(e instanceof ProtocolError)) throw e;
    error("sample.tracking.id", e.message, "trackingSchemes");
  }
}

/**
 * Check an intake draft against a profile. Only the tracking rules apply: the profile's other
 * settings describe what a COA must say. This does not replace the 6.2 schema check.
 */
export function validateIntakeDraft(profile: JurisdictionProfile, draft: unknown): DraftValidation {
  const errors: DraftIssue[] = [];
  const c = profile.citations["trackingSchemes"];
  checkTracking(profile, draft, false, (path, message) =>
    errors.push({ path, message, severity: "error", ...(c === undefined ? {} : { citation: c }) }),
  );
  return { errors, warnings: [] };
}

/**
 * Check a COA draft against a profile. Errors are what the profile requires; warnings are what
 * it asks for. The draft may be incomplete; this does not replace the 6.2 schema check.
 */
export function validateDraft(profile: JurisdictionProfile, draft: unknown): DraftValidation {
  const errors: DraftIssue[] = [];
  const warnings: DraftIssue[] = [];
  const cite = (setting: string) => {
    const c = profile.citations[setting];
    return c === undefined ? {} : { citation: c };
  };
  const error = (path: string, message: string, setting: string) =>
    errors.push({ path, message, severity: "error", ...cite(setting) });
  const warn = (path: string, message: string, setting: string) =>
    warnings.push({ path, message, severity: "warning", ...cite(setting) });

  const reportProfile = get(draft, "report.profile");
  if (reportProfile !== undefined && reportProfile !== profile.id) {
    error(
      "report.profile",
      `the report names profile ${String(reportProfile)}, not ${profile.id}`,
      "id",
    );
  }

  for (const path of profile.requiredFields) {
    if (get(draft, path) === undefined)
      error(path, "required by the jurisdiction profile", "requiredFields");
  }

  checkTracking(profile, draft, profile.requiredFields.includes("sample.tracking"), error);

  const purpose = get(draft, "report.purpose") as Purpose | undefined;
  for (const { path } of profile.restrictedValues ?? []) {
    const allowed = allowedValues(profile, path, purpose);
    const value = get(draft, path);
    if (allowed !== undefined && value !== undefined && !allowed.includes(String(value)))
      error(
        path,
        `must be ${allowed.join(" or ")}${purpose === undefined ? "" : ` for a ${purpose} report`}`,
        "restrictedValues",
      );
  }

  if (profile.requiredParty !== undefined) {
    const { roles, withAddress } = profile.requiredParty;
    const parties =
      (get(draft, "parties") as { role?: string; address?: string }[] | undefined) ?? [];
    const ok = parties.some(
      (p) =>
        roles.includes(p.role as (typeof roles)[number]) &&
        (!withAddress || p.address !== undefined),
    );
    if (!ok) {
      error(
        "parties",
        `a ${roles.join(" or ")} party${withAddress ? " with an address" : ""} is required`,
        "requiredParty",
      );
    }
  }

  const panels = (get(draft, "results.panels") as Obj[] | undefined) ?? [];
  panels.forEach((panel, i) => {
    if (
      profile.analysisDateRequired &&
      panel["status"] !== "not-tested" &&
      panel["analyzedAt"] === undefined
    ) {
      error(
        `results.panels.${i}.analyzedAt`,
        "the analysis date is required",
        "analysisDateRequired",
      );
    }
    const analytes = (panel["analytes"] as Obj[] | undefined) ?? [];
    if (!profile.askForMethodDetail || analytes.length === 0) return;
    if (panel["method"] === undefined)
      warn(`results.panels.${i}.method`, "add the method", "askForMethodDetail");
    analytes.forEach((a, j) => {
      if (a["qualifier"] !== "eq" && a["qualifier"] !== "gt") return;
      const at = `results.panels.${i}.analytes.${j}`;
      if (a["lod"] === undefined && a["loq"] === undefined) {
        warn(`${at}.loq`, "add the LOD or LOQ", "askForMethodDetail");
      }
      if (a["uncertainty"] === undefined) {
        warn(`${at}.uncertainty`, "add the measurement uncertainty", "askForMethodDetail");
      }
    });
  });

  // The keys and units the profile expects for a panel (a recommendation, so a warning).
  panels.forEach((panel, i) => {
    const expected = profile.analyteKeys?.[panel["code"] as (typeof PANEL_CODES)[number]];
    if (expected === undefined) return;
    ((panel["analytes"] as Obj[] | undefined) ?? []).forEach((a, j) => {
      const at = `results.panels.${i}.analytes.${j}`;
      const spec = expected.find((k) => k.key === a["key"]);
      if (spec === undefined) {
        warn(
          `${at}.key`,
          a["key"] === undefined
            ? `give the analyte a key: ${expected.map((k) => k.key).join(", ")}`
            : `the key ${String(a["key"])} is not one of ${expected.map((k) => k.key).join(", ")}`,
          "analyteKeys",
        );
        return;
      }
      if (spec.units !== undefined && !spec.units.includes(String(a["unit"]))) {
        warn(`${at}.unit`, `${spec.name} is given in ${spec.units.join(" or ")}`, "analyteKeys");
      }
    });
  });

  const expiresOn = get(draft, "report.expiresOn");
  const issuedAt = get(draft, "report.issuedAt");
  if (profile.expiryRequired && typeof expiresOn === "string" && typeof issuedAt === "string") {
    if (expiresOn <= issuedAt.slice(0, 10)) {
      error("report.expiresOn", "the expiry date must be after the issue date", "expiryRequired");
    }
  }

  const sup = get(draft, "report.supersedes") as
    | { reasonCode?: string; authorization?: unknown }
    | undefined;
  if (sup !== undefined) {
    if (sup.reasonCode === "result-correction" && !profile.resultCorrectionAllowed) {
      error(
        "report.supersedes.reasonCode",
        "result corrections are not allowed here",
        "resultCorrectionAllowed",
      );
    }
    const needs =
      profile.supersessionAuthorization === "always" ||
      (profile.supersessionAuthorization === "when-results-change" &&
        sup.reasonCode === "result-correction");
    if (needs && sup.authorization === undefined) {
      error(
        "report.supersedes.authorization",
        "the regulator's authorization is required",
        "supersessionAuthorization",
      );
    }
  }

  return { errors, warnings };
}
