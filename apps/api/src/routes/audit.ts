// The audit log (spec 9.1, 9.7), for auditors and administrators: newest first a page at a time,
// filtered by action, actor, subject, and time, with people named and the whole hash chain
// checked; and an export, as JSON lines (every entry with its hashes, so anyone can check the
// chain without the service) or CSV for a spreadsheet. An export is itself an audited action.
import { timestampFromSeconds } from "@vcoa/core";
import { type AuditEntry, auditLog, organizations, users, verifyAuditChain } from "@vcoa/db";
import { and, asc, desc, eq, gte, inArray, like, lt, lte, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { LimitSchema, parseQuery } from "../paging.ts";

/** A time from a query or body, as the log writes its own: whole seconds, UTC. */
const Time = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "a date and time")
  .transform((s) => timestampFromSeconds(Math.floor(Date.parse(s) / 1000)));

const Range = { from: Time.optional(), to: Time.optional() };

const ListQuery = z.strictObject({
  limit: LimitSchema,
  /** Entries before this sequence number: the next page. */
  before: z.coerce.number().int().min(1).optional(),
  /** An action, or the start of one: `coa.` for every COA action. */
  action: z.string().min(1).max(64).optional(),
  actor: z.string().min(1).max(128).optional(),
  subject: z.string().min(1).max(128).optional(),
  ...Range,
});

const ExportBody = z.strictObject({ format: z.enum(["jsonl", "csv"]), ...Range });

type Row = typeof auditLog.$inferSelect;

/** LIKE treats % and _ as patterns; an action prefix must not. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`);

function rangeWhere(from?: string, to?: string): SQL[] {
  const w: SQL[] = [];
  if (from) w.push(gte(auditLog.at, from));
  if (to) w.push(lte(auditLog.at, to));
  return w;
}

/** One CSV field, quoted when it must be (RFC 4180). */
const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function auditRoutes(ctx: Ctx): void {
  const { app, registry, db } = ctx;

  /** Email by actor, for the people among them. */
  const namesFor = async (orgId: string, rows: { actor: string }[]) => {
    const ids = [
      ...new Set(rows.flatMap((r) => (r.actor.startsWith("user:") ? [r.actor.slice(5)] : []))),
    ];
    if (ids.length === 0) return new Map<string, string>();
    const found = await db.withOrg(orgId, (tx) =>
      tx.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, ids)),
    );
    return new Map(found.map((u) => [`user:${u.id}`, u.email]));
  };

  const shape = (r: Row, names: Map<string, string>) => ({
    seq: r.seq,
    at: r.at,
    actor: r.actor,
    actorName: names.get(r.actor) ?? null,
    action: r.action,
    subject: r.subject,
    data: r.data as Record<string, unknown>,
    prevHash: r.prevHash,
    hash: r.hash,
  });

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/audit",
      summary:
        "The audit log, newest first, filtered; with people named and the whole hash chain checked",
      query: ListQuery,
      access: "audit",
      mutating: false,
      tags: ["audit"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const q = parseQuery(ListQuery, c.req.query());
      const where: SQL[] = rangeWhere(q.from, q.to);
      if (q.before) where.push(lt(auditLog.seq, q.before));
      if (q.action) where.push(like(auditLog.action, `${escapeLike(q.action)}%`));
      if (q.actor) where.push(sql`${auditLog.actor} = ${q.actor}`);
      if (q.subject) where.push(sql`${auditLog.subject} = ${q.subject}`);
      const { all, rows } = await db.withOrg(p.orgId, async (tx) => ({
        // The chain is checked over the whole log, whatever the page shows.
        all: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
        rows: await tx
          .select()
          .from(auditLog)
          .where(and(...where))
          .orderBy(desc(auditLog.seq))
          .limit(q.limit + 1),
      }));
      const chain = verifyAuditChain(
        all.map(({ orgId: _o, ...e }) => ({ ...e, data: e.data as AuditEntry["data"] })),
      );
      const page = rows.slice(0, q.limit);
      const names = await namesFor(p.orgId, page);
      return c.json({
        chain,
        entries: page.map((r) => shape(r, names)),
        ...(rows.length > q.limit ? { next: page.at(-1)?.seq } : {}),
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/audit/export",
      summary:
        "Export the audit log, oldest first: JSON lines with every hash, or CSV; the export is audited",
      access: "audit",
      mutating: true,
      tags: ["audit"],
      body: ExportBody,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const rows = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const found = await tx
            .select()
            .from(auditLog)
            .where(and(...rangeWhere(body.from, body.to)))
            .orderBy(asc(auditLog.seq));
          // Recorded after what it exports, so the export never contains itself.
          await audit({
            action: "audit.export",
            subject: `org:${p.orgId}`,
            data: {
              format: body.format,
              entries: found.length,
              ...(body.from ? { from: body.from } : {}),
              ...(body.to ? { to: body.to } : {}),
            },
          });
          return found;
        },
        actorOf(p),
      );
      const names = await namesFor(p.orgId, rows);
      const entries = rows.map((r) => shape(r, names));
      const [org] = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({ slug: organizations.slug })
          .from(organizations)
          .where(eq(organizations.id, p.orgId)),
      );
      const day = new Date().toISOString().slice(0, 10);
      const name = `audit-${org?.slug ?? "lab"}-${day}.${body.format}`;
      // One entry per line, each line ended: JSON lines with \n, CSV with \r\n (RFC 4180).
      const lines =
        body.format === "jsonl"
          ? entries.map((e) => JSON.stringify(e))
          : [
              "seq,at,actor,actor_name,action,subject,data,prev_hash,hash",
              ...entries.map((e) =>
                [
                  String(e.seq),
                  e.at,
                  e.actor,
                  e.actorName ?? "",
                  e.action,
                  e.subject ?? "",
                  JSON.stringify(e.data),
                  e.prevHash,
                  e.hash,
                ]
                  .map(csvField)
                  .join(","),
              ),
            ];
      const eol = body.format === "jsonl" ? "\n" : "\r\n";
      const content = lines.map((l) => `${l}${eol}`).join("");
      return c.body(content, 200, {
        "content-type":
          body.format === "jsonl"
            ? "application/x-ndjson; charset=utf-8"
            : "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
      });
    },
  );
}
