// Settings (spec 9.1): the issuer metadata document (6.5). The admin gives the lab's details; the
// service builds the document around them (issuer-document.ts) and returns it with its hash and
// the setIssuerMetadata call, which the issuer admin sends from their own wallet, since the
// service never holds that key. When the worker sees that hash on-chain it makes the prepared
// document the active one, which is served and put in bundles from then on (9.3), and its VRF
// key statuses take effect (10.2); an admin may also activate it by hand. The worker alerts if
// the hash on-chain differs from the active document. The service's signer is shown here too,
// with the setSigner call the admin sends to authorize it (plan P6.7), and the calls to end or
// invalidate it or to hand over the admin role, on every registry they apply to (plan P10.7).
import {
  type PreparedCall,
  prepareEndSigner,
  prepareInvalidateSigner,
  prepareSetIssuerMetadata,
  prepareSetSigner,
  prepareTransferIssuerAdmin,
} from "@vcoa/chain";
import { AddressSchema, recordHash, TimestampSchema, timestampToSeconds } from "@vcoa/core";
import { applyPublishedKeyStatuses, organizations, signerBalances } from "@vcoa/db";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { LabDetails, metadataURIOf, prepareIssuerDocument } from "../issuer-document.ts";
import { orgContext } from "../org.ts";

/** What the admin may have the console prepare (spec 9.1, 10.2; runbooks RB-03, RB-04). */
const AdminCall = z.discriminatedUnion("action", [
  /** End the service's signer normally, as in a rotation: what it recorded stays valid. */
  z.strictObject({
    action: z.literal("end-signer"),
    at: TimestampSchema,
    signer: AddressSchema.optional(),
  }),
  /** The service's signer was not the lab's from this time: what it did since is void (7.3). */
  z.strictObject({
    action: z.literal("invalidate-signer"),
    from: TimestampSchema,
    /** Default: the signer the worker last reported. After a rotation, name the old one. */
    signer: AddressSchema.optional(),
  }),
  /** Hand the issuer admin role to another address (the first of two steps, 7.4). */
  z.strictObject({ action: z.literal("transfer-admin"), to: AddressSchema }),
]);

const summary = (doc: unknown) =>
  doc === undefined ? null : { metadataHash: recordHash(doc), document: doc };

export function settingsRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/settings/admin-calls",
      summary:
        "Prepare the issuer admin's call to end or invalidate the service's signer, or to hand over the admin role, on every registry it applies to: the records chain, the seal chain, and any chain the lab recorded on before it moved",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
      body: AdminCall,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const nowSeconds = Math.floor(at.getTime() / 1000);
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          // The same signing address and the same lab on each (10.2, 8.7).
          const registries = [
            { role: "records", ...org.issuer },
            ...(org.sealer ? [{ role: "seal", ...org.sealer }] : []),
            ...org.pastRecords.map((r) => ({
              role: "records-before-move",
              chainId: r.chainId,
              registry: r.registry,
              issuerId: r.issuerId,
            })),
          ];
          let signer: `0x${string}` | undefined;
          if (body.action !== "transfer-admin" && body.signer !== undefined) {
            signer = body.signer as `0x${string}`;
          } else if (body.action !== "transfer-admin") {
            const [seen] = await tx
              .select({ address: signerBalances.address })
              .from(signerBalances)
              .where(eq(signerBalances.chainId, org.issuer.chainId));
            if (seen === undefined) {
              throw new Problem(
                409,
                "Conflict",
                "the anchor worker has not reported the signer yet",
              );
            }
            signer = seen.address as `0x${string}`;
          }
          const make = (r: (typeof registries)[number]): PreparedCall => {
            const where = {
              chainId: r.chainId,
              registry: r.registry as `0x${string}`,
              issuerId: r.issuerId,
            };
            if (body.action === "end-signer") {
              return prepareEndSigner({
                ...where,
                signer: signer as `0x${string}`,
                validUntil: timestampToSeconds(body.at),
              });
            }
            if (body.action === "invalidate-signer") {
              return prepareInvalidateSigner({
                ...where,
                signer: signer as `0x${string}`,
                invalidFrom: timestampToSeconds(body.from),
              });
            }
            return prepareTransferIssuerAdmin({ ...where, newAdmin: body.to as `0x${string}` });
          };
          if (body.action === "end-signer" && timestampToSeconds(body.at) < nowSeconds) {
            throw new Problem(400, "Bad request", "a signer can only be ended from now or later");
          }
          if (body.action === "invalidate-signer" && timestampToSeconds(body.from) > nowSeconds) {
            throw new Problem(400, "Bad request", "a signer cannot be invalidated from the future");
          }
          const calls = registries.map((r) => ({ role: r.role, ...make(r) }));
          const { action } = body;
          const when =
            body.action === "end-signer"
              ? { at: body.at }
              : body.action === "invalidate-signer"
                ? { from: body.from }
                : { to: body.to };
          await audit({
            action: "settings.admin-call.prepare",
            subject: `org:${p.orgId}`,
            data: { call: action, ...when, ...(signer ? { signer } : {}) },
          });
          return { action, ...(signer ? { signer } : {}), calls };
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
                // The same on each registry the lab used before it moved, while that chain runs
                // (spec 8.7).
                ...(org.pastRecords.every((r) => r.unlinked)
                  ? {}
                  : {
                      alsoOn: org.pastRecords
                        .filter((r) => !r.unlinked)
                        .map((r) =>
                          prepareSetIssuerMetadata({
                            chainId: r.chainId,
                            registry: r.registry,
                            issuerId: r.issuerId,
                            metadataHash: prepared.metadataHash,
                            metadataURI,
                          }),
                        ),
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
        (tx, audit) => prepareIssuerDocument(tx, p.orgId, body, at, audit),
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
          await applyPublishedKeyStatuses(tx, p.orgId, prepared);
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
