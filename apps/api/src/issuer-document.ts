// The issuer metadata document (spec 6.5), as the service prepares it: the lab's details from the
// administrator, and the rest from the organization (domain, verification base URL, VRF keys,
// disclosure, time). Prepared documents wait until the issuer admin sets their hash on-chain from
// their own wallet; then they become the active one (plans P6.7, P7.2).
import { prepareSetIssuerMetadata } from "@vcoa/chain";
import {
  type IssuerMetadata,
  IssuerMetadataSchema,
  type JsonObject,
  recordHash,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import { organizations, type Tx, vrfKeys } from "@vcoa/db";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { Problem } from "./http.ts";
import { orgContext } from "./org.ts";

const iso = (d: Date) => timestampFromSeconds(Math.floor(d.getTime() / 1000));

/** What the admin gives; everything else in the document is the service's. */
export const LabDetails = z.strictObject({
  name: z.string().min(1),
  displayName: z.string().min(1).optional(),
  licenses: z.array(z.unknown()),
  accreditations: z.array(z.unknown()),
  /** Default: the organization's own registry (what the console sends). */
  registries: z.array(z.unknown()).min(1).optional(),
  contact: z.unknown(),
});
export type LabDetails = z.infer<typeof LabDetails>;

export type Audit = (e: { action: string; subject: string; data: JsonObject }) => Promise<void>;

export const metadataURIOf = (verifyBaseUrl: string) =>
  `${verifyBaseUrl}/.well-known/coa-issuer.json`;

/** The lab's details in a document, to build the next one from. */
function detailsOf(doc: Record<string, unknown>): LabDetails {
  return {
    name: doc["name"] as string,
    ...(doc["displayName"] === undefined ? {} : { displayName: doc["displayName"] as string }),
    licenses: doc["licenses"] as unknown[],
    accreditations: doc["accreditations"] as unknown[],
    registries: doc["registries"] as unknown[],
    contact: doc["contact"],
  };
}

export interface Prepared {
  document: unknown;
  metadataHash: string;
  metadataURI: string;
  transaction: ReturnType<typeof prepareSetIssuerMetadata>;
  /** The same call to each records registry the lab used before it moved (spec 8.7). */
  alsoOn?: ReturnType<typeof prepareSetIssuerMetadata>[];
}

/**
 * Build the document from the lab's details and the keys table, keep it as the prepared one, and
 * return it with the setIssuerMetadata call. While a new VRF key waits, the document lists it
 * as active and the key it replaces as retired: that is what becomes true when the chain has it.
 */
export async function prepareIssuerDocument(
  tx: Tx,
  orgId: string,
  details: LabDetails,
  at: Date,
  audit: Audit,
): Promise<Prepared> {
  const org = await orgContext(tx, orgId);
  const keys = await tx
    .select()
    .from(vrfKeys)
    .where(eq(vrfKeys.orgId, orgId))
    .orderBy(asc(vrfKeys.validFrom), asc(vrfKeys.keyId));
  // A registry whose link the lab revoked (6.5) is no longer the lab's to list.
  const linkedPast = org.pastRecords.filter((p) => !p.unlinked);
  const waiting = keys.some((k) => k.status === "pending");
  const doc = {
    type: "issuer",
    v: 1,
    name: details.name,
    ...(details.displayName === undefined ? {} : { displayName: details.displayName }),
    domain: org.domain,
    verifyBaseUrl: org.verifyBaseUrl,
    licenses: details.licenses,
    accreditations: details.accreditations,
    registries: details.registries ?? [
      {
        chainId: org.issuer.chainId,
        address: org.issuer.registry,
        issuerId: org.issuer.issuerId,
        role: "records",
        fromBlock: 0,
      },
      // Registries it recorded on before it moved (8.7), each closed at its last block.
      ...linkedPast.map((p) => ({
        chainId: p.chainId,
        address: p.registry,
        issuerId: p.issuerId,
        role: "records",
        fromBlock: 0,
        toBlock: p.toBlock,
      })),
      // The lab's own sealer: verifiers accept its seals by default (8.5, step 5).
      ...(org.sealer
        ? [
            {
              chainId: org.sealer.chainId,
              address: org.sealer.registry,
              issuerId: org.sealer.issuerId,
              role: "seal",
              fromBlock: 0,
            },
          ]
        : []),
    ],
    vrfKeys: keys.map((k) => ({
      id: k.keyId,
      alg: "bls12381-basic-v1",
      publicKey: k.publicKey,
      status:
        k.status === "pending" ? "active" : k.status === "active" && waiting ? "retired" : k.status,
      validFrom: iso(k.validFrom),
      ...(k.lostAt === null ? {} : { lostAt: iso(k.lostAt) }),
    })),
    disclosure: { batchHistory: "count-status" },
    contact: details.contact,
    updatedAt: iso(at),
  };
  const checked = validateDocument(IssuerMetadataSchema, doc);
  if (!checked.ok) {
    throw new Problem(400, "Bad request", "the document would be invalid", {
      issues: checked.issues,
    });
  }
  const own = (checked.value as IssuerMetadata).registries.some(
    (r) =>
      r.role === "records" &&
      r.chainId === org.issuer.chainId &&
      r.address === org.issuer.registry &&
      r.issuerId === org.issuer.issuerId,
  );
  if (!own) {
    throw new Problem(400, "Bad request", "registries must list this organization's registry", {
      expected: { ...org.issuer, role: "records" },
    });
  }
  const metadataHash = recordHash(doc);
  const metadataURI = metadataURIOf(org.verifyBaseUrl);
  await tx
    .update(organizations)
    .set({
      settings: sql`${organizations.settings} || jsonb_build_object('issuerMetadataPrepared', ${JSON.stringify(doc)}::jsonb)`,
    })
    .where(eq(organizations.id, orgId));
  await audit({
    action: "settings.issuer-metadata.prepare",
    subject: `org:${orgId}`,
    data: { metadataHash },
  });
  return {
    document: doc,
    metadataHash,
    metadataURI,
    transaction: prepareSetIssuerMetadata({
      chainId: org.issuer.chainId,
      registry: org.issuer.registry,
      issuerId: org.issuer.issuerId,
      metadataHash,
      metadataURI,
    }),
    // The same document on each registry it used before it moved, while that chain runs, so a
    // verifier pinned to an old one accepts the new records (8.7).
    ...(linkedPast.length === 0
      ? {}
      : {
          alsoOn: linkedPast.map((p) =>
            prepareSetIssuerMetadata({
              chainId: p.chainId,
              registry: p.registry,
              issuerId: p.issuerId,
              metadataHash,
              metadataURI,
            }),
          ),
        }),
  };
}

/**
 * After a change to the VRF keys: a new document with the same lab details (from the prepared
 * document, else the active one) and the keys as they now are. None when the lab has no document
 * yet: its first one will list the keys.
 */
export async function prepareAfterKeyChange(
  tx: Tx,
  orgId: string,
  at: Date,
  audit: Audit,
): Promise<Prepared | null> {
  const org = await orgContext(tx, orgId);
  const base = (org.settings["issuerMetadataPrepared"] ?? org.settings["issuerMetadata"]) as
    | Record<string, unknown>
    | undefined;
  if (base === undefined) return null;
  return prepareIssuerDocument(tx, orgId, detailsOf(base), at, audit);
}
