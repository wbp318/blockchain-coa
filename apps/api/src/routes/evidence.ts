// Evidence leaves (spec 6.4, 9.2; plan P9.1). A machine submits a leaf, a manifest of files with
// their sizes and SHA-256 hashes, never the files themselves; the service adds the envelope (type,
// nonce, issuer) and keeps it. The worker puts waiting leaves into a Merkle batch every interval
// and records the batch's root on-chain (9.3); from then on a leaf's proof can be fetched.
//
// The console lists leaves (newest first; by lab sample, kind, or batch) and batches, and a leaf's
// page shows its batch's anchor and the COAs that link it (9.1; plan P9.4).
//
// Submitting needs an API key with `evidence:write`: no staff role includes it (9.1), because
// evidence comes from instruments and the lab agent (9.6), not from someone typing a manifest.
// A leaf of kind `audit-log` is refused: only the worker's hourly checkpoint makes one (9.3), so
// that a checkpoint on-chain always means the service's own log, never a client's claim about it.
import {
  EVIDENCE_KINDS,
  EvidenceLeafSchema,
  generateNonce,
  HashSchema,
  recordHash,
  timestampFromSeconds,
  validateDocument,
} from "@vcoa/core";
import { chainRecords, coas, evidenceBatches, evidenceLeaves, type Tx } from "@vcoa/db";
import { and, desc, eq, lt, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { type Env, Problem } from "../http.ts";
import { orgContext } from "../org.ts";
import { LimitSchema, parseQuery } from "../paging.ts";

/** How far ahead of the service's clock a leaf's `createdAt` may be (a workstation's clock). */
const CLOCK_SKEW_SECONDS = 300;

const Text = z.string().min(1);

/**
 * What the client sends: the leaf without its envelope. The manifest's order and path rules are
 * checked on the whole leaf (6.4), so the client hears exactly which entry breaks them.
 */
const NewLeaf = z.strictObject({
  kind: z.enum(EVIDENCE_KINDS),
  createdAt: z.string().optional(),
  source: z
    .strictObject({ instrument: Text.optional(), host: Text.optional(), software: Text.optional() })
    .optional(),
  labSampleIds: z.array(Text).min(1).optional(),
  manifest: z
    .array(z.strictObject({ path: z.string(), size: z.number().int(), sha256: z.string() }))
    .min(1)
    .max(100_000),
});

export type EvidenceState = "waiting" | "batched" | "recorded" | "finalized";

/** Keyset paging by a number (a leaf's `seq`, a batch's `id`), newest first. */
const numberCursor = (n: number) => Buffer.from(JSON.stringify([n])).toString("base64url");
function readNumberCursor(s: string): number {
  try {
    const [n] = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown[];
    if (Number.isSafeInteger(n)) return n as number;
  } catch {}
  throw new Problem(400, "Bad request", "invalid cursor");
}

const LeafQuery = z.strictObject({
  /** Leaves that name this lab sample (6.4 `labSampleIds`). */
  labSampleId: z.string().min(1).optional(),
  kind: z.enum(EVIDENCE_KINDS).optional(),
  batch: z.coerce.number().int().min(1).optional(),
  limit: LimitSchema,
  cursor: z.string().optional(),
});

const BatchQuery = z.strictObject({ limit: LimitSchema, cursor: z.string().optional() });

function leafHashParam(c: Context<Env>): string {
  const h = c.req.param("leafHash") ?? "";
  if (!HashSchema.safeParse(h).success) throw new Problem(404, "Not found", "no such leaf");
  return h;
}

export function evidenceRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/evidence",
      summary:
        "List evidence leaves, newest first: by lab sample, kind, or batch. Each with its state and batch, without its manifest",
      query: LeafQuery,
      access: "read",
      mutating: false,
      tags: ["evidence"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const q = parseQuery(LeafQuery, c.req.query());
      const where: SQL[] = [eq(evidenceLeaves.orgId, p.orgId)];
      if (q.labSampleId) {
        where.push(
          sql`${evidenceLeaves.leaf} -> 'labSampleIds' @> ${JSON.stringify([q.labSampleId])}::jsonb`,
        );
      }
      if (q.kind) where.push(sql`${evidenceLeaves.leaf} ->> 'kind' = ${q.kind}`);
      if (q.batch) where.push(eq(evidenceLeaves.batchId, q.batch));
      if (q.cursor) where.push(lt(evidenceLeaves.seq, readNumberCursor(q.cursor)));
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            seq: evidenceLeaves.seq,
            leafHash: evidenceLeaves.leafHash,
            kind: sql<string>`${evidenceLeaves.leaf} ->> 'kind'`,
            createdAt: sql<string>`${evidenceLeaves.leaf} ->> 'createdAt'`,
            source: sql<unknown>`${evidenceLeaves.leaf} -> 'source'`,
            labSampleIds: sql<unknown>`${evidenceLeaves.leaf} -> 'labSampleIds'`,
            files: sql<number>`jsonb_array_length(${evidenceLeaves.leaf} -> 'manifest')`,
            firstPath: sql<string>`${evidenceLeaves.leaf} -> 'manifest' -> 0 ->> 'path'`,
            storedAt: evidenceLeaves.createdAt,
            batchId: evidenceLeaves.batchId,
            index: evidenceLeaves.leafIndex,
            root: evidenceBatches.root,
            batchState: evidenceBatches.state,
          })
          .from(evidenceLeaves)
          .leftJoin(
            evidenceBatches,
            and(
              eq(evidenceBatches.orgId, evidenceLeaves.orgId),
              eq(evidenceBatches.id, evidenceLeaves.batchId),
            ),
          )
          .where(and(...where))
          .orderBy(desc(evidenceLeaves.seq))
          .limit(q.limit + 1),
      );
      const items = rows.slice(0, q.limit).map((r) => ({
        leafHash: r.leafHash,
        kind: r.kind,
        createdAt: r.createdAt,
        storedAt: r.storedAt,
        source: r.source ?? null,
        labSampleIds: r.labSampleIds ?? [],
        files: Number(r.files),
        firstPath: r.firstPath,
        state: stateOf(r.batchState ?? undefined),
        batch: r.batchId === null ? null : { id: r.batchId, root: r.root, index: r.index },
      }));
      const last = rows[q.limit - 1];
      return c.json({
        items,
        ...(rows.length > q.limit && last ? { next: numberCursor(last.seq) } : {}),
      });
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/evidence-batches",
      summary:
        "List evidence batches, newest first: root, size, state, and where the root was recorded",
      query: BatchQuery,
      access: "read",
      mutating: false,
      tags: ["evidence"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const q = parseQuery(BatchQuery, c.req.query());
      const where: SQL[] = [eq(evidenceBatches.orgId, p.orgId)];
      if (q.cursor) where.push(lt(evidenceBatches.id, readNumberCursor(q.cursor)));
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            id: evidenceBatches.id,
            root: evidenceBatches.root,
            size: evidenceBatches.size,
            state: evidenceBatches.state,
            closedAt: evidenceBatches.closedAt,
            txHash: chainRecords.txHash,
            blockNumber: chainRecords.blockNumber,
            recordedAt: chainRecords.recordedAt,
          })
          .from(evidenceBatches)
          .leftJoin(
            chainRecords,
            and(
              eq(chainRecords.orgId, evidenceBatches.orgId),
              eq(chainRecords.recordHash, evidenceBatches.root),
            ),
          )
          .where(and(...where))
          .orderBy(desc(evidenceBatches.id))
          .limit(q.limit + 1),
      );
      const items = rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        root: r.root,
        size: r.size,
        state: stateOf(r.state),
        closedAt: r.closedAt,
        anchor:
          r.txHash === null
            ? null
            : { txHash: r.txHash, blockNumber: r.blockNumber, recordedAt: r.recordedAt },
      }));
      const last = rows[q.limit - 1];
      return c.json({
        items,
        ...(rows.length > q.limit && last ? { next: numberCursor(last.id) } : {}),
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/evidence",
      summary:
        "Submit an evidence leaf: a manifest of files by path, size, and SHA-256. Returns its leafHash; its batch is recorded within the batching interval",
      access: "evidence:write",
      mutating: true,
      tags: ["evidence"],
      body: NewLeaf,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      if (body.kind === "audit-log") {
        throw new Problem(
          422,
          "Audit-log leaves are the service's",
          "the service checkpoints its audit log every hour itself; submit files under another kind",
        );
      }
      const at = now();
      const created = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          const leaf = {
            type: "evidence",
            v: 1,
            nonce: generateNonce(),
            issuer: org.issuer,
            ...body,
            createdAt: body.createdAt ?? timestampFromSeconds(Math.floor(at.getTime() / 1000)),
          };
          const checked = validateDocument(EvidenceLeafSchema, leaf);
          if (!checked.ok) {
            throw new Problem(400, "Bad request", "the leaf does not match the schema", {
              issues: checked.issues,
            });
          }
          if (Date.parse(checked.value.createdAt) > at.getTime() + CLOCK_SKEW_SECONDS * 1000) {
            throw new Problem(
              422,
              "Created in the future",
              `createdAt is more than ${CLOCK_SKEW_SECONDS / 60} minutes ahead of the service's clock; check the clock of the computer that made the leaf`,
            );
          }
          const leafHash = recordHash(checked.value);
          await tx
            .insert(evidenceLeaves)
            .values({ orgId: p.orgId, leafHash, leaf: checked.value, createdAt: at });
          await audit({
            action: "evidence.submit",
            subject: `evidence:${leafHash}`,
            data: {
              kind: checked.value.kind,
              files: checked.value.manifest.length,
              bytes: checked.value.manifest.reduce((s, f) => s + f.size, 0),
              ...(checked.value.labSampleIds ? { labSampleIds: checked.value.labSampleIds } : {}),
            },
          });
          return { leafHash, leaf: checked.value, state: "waiting" as EvidenceState };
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
      path: "/api/v1/evidence/:leafHash",
      summary:
        "An evidence leaf: the leaf, its batch and where its root was recorded, and the COAs that link it",
      access: "read",
      mutating: false,
      tags: ["evidence"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const leafHash = leafHashParam(c);
      const found = await db.withOrg(p.orgId, async (tx) => {
        const f = await leafWithBatch(tx, p.orgId, leafHash);
        if (f === undefined) return undefined;
        const root = f.batch?.root ?? undefined;
        let anchor: { txHash: string; blockNumber: number; recordedAt: Date } | undefined;
        if (root !== undefined) {
          [anchor] = await tx
            .select({
              txHash: chainRecords.txHash,
              blockNumber: chainRecords.blockNumber,
              recordedAt: chainRecords.recordedAt,
            })
            .from(chainRecords)
            .where(and(eq(chainRecords.orgId, p.orgId), eq(chainRecords.recordHash, root)));
        }
        // The COAs whose draft or record lists this leaf (6.2 `evidence`).
        const content = sql`coalesce(${coas.record}, ${coas.draft})`;
        const linkedBy = await tx
          .select({
            coaId: coas.coaId,
            state: coas.state,
            reportNumber: sql<string | null>`${content} -> 'report' ->> 'number'`,
          })
          .from(coas)
          .where(sql`${content} -> 'evidence' @> ${JSON.stringify([{ leaf: leafHash }])}::jsonb`)
          .orderBy(desc(coas.createdAt));
        return { ...f, anchor, linkedBy };
      });
      if (found === undefined) throw new Problem(404, "Not found", "no such leaf");
      const { row, batch, anchor, linkedBy } = found;
      return c.json({
        leafHash,
        leaf: row.leaf,
        state: stateOf(batch?.state),
        createdAt: row.createdAt,
        batch:
          batch === undefined
            ? null
            : {
                id: batch.id,
                root: batch.root,
                size: batch.size,
                index: row.leafIndex,
                closedAt: batch.closedAt,
                anchor: anchor ?? null,
              },
        coas: linkedBy,
      });
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/evidence/:leafHash/proof",
      summary:
        "The leaf's evidence proof (6.4), once its batch's root is recorded on-chain; 409 while it waits",
      access: "read",
      mutating: false,
      tags: ["evidence"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const leafHash = leafHashParam(c);
      const found = await db.withOrg(p.orgId, (tx) => leafWithBatch(tx, p.orgId, leafHash));
      if (found === undefined) throw new Problem(404, "Not found", "no such leaf");
      const state = stateOf(found.batch?.state);
      if (state !== "recorded" && state !== "finalized") {
        throw new Problem(
          409,
          "Not recorded yet",
          state === "waiting"
            ? "the leaf waits for the next batch"
            : "the leaf's batch is closed and its root waits to be recorded",
          { state },
        );
      }
      return c.json(found.row.proof);
    },
  );
}

async function leafWithBatch(tx: Tx, orgId: string, leafHash: string) {
  const [row] = await tx
    .select()
    .from(evidenceLeaves)
    .where(and(eq(evidenceLeaves.orgId, orgId), eq(evidenceLeaves.leafHash, leafHash)));
  if (row === undefined) return undefined;
  if (row.batchId === null) return { row, batch: undefined };
  const [batch] = await tx
    .select()
    .from(evidenceBatches)
    .where(and(eq(evidenceBatches.orgId, orgId), eq(evidenceBatches.id, row.batchId)));
  return { row, batch };
}

/** A leaf's state from its batch's: no batch yet, closed (root queued), recorded, finalized. */
function stateOf(batchState: string | undefined): EvidenceState {
  if (batchState === undefined) return "waiting";
  if (batchState === "recorded" || batchState === "finalized") return batchState;
  return "batched";
}
