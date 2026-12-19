// Document schemas: spec sections 6.2 (records), 6.4 (evidence), 6.5 (issuer metadata),
// 6.6 (bundles), 7.2 (revocation notice), and 8.5 (seals).
//
// Conventions that apply to every document (spec 6.2, "Document conventions"):
// - Objects are closed: a member not defined here is invalid. Records may carry a
//   top-level `ext` object, whose contents are free but still inside the 6.1 profile.
// - Every string is non-empty. An optional array, when present, is non-empty.
// - A document is first checked against the canonical JSON profile (6.1), then here.
import { z } from "zod";
import { assertProfile } from "./canonical-json.ts";
import { ProtocolError } from "./errors.ts";
import { Id26Schema } from "./id26.ts";
import {
  AddressSchema,
  DateSchema,
  DecimalSchema,
  HashSchema,
  JurisdictionSchema,
  LanguageSchema,
  NonceSchema,
  TimestampSchema,
} from "./scalars.ts";

// ---------------------------------------------------------------------------
// Code lists

export const PURPOSES = ["compliance", "rnd", "retest", "qa", "regulatory", "other"] as const;
export const MATRICES = [
  "flower",
  "preroll",
  "infused-preroll",
  "concentrate",
  "vape",
  "edible",
  "beverage",
  "tincture",
  "topical",
  "capsule",
  "plant-material",
  "cotton-lint",
  "cottonseed",
  "other",
] as const;
export const PANEL_CODES = [
  "cannabinoids",
  "terpenes",
  "pesticides",
  "heavy-metals",
  "microbials",
  "mycotoxins",
  "residual-solvents",
  "moisture",
  "water-activity",
  "foreign-material",
  "hvi",
  "other",
] as const;
export const TRACKING_SCHEMES = ["metrc", "biotrack", "ccrs", "lot", "pbi", "other"] as const;
export const PARTY_ROLES = [
  "client",
  "distributor",
  "cultivator",
  "manufacturer",
  "processor",
  "ginner",
  "warehouse",
  "merchant",
  "mill",
  "other",
] as const;
export const EVIDENCE_KINDS = [
  "raw-data",
  "sequence",
  "calibration",
  "qc",
  "worksheet",
  "audit-log",
  "document",
  "bale-record",
  "other",
] as const;
export const SUPERSESSION_REASONS = [
  "minor-correction",
  "result-correction",
  "administrative",
  "other",
] as const;
/** Revocation reason codes (7.2): 1 issued in error, 2 sample or data invalid, 3 withdrawn at
 * a regulator's direction, 4 duplicate, 5 key-compromise cleanup, 255 other. */
export const REVOCATION_REASON_CODES = [1, 2, 3, 4, 5, 255] as const;

// ---------------------------------------------------------------------------
// Building blocks

const Text = z.string().min(1, "must not be empty");
const nonEmptyArray = <T extends z.ZodType>(item: T) => z.array(item).min(1, "must not be empty");
const Int = (min: number) => z.int().min(min);
const KEY_ID_RE = /^[a-z0-9-]{1,32}$/;
const KeyIdSchema = z.string().regex(KEY_ID_RE, "expected a key id");
/** A binary value other than a digest: lowercase hex, no prefix, whole bytes. */
const HexBytes = z.string().regex(/^(?:[0-9a-f]{2})*$/, "expected lowercase hex bytes");
const TxHash = z.string().regex(/^0x[0-9a-f]{64}$/, "expected a 0x-prefixed transaction hash");

export const IssuerRefSchema = z.strictObject({
  chainId: Int(1),
  registry: AddressSchema,
  issuerId: Int(1),
});

const Ext = z.record(z.string(), z.unknown()).optional();

export const QuantitySchema = z.strictObject({ value: DecimalSchema, unit: Text });

export const TrackingSchema = z.strictObject({
  scheme: z.enum(TRACKING_SCHEMES),
  jurisdiction: JurisdictionSchema,
  id: Text,
  samplePackageId: Text.optional(),
});

const PartySchema = z.strictObject({
  role: z.enum(PARTY_ROLES),
  name: Text,
  license: Text.optional(),
  address: Text.optional(),
});

const SampleBatchSchema = z.strictObject({
  number: Text.optional(),
  size: QuantitySchema.optional(),
});

// ---------------------------------------------------------------------------
// Results (6.2.3)

const AnalyteSchema = z
  .strictObject({
    name: Text,
    key: Text.optional(),
    cas: Text.optional(),
    qualifier: z.enum(["eq", "lt-loq", "nd", "gt", "detected", "not-detected"]),
    value: DecimalSchema.optional(),
    unit: Text.optional(),
    uncertainty: DecimalSchema.optional(),
    lod: DecimalSchema.optional(),
    loq: DecimalSchema.optional(),
    limit: QuantitySchema.optional(),
    status: z.enum(["pass", "fail"]).optional(),
  })
  .refine((a) => !(a.qualifier === "eq" || a.qualifier === "gt") || a.value !== undefined, {
    message: "value is required when qualifier is eq or gt",
    path: ["value"],
  });

const PanelSchema = z.strictObject({
  code: z.enum(PANEL_CODES),
  status: z.enum(["pass", "fail", "tested", "not-tested"]),
  method: z
    .strictObject({ technique: Text.optional(), sop: Text.optional(), instrument: Text.optional() })
    .optional(),
  analyzedAt: TimestampSchema.optional(),
  subcontractedTo: Text.optional(),
  analytes: nonEmptyArray(AnalyteSchema).optional(),
});

export const ResultsSchema = z.strictObject({
  basis: z.enum(["as-received", "dry-weight"]).optional(),
  moisture: QuantitySchema.optional(),
  summary: z
    .strictObject({
      delta9Thc: QuantitySchema.optional(),
      thca: QuantitySchema.optional(),
      totalDelta9Thc: QuantitySchema.optional(),
      totalThc: QuantitySchema.optional(),
      cbd: QuantitySchema.optional(),
      cbda: QuantitySchema.optional(),
      totalCbd: QuantitySchema.optional(),
      totalCannabinoids: QuantitySchema.optional(),
      totalTerpenes: QuantitySchema.optional(),
    })
    .optional(),
  panels: nonEmptyArray(PanelSchema),
});

// ---------------------------------------------------------------------------
// COA record (6.2.1)

export const SupersedesSchema = z.strictObject({
  recordHash: HashSchema,
  coaId: Id26Schema,
  reasonCode: z.enum(SUPERSESSION_REASONS),
  reason: Text,
  authorization: z.strictObject({ authority: Text, reference: Text, date: DateSchema }).optional(),
});

export const CoaRecordSchema = z
  .strictObject({
    type: z.literal("coa"),
    v: z.literal(1),
    nonce: NonceSchema,
    issuer: IssuerRefSchema,
    ext: Ext,
    coaId: Id26Schema,
    report: z.strictObject({
      number: Text,
      revision: Int(0),
      issuedAt: TimestampSchema,
      purpose: z.enum(PURPOSES),
      result: z.enum(["pass", "fail", "none"]),
      jurisdiction: JurisdictionSchema.optional(),
      profile: Text.optional(),
      expiresOn: DateSchema.optional(),
      language: LanguageSchema.optional(),
      approvedBy: nonEmptyArray(z.strictObject({ name: Text, title: Text })),
      supersedes: SupersedesSchema.optional(),
    }),
    lab: z.strictObject({
      name: Text,
      licenses: z.array(z.strictObject({ jurisdiction: JurisdictionSchema, number: Text })),
      accreditations: nonEmptyArray(
        z.strictObject({ standard: Text, body: Text, certificate: Text }),
      ).optional(),
      address: Text.optional(),
    }),
    parties: nonEmptyArray(PartySchema).optional(),
    sample: z.strictObject({
      labSampleId: Text,
      name: Text,
      matrix: z.enum(MATRICES),
      strain: Text.optional(),
      tracking: TrackingSchema.optional(),
      batch: SampleBatchSchema.optional(),
      sampleSize: QuantitySchema.optional(),
      collectedAt: TimestampSchema.optional(),
      receivedAt: TimestampSchema.optional(),
      collectedBy: z.enum(["lab", "client", "third-party"]).optional(),
      sampler: z
        .strictObject({ name: Text.optional(), id: Text.optional() })
        .refine((s) => s.name !== undefined || s.id !== undefined, "name or id is required")
        .optional(),
      intake: z.strictObject({ recordHash: HashSchema }).optional(),
      photoSha256: nonEmptyArray(HashSchema).optional(),
    }),
    file: z.strictObject({
      name: Text,
      mediaType: z.literal("application/pdf"),
      size: Int(1),
      sha256: HashSchema,
      sourceSha256: HashSchema.optional(),
    }),
    results: ResultsSchema,
    evidence: nonEmptyArray(
      z.strictObject({ leaf: HashSchema, kind: z.enum(EVIDENCE_KINDS), label: Text.optional() }),
    ).optional(),
  })
  .refine((r) => r.report.supersedes === undefined || r.report.revision >= 1, {
    message: "a superseding COA has revision 1 or higher",
    path: ["report", "revision"],
  });

// ---------------------------------------------------------------------------
// Intake record (6.2.2)

export const IntakeRecordSchema = z.strictObject({
  type: z.literal("intake"),
  v: z.literal(1),
  nonce: NonceSchema,
  issuer: IssuerRefSchema,
  ext: Ext,
  intakeId: Id26Schema,
  receivedAt: TimestampSchema,
  purpose: z.enum(PURPOSES),
  sample: z.strictObject({
    labSampleId: Text,
    matrix: z.enum(MATRICES),
    name: Text.optional(),
    tracking: TrackingSchema.optional(),
    batch: SampleBatchSchema.optional(),
    sampleSize: QuantitySchema.optional(),
    collectedAt: TimestampSchema.optional(),
    collectedBy: z.enum(["lab", "client", "third-party"]).optional(),
    containerCount: Int(0).optional(),
    condition: z.enum(["accepted", "accepted-with-deviation", "rejected"]).optional(),
    conditionNotes: Text.optional(),
    photoSha256: nonEmptyArray(HashSchema).optional(),
    custodyFormSha256: HashSchema.optional(),
  }),
  parties: nonEmptyArray(PartySchema).optional(),
  requestedPanels: nonEmptyArray(z.enum(PANEL_CODES)).optional(),
});

// ---------------------------------------------------------------------------
// Evidence leaf (6.4)

/** Compare by Unicode code point, which is also UTF-8 byte order. Not JavaScript's default. */
export function compareCodePoints(a: string, b: string): number {
  const ca = Array.from(a, (c) => c.codePointAt(0) as number);
  const cb = Array.from(b, (c) => c.codePointAt(0) as number);
  for (let i = 0; i < Math.min(ca.length, cb.length); i++) {
    const d = (ca[i] as number) - (cb[i] as number);
    if (d !== 0) return d;
  }
  return ca.length - cb.length;
}

/** Relative, `/`-separated, no empty, `.` or `..` segments, no backslash. */
export function isManifestPath(p: string): boolean {
  if (p.length === 0 || p.includes("\\")) return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

const AUDIT_PATH_RE = /^audit-log\/(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/;

const ManifestEntrySchema = z.strictObject({
  path: z.string().refine(isManifestPath, "invalid manifest path"),
  size: Int(0),
  sha256: HashSchema,
});

export const EvidenceLeafSchema = z
  .strictObject({
    type: z.literal("evidence"),
    v: z.literal(1),
    nonce: NonceSchema,
    issuer: IssuerRefSchema,
    ext: Ext,
    kind: z.enum(EVIDENCE_KINDS),
    createdAt: TimestampSchema,
    source: z
      .strictObject({
        instrument: Text.optional(),
        host: Text.optional(),
        software: Text.optional(),
      })
      .optional(),
    labSampleIds: nonEmptyArray(Text).optional(),
    manifest: nonEmptyArray(ManifestEntrySchema),
  })
  .superRefine((leaf, ctx) => {
    for (let i = 1; i < leaf.manifest.length; i++) {
      const prev = leaf.manifest[i - 1]?.path as string;
      const cur = leaf.manifest[i]?.path as string;
      if (compareCodePoints(prev, cur) >= 0) {
        ctx.addIssue({
          code: "custom",
          message: "manifest must be sorted by path, without duplicates",
          path: ["manifest", i, "path"],
        });
      }
    }
    if (leaf.kind === "audit-log") {
      const m =
        leaf.manifest.length === 1 ? AUDIT_PATH_RE.exec(leaf.manifest[0]?.path ?? "") : null;
      const first = m ? Number(m[1]) : Number.NaN;
      const last = m ? Number(m[2]) : Number.NaN;
      if (!(first <= last && leaf.manifest[0]?.size === last - first + 1)) {
        ctx.addIssue({
          code: "custom",
          message:
            "an audit-log leaf has one entry, path audit-log/<first>-<last>, size last - first + 1",
          path: ["manifest"],
        });
      }
    }
  });

// ---------------------------------------------------------------------------
// Issuer metadata (6.5)

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DOMAIN_RE = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);
const PORT = "(?::[1-9][0-9]{0,4})?";
const URL_PATH = "(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*";
/** https with a lowercase host, or http only for localhost; no userinfo, query, fragment,
 * or trailing slash. */
const VERIFY_BASE_URL_RE = new RegExp(
  `^(?:https://${LABEL}(?:\\.${LABEL})*|http://(?:localhost|127\\.0\\.0\\.1))${PORT}${URL_PATH}$`,
);
const HTTPS_URL = z.string().regex(/^https:\/\/[^\s]+$/, "expected an https URL");

export const VrfKeySchema = z
  .strictObject({
    id: KeyIdSchema,
    alg: z.literal("bls12381-basic-v1"),
    publicKey: z.string().regex(/^[0-9a-f]{96}$/, "expected a 48-byte compressed G1 point"),
    status: z.enum(["active", "retired", "lost"]),
    validFrom: TimestampSchema,
    lostAt: TimestampSchema.optional(),
  })
  .refine((k) => (k.status === "lost") === (k.lostAt !== undefined), {
    message: "lostAt is present exactly when status is lost",
    path: ["lostAt"],
  });

export const RegistryEntrySchema = z
  .strictObject({
    chainId: Int(1),
    address: AddressSchema,
    issuerId: Int(1),
    role: z.enum(["records", "seal"]),
    fromBlock: Int(0),
    toBlock: Int(0).optional(),
  })
  .refine((r) => r.toBlock === undefined || r.toBlock >= r.fromBlock, {
    message: "toBlock is not before fromBlock",
    path: ["toBlock"],
  });

export const IssuerMetadataSchema = z
  .strictObject({
    type: z.literal("issuer"),
    v: z.literal(1),
    name: Text,
    displayName: Text.optional(),
    domain: z.string().regex(DOMAIN_RE, "expected a lowercase domain name"),
    verifyBaseUrl: z.string().regex(VERIFY_BASE_URL_RE, "invalid verifyBaseUrl"),
    licenses: z.array(
      z.strictObject({
        jurisdiction: JurisdictionSchema,
        authority: Text,
        number: Text,
        lookupUrl: HTTPS_URL.optional(),
      }),
    ),
    accreditations: z.array(
      z.strictObject({
        standard: Text,
        body: Text,
        certificate: Text,
        lookupUrl: HTTPS_URL.optional(),
      }),
    ),
    registries: nonEmptyArray(RegistryEntrySchema),
    vrfKeys: z.array(VrfKeySchema),
    disclosure: z.strictObject({ batchHistory: z.literal("count-status") }),
    contact: z.strictObject({
      email: z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "expected an email address"),
    }),
    updatedAt: TimestampSchema,
  })
  .superRefine((md, ctx) => {
    const ids = new Set<string>();
    let active = 0;
    md.vrfKeys.forEach((k, i) => {
      if (ids.has(k.id)) {
        ctx.addIssue({ code: "custom", message: "duplicate key id", path: ["vrfKeys", i, "id"] });
      }
      ids.add(k.id);
      if (k.status === "active") active++;
    });
    if (active > 1) {
      ctx.addIssue({ code: "custom", message: "at most one active VRF key", path: ["vrfKeys"] });
    }
  });

// ---------------------------------------------------------------------------
// Revocation notice (7.2)

export const RevocationNoticeSchema = z.strictObject({
  type: z.literal("revocation"),
  v: z.literal(1),
  nonce: NonceSchema,
  issuer: IssuerRefSchema,
  recordHash: HashSchema,
  reasonCode: z.literal(REVOCATION_REASON_CODES),
  reason: Text,
  date: DateSchema,
});

// ---------------------------------------------------------------------------
// Seal document and seal proof (8.5)

export const SealDocumentSchema = z
  .strictObject({
    type: z.literal("seal"),
    v: z.literal(1),
    issuer: IssuerRefSchema,
    fromBlock: Int(0),
    toBlock: Int(0),
    count: Int(1),
    root: HashSchema,
    prev: HashSchema.optional(),
  })
  .refine((s) => s.toBlock >= s.fromBlock, {
    message: "toBlock is not before fromBlock",
    path: ["toBlock"],
  });

export const LogSchema = z.strictObject({
  blockNumber: Int(0),
  blockTimestamp: Int(0),
  logIndex: Int(0),
  topics: z.array(HashSchema).min(1).max(4),
  data: HexBytes,
});

const AnchorRefSchema = z.strictObject({
  chainId: Int(1),
  registry: AddressSchema,
  issuerId: Int(1),
  txHash: TxHash,
});

export const SealProofSchema = z
  .strictObject({
    seal: SealDocumentSchema,
    log: LogSchema,
    index: Int(0),
    path: z.array(HashSchema),
    anchor: AnchorRefSchema,
  })
  .superRefine((p, ctx) => {
    if (p.index >= p.seal.count) {
      ctx.addIssue({ code: "custom", message: "index is below seal.count", path: ["index"] });
    }
    if (p.log.blockNumber < p.seal.fromBlock || p.log.blockNumber > p.seal.toBlock) {
      ctx.addIssue({
        code: "custom",
        message: "log block is inside the seal's range",
        path: ["log", "blockNumber"],
      });
    }
  });

// ---------------------------------------------------------------------------
// Evidence proof (6.4)

export const EvidenceProofSchema = z
  .strictObject({
    leaf: EvidenceLeafSchema,
    leafHash: HashSchema,
    root: HashSchema,
    index: Int(0),
    size: Int(1),
    path: z.array(HashSchema),
  })
  .refine((p) => p.index < p.size, { message: "index is below size", path: ["index"] });

// ---------------------------------------------------------------------------
// Bundles (6.6)

export const BatchProofSchema = z.strictObject({
  authority: IssuerRefSchema,
  keyId: KeyIdSchema,
  sigma: z.string().regex(/^[0-9a-f]{192}$/, "expected a 96-byte compressed G2 point"),
});

const bundleShape = {
  v: z.literal(1),
  recordHash: HashSchema,
  anchor: z
    .strictObject({
      chainId: Int(1),
      registry: AddressSchema,
      issuerId: Int(1),
      txHash: TxHash,
      blockNumber: Int(0),
      recordedAt: TimestampSchema,
    })
    .optional(),
  batch: z.strictObject({ proofs: nonEmptyArray(BatchProofSchema) }).optional(),
  seals: nonEmptyArray(SealProofSchema).optional(),
  revocation: RevocationNoticeSchema.optional(),
  issuerMetadata: IssuerMetadataSchema,
};

export const CoaBundleSchema = z.strictObject({
  type: z.literal("coa-bundle"),
  record: CoaRecordSchema,
  ...bundleShape,
});

export const IntakeBundleSchema = z.strictObject({
  type: z.literal("intake-bundle"),
  record: IntakeRecordSchema,
  ...bundleShape,
});

// ---------------------------------------------------------------------------
// Types

export type IssuerRef = z.infer<typeof IssuerRefSchema>;
export type Quantity = z.infer<typeof QuantitySchema>;
export type Tracking = z.infer<typeof TrackingSchema>;
export type Results = z.infer<typeof ResultsSchema>;
export type CoaRecord = z.infer<typeof CoaRecordSchema>;
export type IntakeRecord = z.infer<typeof IntakeRecordSchema>;
export type EvidenceLeaf = z.infer<typeof EvidenceLeafSchema>;
export type VrfKey = z.infer<typeof VrfKeySchema>;
export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;
export type IssuerMetadata = z.infer<typeof IssuerMetadataSchema>;
export type RevocationNotice = z.infer<typeof RevocationNoticeSchema>;
export type SealDocument = z.infer<typeof SealDocumentSchema>;
export type Log = z.infer<typeof LogSchema>;
export type SealProof = z.infer<typeof SealProofSchema>;
export type EvidenceProof = z.infer<typeof EvidenceProofSchema>;
export type BatchProof = z.infer<typeof BatchProofSchema>;
export type CoaBundle = z.infer<typeof CoaBundleSchema>;
export type IntakeBundle = z.infer<typeof IntakeBundleSchema>;
export type Purpose = (typeof PURPOSES)[number];

// ---------------------------------------------------------------------------
// Validation entry points

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: string[] };

/** Check `value` against the 6.1 profile and then `schema`. Never throws for bad input. */
export function validateDocument<S extends z.ZodType>(
  schema: S,
  value: unknown,
): ValidationResult<z.infer<S>> {
  try {
    assertProfile(value);
  } catch (e) {
    if (e instanceof ProtocolError) return { ok: false, issues: [`${e.code}: ${e.message}`] };
    throw e;
  }
  const r = schema.safeParse(value);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    issues: r.error.issues.map(
      (i) => `$${i.path.map((p) => `.${String(p)}`).join("")}: ${i.message}`,
    ),
  };
}

/** As validateDocument, but throws a ProtocolError with code `schema.invalid`. */
export function parseDocument<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = validateDocument(schema, value);
  if (!r.ok) throw new ProtocolError("schema.invalid", r.issues.join("; "));
  return r.value;
}
