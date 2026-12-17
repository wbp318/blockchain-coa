// A lot's parties (spec 14.1): the lot authority says which issuers belong to a lot. Setting a lot's
// list builds the document, records its hash on-chain as a Statement under the lot's reference, and
// revokes the list it replaces, in one transaction (9.3). The list itself is served, once recorded,
// at /public/v1/lots/<batchRef>/parties (routes/public.ts), where a verifier fetches it and
// believes it only if the Statement is on-chain and not revoked.
import {
  HashSchema,
  type IssuerRef,
  IssuerRefSchema,
  KIND,
  lotParties,
  lotPartiesHash,
  ZERO_HASH,
} from "@vcoa/core";
import { chainRecords, enqueueChainOp, lotParties as lotPartiesTable } from "@vcoa/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { orgContext } from "../org.ts";
import { parseQuery } from "../paging.ts";

const ListQuery = z.strictObject({ batchRef: HashSchema.optional() });

/** The reason a replaced list is revoked with: 255, other (7.4). */
const REPLACED = 255;

export function lotPartiesRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "put",
      path: "/api/v1/lot-parties",
      summary:
        "Set the list of a lot's parties, as the lot authority: record it on-chain as a Statement under the lot's reference, and revoke the list it replaces. The same list again changes nothing",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["lots"],
      body: z.strictObject({
        batchRef: HashSchema,
        parties: z.array(IssuerRefSchema).min(1).max(1000),
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          // One change to a lot at a time: two that raced would each replace the same list.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`lot-parties:${p.orgId}:${body.batchRef}`}, 0))`,
          );
          const org = await orgContext(tx, p.orgId);
          const doc = lotParties(org.issuer, body.batchRef, body.parties);
          const hash = lotPartiesHash(doc);
          const active = await tx
            .select()
            .from(lotPartiesTable)
            .where(
              and(eq(lotPartiesTable.batchRef, doc.batchRef), eq(lotPartiesTable.state, "active")),
            )
            .for("update");
          if (active.some((r) => r.recordHash === hash)) {
            await audit({
              action: "lot-parties.set",
              subject: `lot:${doc.batchRef}`,
              data: { recordHash: hash, unchanged: true },
            });
            return {
              batchRef: doc.batchRef,
              recordHash: hash,
              parties: doc.parties.length,
              changed: false,
            };
          }
          // A list that was replaced cannot come back: its Statement is revoked on-chain, and a
          // revoked record cannot be recorded again. A list with a party added or removed is new.
          const before = await tx
            .select({ state: lotPartiesTable.state })
            .from(lotPartiesTable)
            .where(eq(lotPartiesTable.recordHash, hash));
          if (before.length > 0) {
            throw new Problem(
              409,
              "Conflict",
              "this exact list was set before and replaced; a revoked list cannot be recorded again, so change the list",
            );
          }
          // The list it replaces first, so a lot never has two in force, even for a moment.
          for (const old of active) {
            await tx
              .update(lotPartiesTable)
              .set({ state: "revoked", revokedAt: at })
              .where(eq(lotPartiesTable.recordHash, old.recordHash));
            await enqueueChainOp(
              tx,
              p.orgId,
              {
                op: "revoke",
                recordHash: old.recordHash,
                payload: { reasonCode: REPLACED, reasonHash: ZERO_HASH },
              },
              at,
            );
          }
          await tx.insert(lotPartiesTable).values({
            orgId: p.orgId,
            batchRef: doc.batchRef,
            recordHash: hash,
            document: doc,
            state: "active",
            createdBy: actorOf(p),
            createdAt: at,
          });
          await enqueueChainOp(
            tx,
            p.orgId,
            {
              op: "record",
              recordHash: hash,
              payload: {
                kind: KIND.Statement,
                purpose: 0,
                batchRef: doc.batchRef,
                fileHash: ZERO_HASH,
                supersedes: ZERO_HASH,
              },
            },
            at,
          );
          await audit({
            action: "lot-parties.set",
            subject: `lot:${doc.batchRef}`,
            data: {
              recordHash: hash,
              parties: doc.parties.length,
              replaced: active.map((r) => r.recordHash),
            },
          });
          return {
            batchRef: doc.batchRef,
            recordHash: hash,
            parties: doc.parties.length,
            changed: true,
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
      method: "get",
      path: "/api/v1/lot-parties",
      summary:
        "The lists of a lot's parties this organization has set, newest first, with where each is on-chain",
      access: "read",
      mutating: false,
      tags: ["lots"],
      query: ListQuery,
    },
    async (c) => {
      const p = ctx.principal(c);
      const query = parseQuery(ListQuery, c.req.query());
      const items = await db.withOrg(p.orgId, async (tx) => {
        const rows = await tx
          .select()
          .from(lotPartiesTable)
          .where(query.batchRef ? eq(lotPartiesTable.batchRef, query.batchRef) : undefined)
          .orderBy(desc(lotPartiesTable.createdAt))
          .limit(200);
        const recorded = new Set(
          rows.length === 0
            ? []
            : (
                await tx
                  .select({ recordHash: chainRecords.recordHash })
                  .from(chainRecords)
                  .where(
                    inArray(
                      chainRecords.recordHash,
                      rows.map((r) => r.recordHash),
                    ),
                  )
              ).map((r) => r.recordHash),
        );
        return rows.map((r) => ({
          batchRef: r.batchRef,
          recordHash: r.recordHash,
          state: r.state,
          onChain: recorded.has(r.recordHash),
          parties: (r.document as { parties: IssuerRef[] }).parties,
          createdAt: r.createdAt,
          revokedAt: r.revokedAt,
        }));
      });
      return c.json({ items });
    },
  );
}
