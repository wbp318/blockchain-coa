// A regulator's list of licensed labs (spec 14.1): the organization acting as regulator says which
// issuers it licenses. Setting the list builds the document, records its hash on-chain as a
// Statement under the regulator's own issuer, and revokes the list it replaces, in one transaction
// (9.3). The list itself is served, once recorded, at /public/v1/licensed-labs (routes/public.ts),
// where a verifier fetches it and believes it only if the Statement is on-chain and not revoked.
import { type IssuerRef, IssuerRefSchema, licensedLabs, licensedLabsHash } from "@vcoa/core";
import { chainRecords, statementDocs } from "@vcoa/db";
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { orgContext } from "../org.ts";
import { activeDoc, lockSubject, putStatementDoc } from "../statement-docs.ts";

const TYPE = "licensed-labs" as const;
/** There is one list of licensed labs per regulator. */
const SUBJECT = "";

const sameLabs = (a: IssuerRef[], b: IssuerRef[]) =>
  a.length === b.length &&
  a.every(
    (x, i) =>
      x.chainId === (b[i] as IssuerRef).chainId &&
      x.registry === (b[i] as IssuerRef).registry &&
      x.issuerId === (b[i] as IssuerRef).issuerId,
  );

export function licensedLabsRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "put",
      path: "/api/v1/licensed-labs",
      summary:
        "Set the list of licensed labs, as the regulator: record it on-chain as a Statement under the regulator's issuer, and revoke the list it replaces. The same labs again change nothing",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["regulator"],
      body: z.strictObject({ labs: z.array(IssuerRefSchema).min(1).max(10000) }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await lockSubject(tx, p.orgId, TYPE, SUBJECT);
          const org = await orgContext(tx, p.orgId);
          const active = await activeDoc(tx, TYPE, SUBJECT);
          const current = active?.document as ReturnType<typeof licensedLabs> | undefined;
          // The labs, in the fixed order a list is kept in, compared with the list in force.
          const next = licensedLabs(org.issuer, (current?.seq ?? 0) + 1, body.labs);
          if (active !== undefined && current !== undefined && sameLabs(current.labs, next.labs)) {
            await audit({
              action: "licensed-labs.set",
              subject: "licensed-labs",
              data: { recordHash: active.recordHash, unchanged: true },
            });
            return {
              seq: current.seq,
              recordHash: active.recordHash,
              labs: current.labs.length,
              changed: false,
            };
          }
          // The serial counts every list ever kept, so a list that goes back to earlier labs is a
          // new document: a revoked record cannot be recorded again.
          const kept = await tx
            .select({ n: statementDocs.recordHash })
            .from(statementDocs)
            .where(eq(statementDocs.type, TYPE));
          const doc = licensedLabs(org.issuer, kept.length + 1, body.labs);
          const hash = licensedLabsHash(doc);
          const { replaced } = await putStatementDoc(tx, p.orgId, actorOf(p), at, {
            type: TYPE,
            subject: SUBJECT,
            document: doc,
            hash,
          });
          await audit({
            action: "licensed-labs.set",
            subject: "licensed-labs",
            data: { recordHash: hash, seq: doc.seq, labs: doc.labs.length, replaced },
          });
          return { seq: doc.seq, recordHash: hash, labs: doc.labs.length, changed: true };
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
      path: "/api/v1/licensed-labs",
      summary:
        "The lists of licensed labs this organization has set, newest first, with where each is on-chain",
      access: "read",
      mutating: false,
      tags: ["regulator"],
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
        return rows.map((r) => {
          const doc = r.document as ReturnType<typeof licensedLabs>;
          return {
            seq: doc.seq,
            recordHash: r.recordHash,
            state: r.state,
            onChain: recorded.has(r.recordHash),
            labs: doc.labs,
            createdAt: r.createdAt,
            revokedAt: r.revokedAt,
          };
        });
      });
      return c.json({ items });
    },
  );
}
