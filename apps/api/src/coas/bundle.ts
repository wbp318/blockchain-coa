// The proof bundle (spec 6.6): what the public endpoint returns for a verification link and what
// the console offers for download. It is built from what the service holds, and a verifier checks
// every part of it, so nothing in it is taken on trust.
import {
  type CoaBundle,
  CoaBundleSchema,
  type CoaRecord,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import type { SecretStore } from "@vcoa/db";
import { chainRecords, type coas, type Tx } from "@vcoa/db";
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
  const org = await orgContext(tx, orgId);
  const issuerMetadata = publishedIssuerMetadata(org.settings);
  const [onChain] = await tx
    .select()
    .from(chainRecords)
    .where(and(eq(chainRecords.orgId, orgId), eq(chainRecords.recordHash, row.recordHash)));
  const proofs =
    row.batchRef === null ? [] : await batchProofs(tx, secrets, orgId, org.issuer, row.batchRef);
  const sealed = onChain
    ? await sealProofs(tx, org.sealer, row.recordHash, onChain.blockNumber)
    : [];
  const bundle = {
    type: "coa-bundle",
    v: 1,
    record: row.record as CoaRecord,
    recordHash: row.recordHash,
    // Hints only, and absent while the record is pending (9.2: the verifier shows PENDING).
    ...(onChain
      ? {
          anchor: {
            ...org.issuer,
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
  const checked = validateDocument(CoaBundleSchema, bundle);
  if (!checked.ok) throw new Error(`built an invalid bundle: ${checked.issues.join("; ")}`);
  return checked.value;
}
