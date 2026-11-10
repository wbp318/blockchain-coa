// JSON Schema generation for the published protocol (P1.4).
import { z } from "zod";
import {
  CoaBundleSchema,
  CoaRecordSchema,
  EvidenceLeafSchema,
  EvidenceProofSchema,
  IntakeBundleSchema,
  IntakeRecordSchema,
  IssuerMetadataSchema,
  RevocationNoticeSchema,
  SealDocumentSchema,
  SealProofSchema,
} from "./schemas.ts";

const DOCUMENTS = {
  "coa-record": CoaRecordSchema,
  "intake-record": IntakeRecordSchema,
  "evidence-leaf": EvidenceLeafSchema,
  "evidence-proof": EvidenceProofSchema,
  "issuer-metadata": IssuerMetadataSchema,
  "revocation-notice": RevocationNoticeSchema,
  "seal-document": SealDocumentSchema,
  "seal-proof": SealProofSchema,
  "coa-bundle": CoaBundleSchema,
  "intake-bundle": IntakeBundleSchema,
} as const;

/** File name to file text, for every protocol document. */
export function generateJsonSchemas(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, schema] of Object.entries(DOCUMENTS)) {
    const js = z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any" });
    const doc = { $id: `https://verified-coa.example/protocol/v1/${name}.schema.json`, ...js };
    out[`${name}.schema.json`] = `${JSON.stringify(doc, null, 2)}\n`;
  }
  return out;
}
