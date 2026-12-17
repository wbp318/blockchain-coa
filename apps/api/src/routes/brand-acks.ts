// A brand's acknowledgments of COAs (spec 14.2): the organization acting as a brand says, on the
// chain, that a COA is for its lot and its product. Setting one builds the document, records its
// hash as a Statement under the brand's own issuer, and revokes the acknowledgment it replaces, in
// one transaction (9.3). Withdrawing one revokes it. The acknowledgment itself is served, once
// recorded, at /public/v1/acknowledgments/<recordHash> (routes/public.ts), where a verifier that
// knows the brand fetches it and believes it only if the Statement is on-chain and not revoked.
import { brandAck, brandAckHash, HashSchema, IssuerRefSchema } from "@vcoa/core";
import { chainRecords, statementDocs } from "@vcoa/db";
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { orgContext } from "../org.ts";
import { activeDoc, lockSubject, putStatementDoc, revokeStatementDoc } from "../statement-docs.ts";

const TYPE = "brand-ack" as const;
const Text = z.string().min(1).max(128);

export function brandAcksRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "put",
      path: "/api/v1/brand-acks",
      summary:
        "Acknowledge a COA as a brand: say, on-chain, that it is for this lot and this product, as a Statement under the brand's issuer, revoking the acknowledgment it replaces. The same words again change nothing",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["brand"],
      body: z.strictObject({
        coa: z.strictObject({ issuer: IssuerRefSchema, recordHash: HashSchema }),
        lot: Text,
        product: Text,
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const subject = body.coa.recordHash.toLowerCase();
          await lockSubject(tx, p.orgId, TYPE, subject);
          const org = await orgContext(tx, p.orgId);
          const active = await activeDoc(tx, TYPE, subject);
          const current = active?.document as ReturnType<typeof brandAck> | undefined;
          const same = brandAck(org.issuer, current?.seq ?? 1, body.coa, body.lot, body.product);
          if (!same.lot || !same.product)
            throw new Problem(400, "Bad request", "the lot and the product are not empty");
          if (
            active !== undefined &&
            current !== undefined &&
            current.lot === same.lot &&
            current.product === same.product
          ) {
            await audit({
              action: "brand-ack.set",
              subject: `coa:${subject}`,
              data: { recordHash: active.recordHash, unchanged: true },
            });
            return { recordHash: active.recordHash, seq: current.seq, changed: false };
          }
          // The serial counts every acknowledgment of this COA ever kept: one that says what an
          // earlier one said, after it was taken back, is a new document.
          const kept = await tx
            .select({ h: statementDocs.recordHash })
            .from(statementDocs)
            .where(eq(statementDocs.subject, subject));
          const doc = brandAck(org.issuer, kept.length + 1, body.coa, body.lot, body.product);
          const hash = brandAckHash(doc);
          const { replaced } = await putStatementDoc(tx, p.orgId, actorOf(p), at, {
            type: TYPE,
            subject,
            document: doc,
            hash,
          });
          await audit({
            action: "brand-ack.set",
            subject: `coa:${subject}`,
            data: { recordHash: hash, seq: doc.seq, lot: doc.lot, product: doc.product, replaced },
          });
          return { recordHash: hash, seq: doc.seq, changed: true };
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "delete",
      path: "/api/v1/brand-acks/:recordHash",
      summary:
        "Withdraw the brand's acknowledgment of a COA: revoke its Statement. 404 if there is none in force",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["brand"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const hash = HashSchema.safeParse(c.req.param("recordHash"));
      if (!hash.success)
        throw new Problem(400, "Bad request", "a COA's record hash is 64 hex digits");
      const at = now();
      const revoked = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await lockSubject(tx, p.orgId, TYPE, hash.data);
          const r = await revokeStatementDoc(tx, p.orgId, { type: TYPE, subject: hash.data }, at);
          if (r === undefined)
            throw new Problem(404, "Not found", "no acknowledgment of this COA is in force");
          await audit({
            action: "brand-ack.withdraw",
            subject: `coa:${hash.data}`,
            data: { recordHash: r },
          });
          return r;
        },
        actorOf(p),
      );
      return c.json({ recordHash: revoked, withdrawn: true });
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/brand-acks",
      summary:
        "The acknowledgments this organization has made, newest first, with where each is on-chain",
      access: "read",
      mutating: false,
      tags: ["brand"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const items = await db.withOrg(p.orgId, async (tx) => {
        const rows = await tx
          .select()
          .from(statementDocs)
          .where(eq(statementDocs.type, TYPE))
          .orderBy(desc(statementDocs.createdAt))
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
          coa: r.subject,
          recordHash: r.recordHash,
          state: r.state,
          onChain: recorded.has(r.recordHash),
          acknowledgment: r.document,
          createdAt: r.createdAt,
          revokedAt: r.revokedAt,
        }));
      });
      return c.json({ items });
    },
  );
}
