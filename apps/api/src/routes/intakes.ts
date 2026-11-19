// Intakes (spec 6.2.2, 9.2). Creating one builds the record, fixes its batch reference, and queues
// it for the chain in one transaction (9.3); it is never edited afterwards, only revoked.
import {
  generateId26,
  generateNonce,
  HashSchema,
  IntakeRecordSchema,
  KIND,
  normalizeId26,
  ProtocolError,
  PURPOSES,
  purposeCode,
  REVOCATION_REASON_CODES,
  RevocationNoticeSchema,
  recordHash,
  timestampFromSeconds,
  validateDocument,
  validateIntakeDraft,
  ZERO_HASH,
} from "@vcoa/core";
import { chainOps, coas, enqueueChainOp, intakes } from "@vcoa/db";
import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { resolveBatchRef } from "../batches.ts";
import { type Env, Problem } from "../http.ts";
import { orgContext } from "../org.ts";
import { decodeCursor, LimitSchema, page, parseQuery } from "../paging.ts";

const STATES = ["queued", "recorded", "finalized", "revoked", "failed"] as const;

/** What the client sends: the record without its envelope, which the service fills in. */
const NewIntake = IntakeRecordSchema.omit({
  type: true,
  v: true,
  nonce: true,
  issuer: true,
  intakeId: true,
}).partial({ receivedAt: true });

const ListQuery = z.strictObject({
  state: z.enum(STATES).optional(),
  purpose: z.enum(PURPOSES).optional(),
  labSampleId: z.string().min(1).optional(),
  /** Part of the lab sample ID, product name, or tracking ID, in any case. */
  q: z.string().trim().min(1).max(100).optional(),
  batchRef: HashSchema.optional(),
  limit: LimitSchema,
  cursor: z.string().optional(),
});

function intakeIdParam(c: Context<Env>): string {
  const id = normalizeId26(c.req.param("intakeId") ?? "");
  if (id === undefined) throw new Problem(404, "Not found", "no such intake");
  return id;
}

const schemaProblem = (issues: string[]) =>
  new Problem(400, "Bad request", "the record does not match the schema", { issues });

export function intakeRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/intakes",
      summary:
        "Create an intake: build the record, fix its batch reference, queue it for the chain",
      access: "intake:write",
      mutating: true,
      tags: ["intakes"],
      body: NewIntake,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const created = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          const intakeId = generateId26();
          const record = {
            ...body,
            type: "intake",
            v: 1,
            nonce: generateNonce(),
            issuer: org.issuer,
            intakeId,
            receivedAt: body.receivedAt ?? timestampFromSeconds(Math.floor(at.getTime() / 1000)),
          };
          const checked = validateDocument(IntakeRecordSchema, record);
          if (!checked.ok) throw schemaProblem(checked.issues);
          const findings = validateIntakeDraft(org.profile, record);
          if (findings.errors.length > 0) {
            throw new Problem(
              422,
              "Profile requirements not met",
              `the ${org.profile.name} profile is not satisfied; see errors`,
              {
                profile: org.profile.id,
                errors: findings.errors,
              },
            );
          }
          const tracking = checked.value.sample.tracking;
          let batchRef: string | null = null;
          if (tracking !== undefined) {
            try {
              batchRef = await resolveBatchRef(
                tx,
                ctx.secrets,
                p.orgId,
                tracking,
                at,
                ctx.batchAuthority,
              );
            } catch (e) {
              if (e instanceof ProtocolError) throw schemaProblem([e.message]);
              throw e;
            }
          }
          const hash = recordHash(record);
          await tx.insert(intakes).values({
            orgId: p.orgId,
            intakeId,
            record,
            recordHash: hash,
            batchRef,
            purpose: checked.value.purpose,
            receivedAt: new Date(checked.value.receivedAt),
            state: "queued",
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
                kind: KIND.Intake,
                purpose: purposeCode(checked.value.purpose),
                batchRef: batchRef ?? ZERO_HASH,
                fileHash: ZERO_HASH,
                supersedes: ZERO_HASH,
              },
            },
            at,
          );
          await audit({
            action: "intake.create",
            subject: `intake:${intakeId}`,
            data: {
              recordHash: hash,
              labSampleId: checked.value.sample.labSampleId,
              ...(batchRef === null ? {} : { batchRef }),
            },
          });
          return { intakeId, recordHash: hash, batchRef, state: "queued" };
        },
        actorOf(p),
      );
      return c.json(created, 201);
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/intakes",
      summary: "List intakes, newest first",
      query: ListQuery,
      access: "read",
      mutating: false,
      tags: ["intakes"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const { state, purpose, labSampleId, q, batchRef, limit, cursor } = parseQuery(
        ListQuery,
        c.req.query(),
      );
      const where: SQL[] = [];
      if (q) {
        // %, _ and the escape character itself match only themselves.
        const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        where.push(
          sql`(${intakes.record}->'sample'->>'labSampleId' ilike ${like}
            or ${intakes.record}->'sample'->>'name' ilike ${like}
            or ${intakes.record}->'sample'->'tracking'->>'id' ilike ${like})`,
        );
      }
      if (state) where.push(eq(intakes.state, state));
      if (purpose) where.push(eq(intakes.purpose, purpose));
      if (batchRef) where.push(eq(intakes.batchRef, batchRef));
      if (labSampleId)
        where.push(sql`${intakes.record}->'sample'->>'labSampleId' = ${labSampleId}`);
      if (cursor) {
        const [at, id] = decodeCursor(cursor);
        where.push(sql`(${intakes.createdAt}, ${intakes.intakeId}) < (${at}, ${id})`);
      }
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            intakeId: intakes.intakeId,
            recordHash: intakes.recordHash,
            batchRef: intakes.batchRef,
            purpose: intakes.purpose,
            receivedAt: intakes.receivedAt,
            state: intakes.state,
            labSampleId: sql<string>`${intakes.record}->'sample'->>'labSampleId'`,
            name: sql<string | null>`${intakes.record}->'sample'->>'name'`,
            trackingId: sql<string | null>`${intakes.record}->'sample'->'tracking'->>'id'`,
            createdAt: intakes.createdAt,
          })
          .from(intakes)
          .where(and(...where))
          .orderBy(desc(intakes.createdAt), desc(intakes.intakeId))
          .limit(limit + 1),
      );
      return c.json(page(rows, limit, (r) => [r.createdAt, r.intakeId]));
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/intakes/:intakeId",
      summary: "An intake: its record, on-chain progress, and the COAs that name it",
      access: "read",
      mutating: false,
      tags: ["intakes"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const id = intakeIdParam(c);
      const found = await db.withOrg(p.orgId, async (tx) => {
        const [row] = await tx.select().from(intakes).where(eq(intakes.intakeId, id));
        if (row === undefined) return undefined;
        const ops = await tx
          .select({
            op: chainOps.op,
            state: chainOps.state,
            txHash: chainOps.txHash,
            blockNumber: chainOps.blockNumber,
            error: chainOps.error,
            createdAt: chainOps.createdAt,
          })
          .from(chainOps)
          .where(eq(chainOps.recordHash, row.recordHash))
          .orderBy(asc(chainOps.id));
        const linked = await tx
          .select({ coaId: coas.coaId, state: coas.state })
          .from(coas)
          .where(eq(coas.intakeId, id))
          .orderBy(asc(coas.createdAt));
        return { row, ops, linked };
      });
      if (found === undefined) throw new Problem(404, "Not found", "no such intake");
      const { row, ops, linked } = found;
      return c.json({
        intakeId: row.intakeId,
        state: row.state,
        recordHash: row.recordHash,
        batchRef: row.batchRef,
        record: row.record,
        revocation: row.revocation,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        chain: ops,
        coas: linked,
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/intakes/:intakeId/revoke",
      summary: "Revoke an intake entered in error; it stays in the batch history, shown as revoked",
      access: "coa:publish",
      stepUp: true,
      mutating: true,
      tags: ["intakes"],
      body: z.strictObject({
        reasonCode: z.literal(REVOCATION_REASON_CODES),
        reason: z.string().min(1),
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const id = intakeIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [row] = await tx
            .select()
            .from(intakes)
            .where(eq(intakes.intakeId, id))
            .for("update");
          if (row === undefined) throw new Problem(404, "Not found", "no such intake");
          if (row.state === "revoked") throw new Problem(409, "Conflict", "already revoked");
          if (row.state === "failed") {
            throw new Problem(
              409,
              "Conflict",
              "this intake was never recorded, so there is nothing to revoke",
            );
          }
          const org = await orgContext(tx, p.orgId);
          // Where the intake is: the organization's registry, or one it used before (8.7).
          const held = (row.record as { issuer?: typeof org.issuer } | null)?.issuer ?? org.issuer;
          const notice = {
            type: "revocation",
            v: 1,
            nonce: generateNonce(),
            issuer: held,
            recordHash: row.recordHash,
            reasonCode: body.reasonCode,
            reason: body.reason,
            date: at.toISOString().slice(0, 10),
          };
          const checked = validateDocument(RevocationNoticeSchema, notice);
          if (!checked.ok) throw schemaProblem(checked.issues);
          const reasonHash = recordHash(notice);
          await tx
            .update(intakes)
            .set({ state: "revoked", revocation: notice })
            .where(eq(intakes.intakeId, id));
          await enqueueChainOp(
            tx,
            p.orgId,
            {
              op: "revoke",
              recordHash: row.recordHash,
              payload: { reasonCode: body.reasonCode, reasonHash },
            },
            at,
            held.chainId,
          );
          await audit({
            action: "intake.revoke",
            subject: `intake:${id}`,
            data: { reasonCode: body.reasonCode, reason: body.reason, reasonHash },
          });
          return { intakeId: id, state: "revoked", reasonHash };
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );
}
