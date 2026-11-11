// Settings (spec 9.1): the issuer metadata document (6.5). The admin gives the lab's details; the
// service builds the document around them (domain, verification base URL, VRF keys, disclosure,
// time) and returns it with its hash and the setIssuerMetadata call, which the issuer admin sends
// from their own wallet, since the service never holds that key. When the worker sees that hash
// on-chain it makes the prepared document the active one, which is served and put in bundles from
// then on (9.3); an admin may also activate it by hand. The worker alerts if the hash on-chain
// differs from the active document. The service's signer is shown here too, with the setSigner
// call the admin sends to authorize it (plan P6.7).
import { prepareSetIssuerMetadata, prepareSetSigner } from "@vcoa/chain";
import {
  type IssuerMetadata,
  IssuerMetadataSchema,
  recordHash,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import { organizations, signerBalances, vrfKeys } from "@vcoa/db";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { orgContext } from "../org.ts";

const iso = (d: Date) => timestampFromSeconds(Math.floor(d.getTime() / 1000));

/** What the admin gives; everything else in the document is the service's. */
const LabDetails = z.strictObject({
  name: z.string().min(1),
  displayName: z.string().min(1).optional(),
  licenses: z.array(z.unknown()),
  accreditations: z.array(z.unknown()),
  /** Default: the organization's own registry (what the console sends). */
  registries: z.array(z.unknown()).min(1).optional(),
  contact: z.unknown(),
});

const summary = (doc: unknown) =>
  doc === undefined ? null : { metadataHash: recordHash(doc), document: doc };

const metadataURIOf = (verifyBaseUrl: string) => `${verifyBaseUrl}/.well-known/coa-issuer.json`;

export function settingsRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/settings/issuer-metadata",
      summary: "The active issuer metadata document and any prepared one, with their hashes",
      access: "read",
      mutating: false,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const org = await db.withOrg(p.orgId, (tx) => orgContext(tx, p.orgId));
      const prepared = summary(org.settings["issuerMetadataPrepared"]);
      const metadataURI = metadataURIOf(org.verifyBaseUrl);
      return c.json({
        active: summary(org.settings["issuerMetadata"]),
        // With its admin call, so the console can show it again until the chain has it.
        prepared:
          prepared === null
            ? null
            : {
                ...prepared,
                metadataURI,
                transaction: prepareSetIssuerMetadata({
                  chainId: org.issuer.chainId,
                  registry: org.issuer.registry,
                  issuerId: org.issuer.issuerId,
                  metadataHash: prepared.metadataHash,
                  metadataURI,
                }),
              },
        // What the chain holds, as the worker last saw it.
        onChain: org.settings["issuerMetadataOnChain"] ?? null,
      });
    },
  );

  registry.add(
    app,
    {
      method: "put",
      path: "/api/v1/settings/issuer-metadata",
      summary:
        "Prepare a new issuer metadata document from the lab's details; returns it, its hash, and the call for the issuer admin to send",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
      body: LabDetails,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          const keys = await tx
            .select()
            .from(vrfKeys)
            .where(eq(vrfKeys.orgId, p.orgId))
            .orderBy(asc(vrfKeys.validFrom), asc(vrfKeys.keyId));
          const doc = {
            type: "issuer",
            v: 1,
            name: body.name,
            ...(body.displayName === undefined ? {} : { displayName: body.displayName }),
            domain: org.domain,
            verifyBaseUrl: org.verifyBaseUrl,
            licenses: body.licenses,
            accreditations: body.accreditations,
            registries: body.registries ?? [
              {
                chainId: org.issuer.chainId,
                address: org.issuer.registry,
                issuerId: org.issuer.issuerId,
                role: "records",
                fromBlock: 0,
              },
            ],
            vrfKeys: keys.map((k) => ({
              id: k.keyId,
              alg: "bls12381-basic-v1",
              publicKey: k.publicKey,
              status: k.status,
              validFrom: iso(k.validFrom),
              ...(k.lostAt === null ? {} : { lostAt: iso(k.lostAt) }),
            })),
            disclosure: { batchHistory: "count-status" },
            contact: body.contact,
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
            throw new Problem(
              400,
              "Bad request",
              "registries must list this organization's registry",
              {
                expected: { ...org.issuer, role: "records" },
              },
            );
          }
          const metadataHash = recordHash(doc);
          const metadataURI = metadataURIOf(org.verifyBaseUrl);
          await tx
            .update(organizations)
            .set({
              settings: sql`${organizations.settings} || jsonb_build_object('issuerMetadataPrepared', ${JSON.stringify(doc)}::jsonb)`,
            })
            .where(eq(organizations.id, p.orgId));
          await audit({
            action: "settings.issuer-metadata.prepare",
            subject: `org:${p.orgId}`,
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
          };
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/settings/issuer-metadata/activate",
      summary:
        "Serve the prepared document from now on, once the issuer admin has set its hash on-chain",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          const prepared = org.settings["issuerMetadataPrepared"];
          if (prepared === undefined) {
            throw new Problem(409, "Conflict", "no prepared issuer metadata document");
          }
          await tx
            .update(organizations)
            .set({
              settings: sql`(${organizations.settings} - 'issuerMetadataPrepared') || jsonb_build_object('issuerMetadata', ${organizations.settings}->'issuerMetadataPrepared')`,
            })
            .where(eq(organizations.id, p.orgId));
          const metadataHash = recordHash(prepared);
          await audit({
            action: "settings.issuer-metadata.activate",
            subject: `org:${p.orgId}`,
            data: { metadataHash },
          });
          return { metadataHash };
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/settings/signer",
      summary:
        "The service's signer: its address as the worker last saw it, whether the chain has authorized it, and the setSigner call",
      access: "read",
      mutating: false,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const { org, seen } = await db.withOrg(p.orgId, async (tx) => {
        const org = await orgContext(tx, p.orgId);
        const [seen] = await tx
          .select({ address: signerBalances.address })
          .from(signerBalances)
          .where(eq(signerBalances.chainId, org.issuer.chainId));
        return { org, seen };
      });
      const address = seen?.address ?? null;
      return c.json({
        address,
        onChain: org.settings["signerOnChain"] ?? null,
        transaction:
          address === null
            ? null
            : prepareSetSigner({
                chainId: org.issuer.chainId,
                registry: org.issuer.registry,
                issuerId: org.issuer.issuerId,
                signer: address as `0x${string}`,
              }),
      });
    },
  );
}
