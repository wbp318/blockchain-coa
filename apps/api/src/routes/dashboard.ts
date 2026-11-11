// The console's dashboard (spec 9.1): records by state, the signer's gas balance as the anchor
// worker last saw it and the days it lasts at last week's spend, open alerts, and recent activity.
// Alerts (9.3) are listed here too, and an administrator acknowledges them.
import { alerts, auditLog, chainOps, coas, intakes, signerBalances, users } from "@vcoa/db";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { parseQuery } from "../paging.ts";

const RECENT = 10;

/** Days the balance lasts at last week's spend, to a tenth of a day; unknown with no spend. */
export function daysLeft(balanceWei: string, weekSpendWei: string): number | null {
  const week = BigInt(weekSpendWei.split(".")[0] as string);
  if (week === 0n) return null;
  const balance = BigInt(balanceWei.split(".")[0] as string);
  return Number((balance * 70n) / week) / 10;
}

const byState = (rows: { state: string; n: number }[]) =>
  Object.fromEntries(rows.map((r) => [r.state, Number(r.n)]));

export function dashboardRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/dashboard",
      summary:
        "Records by state, the signer's balance and days left, open alerts, and recent activity",
      access: "read",
      mutating: false,
      tags: ["dashboard"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const d = await db.withOrg(p.orgId, async (tx) => ({
        chainOps: byState(
          await tx
            .select({ state: chainOps.state, n: count() })
            .from(chainOps)
            .groupBy(chainOps.state),
        ),
        intakes: byState(
          await tx
            .select({ state: intakes.state, n: count() })
            .from(intakes)
            .groupBy(intakes.state),
        ),
        coas: byState(
          await tx.select({ state: coas.state, n: count() }).from(coas).groupBy(coas.state),
        ),
        signers: await tx.select().from(signerBalances).orderBy(asc(signerBalances.chainId)),
        alerts: await tx
          .select({ severity: alerts.severity, n: count() })
          .from(alerts)
          .where(isNull(alerts.acknowledgedAt))
          .groupBy(alerts.severity),
        recent: await tx
          .select({
            seq: auditLog.seq,
            at: auditLog.at,
            actor: auditLog.actor,
            action: auditLog.action,
            subject: auditLog.subject,
          })
          .from(auditLog)
          .orderBy(desc(auditLog.seq))
          .limit(RECENT),
      }));
      // People by their email rather than their id.
      const ids = [
        ...new Set(
          d.recent.flatMap((e) => (e.actor.startsWith("user:") ? [e.actor.slice(5)] : [])),
        ),
      ];
      const names = new Map(
        ids.length === 0
          ? []
          : (
              await db.withOrg(p.orgId, (tx) =>
                tx
                  .select({ id: users.id, email: users.email })
                  .from(users)
                  .where(inArray(users.id, ids)),
              )
            ).map((u) => [`user:${u.id}`, u.email]),
      );
      const open = d.alerts.reduce((n, a) => n + Number(a.n), 0);
      return c.json({
        chainOps: d.chainOps,
        intakes: d.intakes,
        coas: d.coas,
        signers: d.signers.map((s) => ({
          chainId: s.chainId,
          address: s.address,
          balanceWei: s.balanceWei,
          weekSpendWei: s.weekSpendWei,
          daysLeft: daysLeft(s.balanceWei, s.weekSpendWei),
          checkedAt: s.checkedAt,
        })),
        alerts: {
          open,
          critical: Number(d.alerts.find((a) => a.severity === "critical")?.n ?? 0),
        },
        recent: d.recent.map((e) => ({ ...e, actorName: names.get(e.actor) ?? null })),
      });
    },
  );

  const AlertQuery = z.strictObject({
    /** Acknowledged ones too. */
    all: z.enum(["0", "1"]).optional(),
  });

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/alerts",
      summary: "Alerts, newest first: open ones, or all with all=1",
      query: AlertQuery,
      access: "read",
      mutating: false,
      tags: ["dashboard"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const q = parseQuery(AlertQuery, c.req.query());
      const items = await db.withOrg(p.orgId, (tx) =>
        tx
          .select()
          .from(alerts)
          .where(q.all === "1" ? undefined : isNull(alerts.acknowledgedAt))
          .orderBy(desc(alerts.createdAt), desc(alerts.id))
          .limit(200),
      );
      return c.json({ items: items.map(({ orgId: _o, ...a }) => a) });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/alerts/:id/acknowledge",
      summary: "Acknowledge an alert: someone has seen it and is dealing with it",
      access: "admin",
      mutating: true,
      tags: ["dashboard"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const id = Number(c.req.param("id"));
      if (!Number.isSafeInteger(id) || id < 1) throw new Problem(404, "Not found", "no such alert");
      const at = now();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [row] = await tx.select().from(alerts).where(eq(alerts.id, id));
          if (row === undefined) throw new Problem(404, "Not found", "no such alert");
          const [done] = await tx
            .update(alerts)
            .set({ acknowledgedAt: at, acknowledgedBy: actorOf(p) })
            .where(and(eq(alerts.id, id), isNull(alerts.acknowledgedAt)))
            .returning({ id: alerts.id });
          if (done === undefined) {
            throw new Problem(409, "Conflict", "the alert is already acknowledged");
          }
          await audit({
            action: "alert.acknowledge",
            subject: `alert:${id}`,
            data: { kind: row.kind, severity: row.severity },
          });
        },
        actorOf(p),
      );
      return c.json({ ok: true, acknowledgedAt: at });
    },
  );
}
