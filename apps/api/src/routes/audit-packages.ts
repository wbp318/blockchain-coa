// Audit packages (spec 9.5, 9.1 "Audit", scenario S7; plan P9.5). An auditor asks for one COA,
// one lab sample, or a date range, and gets one zip that `coa-verify audit` checks against the
// chain without trusting the lab:
//
//   manifest.json                 every other file with its SHA-256
//   issuer.json                   the issuer metadata document
//   coas/<coaId>/bundle.json      each COA's proof bundle, and its PDF beside it
//   intakes/<intakeId>/bundle.json
//   evidence/<leafHash>.json      evidence proofs, for leaves whose batch root is recorded
//   audit-log/<first>-<last>.jsonl  runs of the audit log, each ending at a checkpoint
//
// What is in scope. A COA: it, the COAs it corrects and that correct it, their intakes, the
// evidence they link, and the evidence and intakes of the same lab sample. A lab sample: its
// issued COAs, its intakes, and its evidence. A date range: what was approved, received, or
// stored in it. Then the audit-log entries about any of those (all the entries in a date range),
// each run of them carried on to the first hourly checkpoint after it (9.3), with that
// checkpoint's proof: an entry is tamper-evident only as part of the hash chain up to a
// committed head. Entries no checkpoint covers yet go in a run of their own, which the verifier
// reports as not yet covered. A leaf whose batch root is not yet on-chain has no proof to give
// and is left out; the audit entry counts it.
import {
  type AuditPackageManifest,
  compareCodePoints,
  isManifestPath,
  normalizeId26,
  sha256Hex,
  timestampFromSeconds,
} from "@vcoa/core";
import {
  auditLog,
  coas,
  evidenceBatches,
  evidenceLeaves,
  intakes,
  organizations,
  type Tx,
} from "@vcoa/db";
import { and, asc, between, eq, gte, inArray, lte, or, type SQL, sql } from "drizzle-orm";
import { zipSync } from "fflate";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { coaBundle, intakeBundle } from "../coas/bundle.ts";
import { Problem } from "../http.ts";
import { publishedIssuerMetadata } from "../issuer.ts";
import { orgContext } from "../org.ts";

const ISSUED = ["approved", "recorded", "superseded", "revoked"];
/** Beyond these a package is too big to build in one request; narrow the scope. */
const MAX_COAS = 1_000;
const MAX_ENTRIES = 200_000;

const Time = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "a date and time")
  .transform((s) => timestampFromSeconds(Math.floor(Date.parse(s) / 1000)));

const PackageBody = z
  .strictObject({
    coaId: z.string().min(1).optional(),
    labSampleId: z.string().min(1).max(128).optional(),
    from: Time.optional(),
    to: Time.optional(),
  })
  .refine(
    (b) =>
      [b.coaId !== undefined, b.labSampleId !== undefined, b.from !== undefined].filter(Boolean)
        .length === 1 && (b.from === undefined) === (b.to === undefined),
    "give one scope: coaId, labSampleId, or from and to",
  );

const enc = new TextEncoder();
const jsonFile = (v: unknown) => enc.encode(`${JSON.stringify(v, null, 1)}\n`);

type CoaRow = typeof coas.$inferSelect;
type IntakeRow = typeof intakes.$inferSelect;

interface Checkpoint {
  last: number;
  leafHash: string;
  proof: unknown;
}

/**
 * The runs of the log to include: the relevant entries grouped by the first checkpoint at or
 * after each, every run carried on to its checkpoint, runs that touch merged; entries after the
 * last checkpoint in a run of their own.
 */
export function logRuns(
  relevant: readonly number[],
  checkpoints: readonly Checkpoint[],
): { first: number; last: number; checkpoint?: Checkpoint }[] {
  const byLast = [...checkpoints].sort((a, b) => a.last - b.last);
  const groups = new Map<
    number | "tail",
    { first: number; last: number; checkpoint?: Checkpoint }
  >();
  for (const s of [...new Set(relevant)].sort((a, b) => a - b)) {
    const cp = byLast.find((c) => c.last >= s);
    const key = cp ? cp.last : "tail";
    const g = groups.get(key);
    if (g) g.last = cp ? cp.last : Math.max(g.last, s);
    else groups.set(key, { first: s, last: cp ? cp.last : s, ...(cp ? { checkpoint: cp } : {}) });
  }
  const sorted = [...groups.values()].sort((a, b) => a.first - b.first);
  const out: { first: number; last: number; checkpoint?: Checkpoint }[] = [];
  for (const g of sorted) {
    const prev = out.at(-1);
    // A covered run absorbs the next covered one when they touch; the tail stays apart.
    if (prev?.checkpoint && g.checkpoint && g.first <= prev.last + 1) {
      prev.last = g.last;
      prev.checkpoint = g.checkpoint;
    } else {
      out.push({ ...g });
    }
  }
  return out;
}

/** The COA, the ones it corrects, and the ones that correct it. */
async function correctionFamily(tx: Tx, start: CoaRow): Promise<CoaRow[]> {
  const seen = new Map<string, CoaRow>([[start.coaId, start]]);
  let back: CoaRow | undefined = start;
  while (back?.supersedesCoaId) {
    const [prev]: CoaRow[] = await tx
      .select()
      .from(coas)
      .where(eq(coas.coaId, back.supersedesCoaId));
    if (prev === undefined || seen.has(prev.coaId)) break;
    seen.set(prev.coaId, prev);
    back = prev;
  }
  let frontier = [start.coaId];
  while (frontier.length > 0) {
    const next: CoaRow[] = await tx
      .select()
      .from(coas)
      .where(inArray(coas.supersedesCoaId, frontier));
    frontier = [];
    for (const r of next) {
      if (seen.has(r.coaId)) continue;
      seen.set(r.coaId, r);
      frontier.push(r.coaId);
    }
  }
  return [...seen.values()];
}

export function auditPackageRoutes(ctx: Ctx): void {
  const { app, registry, storage, secrets, now } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/audit-packages",
      summary:
        "Build an audit package (a zip) for a COA, a lab sample, or a date range: bundles, PDFs, evidence proofs, and the audit log up to its checkpoints. The export is audited",
      access: "audit",
      mutating: true,
      tags: ["audit"],
      body: PackageBody,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const at = now();
      const built = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const org = await orgContext(tx, p.orgId);
          const content = sql`${coas.record}`;

          // The records in scope.
          let coaRows: CoaRow[] = [];
          let intakeRows: IntakeRow[] = [];
          let samples: string[] = [];
          let scope: Record<string, string>;
          if (body.coaId !== undefined) {
            const id = normalizeId26(body.coaId) ?? body.coaId;
            const [row] = await tx.select().from(coas).where(eq(coas.coaId, id));
            if (row === undefined) throw new Problem(404, "Not found", `no COA ${body.coaId}`);
            if (row.record === null) {
              throw new Problem(409, "Not approved", "a COA is in an audit package once approved");
            }
            coaRows = (await correctionFamily(tx, row)).filter((r) => r.record !== null);
            samples = [
              ...new Set(
                coaRows.flatMap((r) => {
                  const s = (r.record as { sample?: { labSampleId?: string } }).sample?.labSampleId;
                  return s ? [s] : [];
                }),
              ),
            ];
            scope = { coaId: id };
          } else if (body.labSampleId !== undefined) {
            samples = [body.labSampleId];
            coaRows = await tx
              .select()
              .from(coas)
              .where(
                and(
                  inArray(coas.state, ISSUED),
                  sql`${content} -> 'sample' ->> 'labSampleId' = ${body.labSampleId}`,
                ),
              );
            scope = { labSampleId: body.labSampleId };
          } else {
            const from = new Date(body.from as string);
            const to = new Date(body.to as string);
            coaRows = await tx
              .select()
              .from(coas)
              .where(and(inArray(coas.state, ISSUED), between(coas.approvedAt, from, to)));
            intakeRows = await tx
              .select()
              .from(intakes)
              .where(between(intakes.createdAt, from, to));
            scope = { from: body.from as string, to: body.to as string };
          }
          if (coaRows.length > MAX_COAS) {
            throw new Problem(422, "Too large", `${coaRows.length} COAs; narrow the date range`);
          }

          // Intakes: those the COAs name, and those of the same samples.
          const intakeIds = coaRows.flatMap((r) => (r.intakeId ? [r.intakeId] : []));
          const intakeWhere: SQL[] = [];
          if (intakeIds.length > 0) intakeWhere.push(inArray(intakes.intakeId, intakeIds));
          for (const s of samples) {
            intakeWhere.push(sql`${intakes.record} -> 'sample' ->> 'labSampleId' = ${s}`);
          }
          if (intakeWhere.length > 0) {
            const more = await tx
              .select()
              .from(intakes)
              .where(or(...intakeWhere));
            const have = new Set(intakeRows.map((r) => r.intakeId));
            intakeRows = [...intakeRows, ...more.filter((r) => !have.has(r.intakeId))];
          }

          // Evidence: what the COAs link, what names the samples, or what was stored in range.
          const linked = coaRows.flatMap((r) =>
            ((r.record as { evidence?: { leaf: string }[] }).evidence ?? []).map((e) => e.leaf),
          );
          const leafWhere: SQL[] = [];
          if (linked.length > 0) leafWhere.push(inArray(evidenceLeaves.leafHash, linked));
          for (const s of samples) {
            leafWhere.push(
              sql`${evidenceLeaves.leaf} -> 'labSampleIds' @> ${JSON.stringify([s])}::jsonb`,
            );
          }
          if (body.from !== undefined) {
            leafWhere.push(
              between(evidenceLeaves.createdAt, new Date(body.from), new Date(body.to as string)),
            );
          }
          const leafRows =
            leafWhere.length === 0
              ? []
              : await tx
                  .select({
                    leafHash: evidenceLeaves.leafHash,
                    leaf: evidenceLeaves.leaf,
                    proof: evidenceLeaves.proof,
                    state: evidenceBatches.state,
                  })
                  .from(evidenceLeaves)
                  .leftJoin(
                    evidenceBatches,
                    and(
                      eq(evidenceBatches.orgId, evidenceLeaves.orgId),
                      eq(evidenceBatches.id, evidenceLeaves.batchId),
                    ),
                  )
                  .where(or(...leafWhere));
          const proven = (s: string | null) => s === "recorded" || s === "finalized";
          const proofs = new Map(
            leafRows.filter((r) => proven(r.state)).map((r) => [r.leafHash, r.proof]),
          );
          const skipped = leafRows.length - proofs.size;

          // The audit log: the entries about these, each run carried on to its checkpoint.
          let relevant: number[];
          if (body.from !== undefined) {
            relevant = (
              await tx
                .select({ seq: auditLog.seq })
                .from(auditLog)
                .where(and(gte(auditLog.at, body.from), lte(auditLog.at, body.to as string)))
            ).map((r) => r.seq);
          } else {
            const subjects = [
              ...coaRows.map((r) => `coa:${r.coaId}`),
              ...intakeRows.map((r) => `intake:${r.intakeId}`),
              ...leafRows.map((r) => `evidence:${r.leafHash}`),
            ];
            relevant =
              subjects.length === 0
                ? []
                : (
                    await tx
                      .select({ seq: auditLog.seq })
                      .from(auditLog)
                      .where(inArray(auditLog.subject, subjects))
                  ).map((r) => r.seq);
          }
          const checkpointRows = await tx
            .select({
              leafHash: evidenceLeaves.leafHash,
              path: sql<string>`${evidenceLeaves.leaf} -> 'manifest' -> 0 ->> 'path'`,
              proof: evidenceLeaves.proof,
            })
            .from(evidenceLeaves)
            .innerJoin(
              evidenceBatches,
              and(
                eq(evidenceBatches.orgId, evidenceLeaves.orgId),
                eq(evidenceBatches.id, evidenceLeaves.batchId),
              ),
            )
            .where(
              and(
                sql`${evidenceLeaves.leaf} ->> 'kind' = 'audit-log'`,
                inArray(evidenceBatches.state, ["recorded", "finalized"]),
              ),
            );
          const checkpoints: Checkpoint[] = checkpointRows.flatMap((r) => {
            const m = /^audit-log\/\d+-(\d+)$/.exec(r.path);
            return m ? [{ last: Number(m[1]), leafHash: r.leafHash, proof: r.proof }] : [];
          });
          const runs = logRuns(relevant, checkpoints);
          const entries = runs.reduce((n, r) => n + (r.last - r.first + 1), 0);
          if (entries > MAX_ENTRIES) {
            throw new Problem(422, "Too large", `${entries} audit-log entries; narrow the scope`);
          }

          // The files.
          const files: Record<string, Uint8Array> = {};
          files["issuer.json"] = jsonFile(publishedIssuerMetadata(org.settings));
          for (const r of coaRows) {
            files[`coas/${r.coaId}/bundle.json`] = jsonFile(
              await coaBundle(tx, secrets, p.orgId, r),
            );
            const name = (r.record as { file?: { name?: string } }).file?.name ?? "";
            const safe = isManifestPath(name) && !name.includes("/") ? name : `${r.coaId}.pdf`;
            const bytes = r.fileKey === null ? undefined : await storage.get(r.fileKey);
            if (bytes) files[`coas/${r.coaId}/${safe}`] = bytes;
          }
          for (const r of intakeRows) {
            files[`intakes/${r.intakeId}/bundle.json`] = jsonFile(
              await intakeBundle(tx, secrets, p.orgId, r),
            );
          }
          for (const run of runs) {
            const rows = await tx
              .select()
              .from(auditLog)
              .where(between(auditLog.seq, run.first, run.last))
              .orderBy(asc(auditLog.seq));
            files[`audit-log/${run.first}-${run.last}.jsonl`] = enc.encode(
              rows
                .map(
                  (e) =>
                    `${JSON.stringify({
                      seq: e.seq,
                      at: e.at,
                      actor: e.actor,
                      action: e.action,
                      subject: e.subject,
                      data: e.data,
                      prevHash: e.prevHash,
                      hash: e.hash,
                    })}\n`,
                )
                .join(""),
            );
            if (run.checkpoint) proofs.set(run.checkpoint.leafHash, run.checkpoint.proof);
          }
          for (const [leafHash, proof] of proofs)
            files[`evidence/${leafHash}.json`] = jsonFile(proof);

          const manifest: AuditPackageManifest = {
            type: "audit-package",
            v: 1,
            createdAt: timestampFromSeconds(Math.floor(at.getTime() / 1000)),
            issuer: org.issuer,
            files: Object.keys(files)
              .sort(compareCodePoints)
              .map((path) => ({ path, sha256: sha256Hex(files[path] as Uint8Array) })),
          };
          files["manifest.json"] = jsonFile(manifest);
          const manifestSha256 = sha256Hex(files["manifest.json"]);
          await audit({
            action: "audit.package",
            subject: `org:${p.orgId}`,
            data: {
              ...scope,
              coas: coaRows.length,
              intakes: intakeRows.length,
              evidence: proofs.size,
              ...(skipped > 0 ? { evidenceNotYetRecorded: skipped } : {}),
              auditLog: runs.map((r) => `${r.first}-${r.last}`),
              manifestSha256,
            },
          });
          const [named] = await tx
            .select({ slug: organizations.slug })
            .from(organizations)
            .where(eq(organizations.id, p.orgId));
          return { files, slug: named?.slug ?? "lab", scope, manifestSha256 };
        },
        actorOf(p),
      );
      // The zip's own timestamps are the package's, so the same package gives the same bytes.
      const zip = zipSync(built.files, { level: 6, mtime: at });
      const label = built.scope["coaId"] ?? built.scope["labSampleId"] ?? "range";
      const name = `audit-${built.slug}-${label.replace(/[^A-Za-z0-9._-]/g, "_")}-${at.toISOString().slice(0, 10)}.zip`;
      return new Response(zip as Uint8Array<ArrayBuffer>, {
        headers: {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="${name}"`,
          "x-audit-package-manifest-sha256": built.manifestSha256,
        },
      });
    },
  );
}
