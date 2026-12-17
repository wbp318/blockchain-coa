// Transparency reports (spec 14.3). Making a month's report builds the leaves from the COAs the
// chain shows this lab recorded that month, commits to them with a Merkle root, and records the
// report's hash on-chain as a Statement, replacing (and revoking) an earlier report for the month
// (9.3). The report, its leaves, and each COA's proof are served publicly
// (routes/public.ts), once the Statement is on-chain.
import { periodBounds, transparencyReport, transparencyReportHash } from "@vcoa/core";
import { chainRecords, statementDocs } from "@vcoa/db";
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { orgContext } from "../org.ts";
import { activeDoc, lockSubject, putStatementDoc } from "../statement-docs.ts";
import { leavesForPeriod, pendingCoas } from "../transparency.ts";

const TYPE = "transparency-report" as const;
const Period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export function transparencyRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/transparency/:period",
      summary:
        "Make the transparency report for a finished month (YYYY-MM): count the COAs the chain shows this lab recorded in it, commit to them with a Merkle root, and record the report on-chain as a Statement, revoking the report it replaces. The same report again changes nothing; 409 while the month is not over, or COAs approved in it are not on the chain yet",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["transparency"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const parsed = Period.safeParse(c.req.param("period"));
      const bounds = parsed.success ? periodBounds(parsed.data) : undefined;
      if (!parsed.success || bounds === undefined)
        throw new Problem(400, "Bad request", "a period is YYYY-MM");
      const period = parsed.data;
      const at = now();
      if (at.getTime() / 1000 < bounds.to)
        throw new Problem(409, "Conflict", `${period} is not over yet`);
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await lockSubject(tx, p.orgId, TYPE, period);
          const waiting = await pendingCoas(tx, period);
          if (waiting > 0) {
            throw new Problem(
              409,
              "Conflict",
              `${waiting} COA${waiting === 1 ? "" : "s"} approved in ${period} ${waiting === 1 ? "is" : "are"} not on the chain yet; a report made now could leave ${waiting === 1 ? "it" : "them"} out`,
            );
          }
          const leaves = await leavesForPeriod(tx, period);
          if (leaves.length === 0)
            throw new Problem(409, "Conflict", `no COA was recorded on the chain in ${period}`);
          const org = await orgContext(tx, p.orgId);
          const doc = transparencyReport(org.issuer, period, leaves);
          const hash = transparencyReportHash(doc);
          const active = await activeDoc(tx, TYPE, period);
          if (active?.recordHash === hash) {
            await audit({
              action: "transparency.make",
              subject: `transparency:${period}`,
              data: { recordHash: hash, unchanged: true },
            });
            return {
              period,
              recordHash: hash,
              coas: leaves.length,
              root: doc.commitment.root,
              changed: false,
            };
          }
          const { replaced } = await putStatementDoc(tx, p.orgId, actorOf(p), at, {
            type: TYPE,
            subject: period,
            document: doc,
            hash,
          });
          await audit({
            action: "transparency.make",
            subject: `transparency:${period}`,
            data: { recordHash: hash, coas: leaves.length, root: doc.commitment.root, replaced },
          });
          return {
            period,
            recordHash: hash,
            coas: leaves.length,
            root: doc.commitment.root,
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
      path: "/api/v1/transparency",
      summary:
        "The transparency reports this organization has made, newest month first, with where each is on-chain",
      access: "read",
      mutating: false,
      tags: ["transparency"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const items = await db.withOrg(p.orgId, async (tx) => {
        const rows = await tx
          .select()
          .from(statementDocs)
          .where(eq(statementDocs.type, TYPE))
          .orderBy(desc(statementDocs.subject), desc(statementDocs.createdAt))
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
          period: r.subject,
          recordHash: r.recordHash,
          state: r.state,
          onChain: recorded.has(r.recordHash),
          report: r.document,
          createdAt: r.createdAt,
          revokedAt: r.revokedAt,
        }));
      });
      return c.json({ items });
    },
  );
}
