// The proof bundle (spec 6.6): what the public endpoint returns for a verification link and what
// the console offers for download. It is built from what the service holds, and a verifier checks
// every part of it, so nothing in it is taken on trust.
import {
  type CoaBundle,
  CoaBundleSchema,
  type CoaRecord,
  type IntakeBundle,
  IntakeBundleSchema,
  type IntakeRecord,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import type { SecretStore } from "@vcoa/db";
import { chainRecords, type coas, type intakes, type Tx } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import { batchProofs } from "../batches.ts";
import { Problem } from "../http.ts";
import { publishedIssuerMetadata } from "../issuer.ts";
import { orgContext } from "../org.ts";
import { sealProofs } from "../seals.ts";

export async function coaBundle(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  row: typeof coas.$inferSelect,
): Promise<CoaBundle> {
  if (row.record === null || row.recordHash === null) {
    throw new Problem(409, "Not approved", "a COA has a proof bundle once it is approved");
  }
  const bundle = await recordBundle(tx, secrets, orgId, {
    type: "coa-bundle",
    record: row.record,
    recordHash: row.recordHash,
    batchRef: row.batchRef,
    revocation: row.revocation,
  });
  const checked = validateDocument(CoaBundleSchema, bundle);
  if (!checked.ok) throw new Error(`built an invalid bundle: ${checked.issues.join("; ")}`);
  return checked.value as CoaBundle & { record: CoaRecord };
}

/** An intake's bundle (6.6): the same shape around its record, for audit packages (9.5). */
export async function intakeBundle(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  row: typeof intakes.$inferSelect,
): Promise<IntakeBundle> {
  const bundle = await recordBundle(tx, secrets, orgId, {
    type: "intake-bundle",
    record: row.record,
    recordHash: row.recordHash,
    batchRef: row.batchRef,
    revocation: row.revocation,
  });
  const checked = validateDocument(IntakeBundleSchema, bundle);
  if (!checked.ok) throw new Error(`built an invalid bundle: ${checked.issues.join("; ")}`);
  return checked.value as IntakeBundle & { record: IntakeRecord };
}

async function recordBundle(
  tx: Tx,
  secrets: SecretStore,
  orgId: string,
  row: {
    type: "coa-bundle" | "intake-bundle";
    record: unknown;
    recordHash: string;
    batchRef: string | null;
    revocation: unknown;
  },
) {
  const org = await orgContext(tx, orgId);
  const issuerMetadata = publishedIssuerMetadata(org.settings);
  const [onChain] = await tx
    .select()
    .from(chainRecords)
    .where(and(eq(chainRecords.orgId, orgId), eq(chainRecords.recordHash, row.recordHash)));
  // The registry the record is in: the organization's, or one it used before it moved (8.7).
  const at = (row.record as { issuer?: typeof org.issuer } | null)?.issuer ?? org.issuer;
  const proofs =
    row.batchRef === null ? [] : await batchProofs(tx, secrets, orgId, at, row.batchRef);
  const sealed = onChain
    ? await sealProofs(tx, org.sealer, row.recordHash, onChain.blockNumber)
    : [];
  return {
    type: row.type,
    v: 1,
    record: row.record,
    recordHash: row.recordHash,
    // Hints only, and absent while the record is pending (9.2: the verifier shows PENDING).
    ...(onChain
      ? {
          anchor: {
            ...at,
            txHash: onChain.txHash,
            blockNumber: onChain.blockNumber,
            recordedAt: timestampFromSeconds(Math.floor(onChain.recordedAt.getTime() / 1000)),
          },
        }
      : {}),
    ...(proofs.length > 0 ? { batch: { proofs } } : {}),
    ...(sealed.length > 0 ? { seals: sealed } : {}),
    ...(row.revocation === null ? {} : { revocation: row.revocation }),
    issuerMetadata,
  };
}
