// The organization's issuer metadata document (spec 6.5), as published: the one whose hash the
// issuer admin set on-chain. It is stored, not regenerated, because any change to it (even its
// updatedAt) changes the hash. Generating and publishing a new one comes with P4.7.
import { type IssuerMetadata, IssuerMetadataSchema, validateDocument } from "@vcoa/core";
import { Problem } from "./http.ts";

export function publishedIssuerMetadata(settings: Record<string, unknown>): IssuerMetadata {
  const doc = settings["issuerMetadata"];
  if (doc === undefined) {
    throw new Problem(
      409,
      "Issuer metadata not set up",
      "publish the issuer metadata document first",
    );
  }
  const checked = validateDocument(IssuerMetadataSchema, doc);
  if (!checked.ok)
    throw new Error(`stored issuer metadata is invalid: ${checked.issues.join("; ")}`);
  return checked.value;
}
