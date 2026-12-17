// COAs (spec 6.2.1, 9.1, 9.2): reserve a link; upload the PDF with its draft; edit; submit;
// approve (freeze, hash, queue for the chain); supersede; revoke. Also the file, QR artwork, and
// the proof bundle. States: reserved -> draft -> submitted -> approved -> recorded, then perhaps
// superseded or revoked; failed if recording cannot succeed.
import {
  buildLink,
  CoaRecordSchema,
  generateId26,
  generateNonce,
  HASH_RE,
  KIND,
  normalizeId26,
  purposeCode,
  REVOCATION_REASON_CODES,
  RevocationNoticeSchema,
  recordHash,
  sha256Hex,
  validateDocument,
  ZERO_HASH,
} from "@vcoa/core";
import {
  chainOps,
  coaFileKey,
  coas,
  enqueueChainOp,
  evidenceBatches,
  evidenceLeaves,
  intakes,
  type Tx,
} from "@vcoa/db";
import { and, asc, desc, eq, inArray, ne, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { resolveBatchRef } from "../batches.ts";
import { coaBundle } from "../coas/bundle.ts";
import {
  buildRecord,
  type CoaFacts,
  draftFindings,
  draftFromRecord,
  draftShapeIssues,
  linkedLeaves,
  type Supersession,
  SupersessionSchema,
} from "../coas/draft.ts";
import {
  PdfRefused,
  type RefusalCode,
  STAMP_MODES,
  type StampMode,
  stampPdf,
} from "../coas/stamp.ts";
import { type Env, Problem } from "../http.ts";
import { type OrgContext, orgContext } from "../org.ts";
import { decodeCursor, LimitSchema, page, parseQuery } from "../paging.ts";
import { baleQrContent, qrContent, qrPng, qrSvg } from "../qr.ts";

type CoaRow = typeof coas.$inferSelect;
type Obj = Record<string, unknown>;

const STATES = [
  "reserved",
  "draft",
  "submitted",
  "approved",
  "recorded",
  "superseded",
  "revoked",
  "failed",
] as const;
/** States in which a COA's record is, or is about to be, on-chain and not revoked. */
const ISSUED = ["approved", "recorded", "superseded"];
const NO_INTAKE_REASONS = ["legacy", "intake-not-recorded", "other"] as const;

function coaIdParam(c: Context<Env>): string {
  const id = normalizeId26(c.req.param("coaId") ?? "");
  if (id === undefined) throw new Problem(404, "Not found", "no such COA");
  return id;
}

async function findCoa(tx: Tx, coaId: string, lock = false): Promise<CoaRow> {
  const q = tx.select().from(coas).where(eq(coas.coaId, coaId));
  const [row] = lock ? await q.for("update") : await q;
  if (row === undefined) throw new Problem(404, "Not found", "no such COA");
  return row;
}

/** An intake named in a request body: 422 rather than 404, since the path was found. */
async function linkIntake(tx: Tx, given: string): Promise<string> {
  const id = normalizeId26(given);
  const [row] =
    id === undefined
      ? []
      : await tx.select({ id: intakes.intakeId }).from(intakes).where(eq(intakes.intakeId, id));
  if (row === undefined) throw new Problem(422, "Unknown intake", `no intake ${given}`);
  return row.id;
}

/** What the service knows about a COA beyond its draft (see CoaFacts). */
async function factsFor(tx: Tx, org: OrgContext, row: CoaRow): Promise<CoaFacts> {
  const facts: CoaFacts = { coaId: row.coaId, issuer: org.issuer };
  if (row.fileSha256 !== null && row.fileName !== null && row.fileSize !== null) {
    facts.file = {
      name: row.fileName,
      size: row.fileSize,
      sha256: row.fileSha256,
      ...(row.fileSourceSha256 ? { sourceSha256: row.fileSourceSha256 } : {}),
    };
    const [other] = await tx
      .select({ coaId: coas.coaId })
      .from(coas)
      .where(
        and(
          eq(coas.fileSha256, row.fileSha256),
          ne(coas.coaId, row.coaId),
          inArray(coas.state, ISSUED),
          // Reissuing the same file is allowed when superseding the COA that holds it (7.4).
          ...(row.supersedesCoaId === null ? [] : [ne(coas.coaId, row.supersedesCoaId)]),
        ),
      )
      .limit(1);
    if (other) facts.fileUsedBy = other.coaId;
  }
  if (row.intakeId !== null) {
    const [intake] = await tx.select().from(intakes).where(eq(intakes.intakeId, row.intakeId));
    if (intake) {
      const record = intake.record as { sample: { tracking?: CoaFacts["intake"] & {} } };
      facts.intake = {
        recordHash: intake.recordHash,
        state: intake.state,
        ...(record.sample.tracking === undefined
          ? {}
          : { tracking: record.sample.tracking as never }),
      };
    }
  }
  const leaves = linkedLeaves((row.draft ?? {}) as Obj);
  if (leaves.length > 0) {
    const found = await tx
      .select({
        leafHash: evidenceLeaves.leafHash,
        leaf: evidenceLeaves.leaf,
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
      .where(inArray(evidenceLeaves.leafHash, leaves));
    facts.evidence = Object.fromEntries(
      found.map((r) => [
        r.leafHash,
        {
          kind: (r.leaf as { kind: string }).kind,
          onChain: r.state === "recorded" || r.state === "finalized",
        },
      ]),
    );
  }
  if (row.supersedesCoaId !== null) {
    const [old] = await tx.select().from(coas).where(eq(coas.coaId, row.supersedesCoaId));
    if (old?.record && old.recordHash) {
      // A superseding record goes on the registry of the one it replaces (7.4), which after a
      // move to another chain may be one the lab used before (8.7).
      facts.issuer = (old.record as { issuer: CoaFacts["issuer"] }).issuer;
      facts.supersedes = {
        recordHash: old.recordHash,
        coaId: old.coaId,
        revision: (old.record as { report: { revision: number } }).report.revision,
        supersession: row.supersession as Supersession,
      };
    }
  }
  return facts;
}

/** A COA as the API shows it; drafts carry their findings. */
async function view(tx: Tx, org: OrgContext, row: CoaRow) {
  const editable = row.state === "draft" || row.state === "submitted";
  const checked = editable
    ? draftFindings((row.draft ?? {}) as Obj, await factsFor(tx, org, row), org.profile)
    : undefined;
  return {
    coaId: row.coaId,
    state: row.state,
    link: buildLink(org.verifyBaseUrl, row.coaId),
    draft: row.draft,
    record: row.record,
    recordHash: row.recordHash,
    batchRef: row.batchRef,
    file:
      row.fileSha256 === null
        ? null
        : {
            name: row.fileName,
            size: row.fileSize,
            sha256: row.fileSha256,
            ...(row.fileSourceSha256 ? { sourceSha256: row.fileSourceSha256 } : {}),
          },
    intakeId: row.intakeId,
    noIntakeReason: row.noIntakeReason,
    supersedesCoaId: row.supersedesCoaId,
    supersession: row.supersession,
    revocation: row.revocation,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    unpublishedAt: row.unpublishedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(checked ?? {}),
  };
}

// ---------------------------------------------------------------- request input

interface Upload {
  name: string;
  bytes: Uint8Array;
  sha256: string;
  /** Stamped mode: the original's hash, the upload as it came (spec 6.8). */
  sourceSha256?: string;
}

interface CoaInput {
  draft?: Obj;
  intakeId?: string | null;
  supersession?: Supersession;
  coaId?: string;
  upload?: Upload;
  /** Stamped mode: add the COA's QR code and link to the uploaded PDF (spec 6.8). */
  stamp?: StampMode;
}

/** Plain words for a PDF that cannot be stamped, and what the lab can do instead. */
const REFUSED: Record<RefusalCode, string> = {
  locked:
    "the PDF is locked (encrypted), so the service cannot add a QR code to it without undoing the lock. Upload it as it is and deliver the QR code alongside, or reserve the link and have your report tool print the QR code",
  signed:
    "the PDF is digitally signed, and adding a QR code would break the signature. Upload it as it is and deliver the QR code alongside, or reserve the link and have your report tool print the QR code before signing",
  unreadable: "the file could not be read as a PDF, so no QR code can be added to it",
};

/** The upload, stamped with the COA's link; its hash is the stamped file's, the original kept. */
async function stamped(u: Upload, mode: StampMode, verifyBaseUrl: string, coaId: string) {
  try {
    const bytes = await stampPdf(u.bytes, {
      link: buildLink(verifyBaseUrl, coaId),
      qrContent: qrContent(verifyBaseUrl, coaId),
      mode,
    });
    return { name: u.name, bytes, sha256: sha256Hex(bytes), sourceSha256: u.sha256 };
  } catch (e) {
    if (e instanceof PdfRefused) {
      throw new Problem(422, "PDF cannot be stamped", REFUSED[e.code], { code: `pdf.${e.code}` });
    }
    throw e;
  }
}

const JsonInput = z.strictObject({
  draft: z.record(z.string(), z.unknown()).optional(),
  intakeId: z.string().min(1).nullable().optional(),
  supersession: SupersessionSchema.optional(),
});

const formFields = (fileRequired: boolean) => ({
  type: "object",
  properties: {
    file: { type: "string", contentMediaType: "application/pdf", description: "The COA PDF" },
    sha256: {
      type: "string",
      pattern: "^[0-9a-f]{64}$",
      description: "The file's SHA-256, computed before upload; the server refuses a mismatch",
    },
    draft: { type: "string", description: "The draft: a JSON object, as text" },
    intakeId: { type: "string", description: "The intake this COA reports on; empty to unlink" },
    stamp: {
      type: "string",
      enum: ["page", "corner"],
      description:
        "Stamped mode (6.8): add the COA's QR code and link to the PDF, as a verification page at the end or in the bottom-right corner of the first page. The stamped file is recorded; the original's hash becomes file.sourceSha256. A locked or signed PDF is refused.",
    },
    ...(fileRequired ? { coaId: { type: "string", description: "A reserved coaId to use" } } : {}),
    ...(fileRequired ? {} : { supersession: { type: "string", description: "JSON text" } }),
  },
  ...(fileRequired ? { required: ["file", "sha256", "draft"] } : {}),
});

const CREATE_DOC = {
  required: true,
  content: { "multipart/form-data": { schema: formFields(true) } },
};

const EDIT_DOC = {
  required: true,
  content: {
    "application/json": {
      schema: z.toJSONSchema(JsonInput, { unrepresentable: "any", io: "input" }),
    },
    "multipart/form-data": { schema: formFields(false) },
  },
};

const FORM_FIELDS = new Set([
  "file",
  "sha256",
  "draft",
  "intakeId",
  "supersession",
  "coaId",
  "stamp",
]);

const badRequest = (detail: string, extra: Record<string, unknown> = {}) =>
  new Problem(400, "Bad request", detail, extra);

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

async function readUpload(file: unknown, claimed: unknown): Promise<Upload> {
  if (!(file instanceof File)) throw badRequest("file must be an uploaded file");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw badRequest("the file is empty");
  if (!PDF_MAGIC.every((b, i) => bytes[i] === b)) {
    throw new Problem(415, "Unsupported media type", "the file is not a PDF");
  }
  if (typeof claimed !== "string" || !HASH_RE.test(claimed)) {
    throw badRequest(
      "sha256 is required: the file's SHA-256, computed before upload, in lowercase hex",
    );
  }
  const actual = sha256Hex(bytes);
  if (actual !== claimed) {
    throw new Problem(
      422,
      "File changed in transit",
      `the server computed SHA-256 ${actual}, not the ${claimed} computed before upload`,
    );
  }
  const name = file.name.split(/[/\\]/).at(-1)?.trim() || "coa.pdf";
  return { name, bytes, sha256: actual };
}

async function readInput(c: Context<Env>): Promise<CoaInput> {
  const type = c.req.header("content-type") ?? "";
  let fields: Obj;
  let upload: Upload | undefined;
  let coaId: string | undefined;
  let stamp: StampMode | undefined;
  if (type.startsWith("multipart/form-data")) {
    const form = await c.req.parseBody();
    const unknown = Object.keys(form).filter((k) => !FORM_FIELDS.has(k));
    if (unknown.length > 0) throw badRequest(`unknown form fields: ${unknown.join(", ")}`);
    fields = {};
    for (const k of ["draft", "supersession"] as const) {
      const v = form[k];
      if (v === undefined) continue;
      if (typeof v !== "string") throw badRequest(`${k} must be JSON text`);
      try {
        fields[k] = JSON.parse(v);
      } catch {
        throw badRequest(`${k} is not JSON`);
      }
    }
    if (form["intakeId"] !== undefined) {
      const v = form["intakeId"];
      if (typeof v !== "string") throw badRequest("intakeId must be text");
      fields["intakeId"] = v === "" ? null : v;
    }
    if (form["coaId"] !== undefined) {
      if (typeof form["coaId"] !== "string") throw badRequest("coaId must be text");
      coaId = form["coaId"];
    }
    if (form["file"] !== undefined) upload = await readUpload(form["file"], form["sha256"]);
    else if (form["sha256"] !== undefined) throw badRequest("sha256 without a file");
    if (form["stamp"] !== undefined) {
      const v = form["stamp"];
      if (typeof v !== "string" || !(STAMP_MODES as readonly string[]).includes(v)) {
        throw badRequest(`stamp is one of ${STAMP_MODES.join(", ")}`);
      }
      if (form["file"] === undefined) throw badRequest("stamp without a file");
      stamp = v as StampMode;
    }
  } else {
    const text = await c.req.text();
    try {
      fields = text.trim() === "" ? {} : JSON.parse(text);
    } catch {
      throw badRequest("the body is not JSON");
    }
  }
  const parsed = JsonInput.safeParse(fields);
  if (!parsed.success) {
    throw badRequest("the body does not match the schema", {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const input: CoaInput = {};
  if (parsed.data.draft !== undefined) {
    const issues = draftShapeIssues(parsed.data.draft);
    if (issues.length > 0) throw badRequest("the draft cannot be used", { issues });
    input.draft = parsed.data.draft;
  }
  if (parsed.data.intakeId !== undefined) input.intakeId = parsed.data.intakeId;
  if (parsed.data.supersession !== undefined) input.supersession = parsed.data.supersession;
  if (coaId !== undefined) input.coaId = coaId;
  if (upload !== undefined) input.upload = upload;
  if (stamp !== undefined) input.stamp = stamp;
  return input;
}

const fileColumns = (orgId: string, coaId: string, u: Upload) => ({
  fileSha256: u.sha256,
  fileSourceSha256: u.sourceSha256 ?? null,
  fileKey: coaFileKey(orgId, coaId, `${u.sha256}.pdf`),
  fileName: u.name,
  fileSize: u.bytes.length,
});

/** A Content-Disposition filename: printable ASCII without quotes or backslashes. */
const safeFilename = (name: string) => name.replace(/[^\x20-\x7e]|["\\]/g, "_");

// ---------------------------------------------------------------- routes

export function coaRoutes(ctx: Ctx): void {
  const { app, registry, db, now, storage } = ctx;

  /** Where the organization's COA links point, for the link a stamped PDF carries. */
  const verifyBaseOf = async (orgId: string) =>
    (await db.withOrg(orgId, (tx) => orgContext(tx, orgId))).verifyBaseUrl;

  const store = async (orgId: string, coaId: string, u: Upload) => {
    // Before the transaction: a stored file whose transaction then fails is unreferenced and
    // harmless, since its key is its hash.
    await storage.put(fileColumns(orgId, coaId, u).fileKey, u.bytes, "application/pdf");
  };

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/reserve",
      summary: "Reserve a coaId, so its link and QR code can be printed on the COA",
      access: "coa:write",
      mutating: true,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const at = now();
      const coaId = generateId26();
      const org = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await tx.insert(coas).values({
            orgId: p.orgId,
            coaId,
            state: "reserved",
            createdBy: actorOf(p),
            createdAt: at,
            updatedAt: at,
          });
          await audit({ action: "coa.reserve", subject: `coa:${coaId}` });
          return orgContext(tx, p.orgId);
        },
        actorOf(p),
      );
      const base = `/api/v1/coas/${coaId}`;
      return c.json(
        {
          coaId,
          state: "reserved",
          link: buildLink(org.verifyBaseUrl, coaId),
          qr: {
            content: qrContent(org.verifyBaseUrl, coaId),
            svg: `${base}/qr.svg`,
            png: `${base}/qr.png`,
          },
        },
        201,
      );
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas",
      summary:
        "Create a draft from a PDF and its data (multipart: file, sha256, draft, optional intakeId and a reserved coaId)",
      requestDoc: CREATE_DOC,
      access: "coa:write",
      mutating: true,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      if (!(c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
        throw new Problem(
          415,
          "Unsupported media type",
          "send multipart/form-data with the file and the draft",
        );
      }
      const input = await readInput(c);
      if (input.upload === undefined) throw badRequest("file is required");
      if (input.draft === undefined) throw badRequest("draft is required");
      if (input.supersession !== undefined) {
        throw badRequest(
          "a new COA supersedes nothing; start a superseding draft from the COA it replaces",
        );
      }
      let coaId: string;
      if (input.coaId !== undefined) {
        const reserved = normalizeId26(input.coaId);
        if (reserved === undefined) throw badRequest("coaId is not an Id26");
        coaId = reserved;
      } else {
        coaId = generateId26();
      }
      const upload = input.stamp
        ? await stamped(input.upload, input.stamp, await verifyBaseOf(p.orgId), coaId)
        : input.upload;
      const draft = input.draft;
      await store(p.orgId, coaId, upload);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const intakeId =
            input.intakeId === undefined || input.intakeId === null
              ? null
              : await linkIntake(tx, input.intakeId);
          const values = {
            state: "draft",
            draft,
            intakeId,
            ...fileColumns(p.orgId, coaId, upload),
            updatedAt: at,
          };
          let row: CoaRow;
          if (input.coaId !== undefined) {
            const reserved = await findCoa(tx, coaId, true);
            if (reserved.state !== "reserved") {
              throw new Problem(409, "Conflict", `COA ${coaId} is ${reserved.state}, not reserved`);
            }
            [row] = (await tx
              .update(coas)
              .set(values)
              .where(eq(coas.coaId, coaId))
              .returning()) as [CoaRow];
          } else {
            [row] = (await tx
              .insert(coas)
              .values({ ...values, orgId: p.orgId, coaId, createdBy: actorOf(p), createdAt: at })
              .returning()) as [CoaRow];
          }
          await audit({
            action: "coa.create",
            subject: `coa:${coaId}`,
            data: { fileSha256: upload.sha256, ...(intakeId === null ? {} : { intakeId }) },
          });
          return view(tx, await orgContext(tx, p.orgId), row);
        },
        actorOf(p),
      );
      return c.json(result, 201);
    },
  );

  registry.add(
    app,
    {
      method: "patch",
      path: "/api/v1/coas/:coaId",
      summary:
        "Edit a draft: replace its draft, link or unlink its intake, set its supersession reason, or replace its file (JSON, or multipart with a file); a submitted COA returns to draft",
      requestDoc: EDIT_DOC,
      access: "coa:write",
      mutating: true,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const input = await readInput(c);
      if (input.coaId !== undefined) throw badRequest("coaId cannot be changed");
      if (input.upload && input.stamp) {
        input.upload = await stamped(input.upload, input.stamp, await verifyBaseOf(p.orgId), coaId);
      }
      if (input.upload) await store(p.orgId, coaId, input.upload);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const row = await findCoa(tx, coaId, true);
          if (row.state !== "draft" && row.state !== "submitted") {
            throw new Problem(
              409,
              "Conflict",
              `only a draft can be edited; this COA is ${row.state}`,
            );
          }
          if (input.supersession !== undefined && row.supersedesCoaId === null) {
            throw badRequest("this COA supersedes nothing");
          }
          const changes: Partial<CoaRow> = {};
          if (input.draft !== undefined) changes.draft = input.draft;
          if (input.intakeId !== undefined) {
            changes.intakeId =
              input.intakeId === null ? null : await linkIntake(tx, input.intakeId);
          }
          if (input.supersession !== undefined) changes.supersession = input.supersession;
          if (input.upload !== undefined)
            Object.assign(changes, fileColumns(p.orgId, coaId, input.upload));
          const changed = Object.keys(changes);
          if (changed.length === 0) throw badRequest("nothing to change");
          const [updated] = (await tx
            .update(coas)
            .set({
              ...changes,
              state: "draft",
              submittedBy: null,
              submittedAt: null,
              updatedAt: at,
            })
            .where(eq(coas.coaId, coaId))
            .returning()) as [CoaRow];
          await audit({
            action: "coa.edit",
            subject: `coa:${coaId}`,
            data: {
              changed: changed
                .map((k) => (k.startsWith("file") ? "file" : k))
                .filter((k, i, a) => a.indexOf(k) === i),
              ...(input.upload ? { fileSha256: input.upload.sha256 } : {}),
              ...(row.state === "submitted" ? { returnedToDraft: true } : {}),
            },
          });
          return view(tx, await orgContext(tx, p.orgId), updated);
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/:coaId/submit",
      summary: "Send a draft for approval; refused while it has findings that are errors",
      access: "coa:write",
      mutating: true,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const row = await findCoa(tx, coaId, true);
          if (row.state !== "draft") {
            throw new Problem(
              409,
              "Conflict",
              `only a draft can be submitted; this COA is ${row.state}`,
            );
          }
          const org = await orgContext(tx, p.orgId);
          const checked = draftFindings(
            (row.draft ?? {}) as Obj,
            await factsFor(tx, org, row),
            org.profile,
          );
          if (!checked.ready) {
            throw new Problem(
              422,
              "Not ready",
              "resolve the findings that are errors first",
              checked,
            );
          }
          const [updated] = (await tx
            .update(coas)
            .set({ state: "submitted", submittedBy: actorOf(p), submittedAt: at, updatedAt: at })
            .where(eq(coas.coaId, coaId))
            .returning()) as [CoaRow];
          await audit({ action: "coa.submit", subject: `coa:${coaId}` });
          return view(tx, org, updated);
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/:coaId/approve",
      summary: "Approve: freeze the record, compute its hash, and queue it for the chain",
      access: "coa:publish",
      stepUp: true,
      autoPublish: true,
      mutating: true,
      tags: ["coas"],
      body: z.strictObject({ noIntakeReason: z.enum(NO_INTAKE_REASONS).optional() }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const row = await findCoa(tx, coaId, true);
          if (row.state !== "submitted") {
            throw new Problem(
              409,
              "Conflict",
              `only a submitted COA can be approved; this one is ${row.state}`,
            );
          }
          // A COA must name an intake, or the approver says why not (spec 9.1).
          if (row.intakeId === null && body.noIntakeReason === undefined) {
            throw new Problem(
              422,
              "No intake",
              `this COA names no intake; give noIntakeReason (${NO_INTAKE_REASONS.join(", ")})`,
            );
          }
          if (row.intakeId !== null && body.noIntakeReason !== undefined) {
            throw badRequest("noIntakeReason is only for a COA that names no intake");
          }
          const old =
            row.supersedesCoaId === null ? undefined : await findCoa(tx, row.supersedesCoaId, true);
          if (old && old.state !== "approved" && old.state !== "recorded") {
            throw new Problem(409, "Conflict", `the COA this supersedes is ${old.state}`);
          }
          const org = await orgContext(tx, p.orgId);
          const facts = await factsFor(tx, org, row);
          const draft = (row.draft ?? {}) as Obj;
          const checked = draftFindings(draft, facts, org.profile);
          if (!checked.ready) {
            throw new Problem(
              422,
              "Not ready",
              "resolve the findings that are errors first",
              checked,
            );
          }
          const record = buildRecord(draft, facts, generateNonce());
          const frozen = validateDocument(CoaRecordSchema, record);
          if (!frozen.ok)
            throw new Error(`a ready draft built an invalid record: ${frozen.issues.join("; ")}`);
          const tracking = frozen.value.sample.tracking;
          const batchRef =
            tracking === undefined
              ? null
              : await resolveBatchRef(tx, ctx.secrets, p.orgId, tracking, at, ctx.batchAuthority);
          if (row.intakeId !== null) {
            const [intake] = await tx
              .select({ batchRef: intakes.batchRef })
              .from(intakes)
              .where(eq(intakes.intakeId, row.intakeId));
            if ((intake?.batchRef ?? null) !== batchRef) {
              throw new Problem(
                422,
                "Batch mismatch",
                "the COA and its intake have different batch references",
              );
            }
          }
          const hash = recordHash(record);
          const [updated] = (await tx
            .update(coas)
            .set({
              state: "approved",
              record,
              recordHash: hash,
              batchRef,
              noIntakeReason: body.noIntakeReason ?? null,
              approvedBy: actorOf(p),
              approvedAt: at,
              updatedAt: at,
            })
            .where(eq(coas.coaId, coaId))
            .returning()) as [CoaRow];
          if (old) {
            await tx
              .update(coas)
              .set({ state: "superseded", updatedAt: at })
              .where(eq(coas.coaId, old.coaId));
          }
          await enqueueChainOp(
            tx,
            p.orgId,
            {
              op: "record",
              recordHash: hash,
              payload: {
                kind: KIND.Coa,
                purpose: purposeCode(frozen.value.report.purpose),
                batchRef: batchRef ?? ZERO_HASH,
                fileHash: frozen.value.file.sha256,
                supersedes: old?.recordHash ?? ZERO_HASH,
              },
            },
            at,
            // The registry the record names: the organization's, or for a correction of a record
            // made before a move to another chain, the one that record is on (8.7).
            frozen.value.issuer.chainId,
          );
          await audit({
            action: "coa.approve",
            subject: `coa:${coaId}`,
            data: {
              recordHash: hash,
              fileSha256: frozen.value.file.sha256,
              ...(batchRef === null ? {} : { batchRef }),
              ...(body.noIntakeReason === undefined ? {} : { noIntakeReason: body.noIntakeReason }),
              ...(old ? { supersedes: old.coaId } : {}),
            },
          });
          return view(tx, org, updated);
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/:coaId/supersede",
      summary: "Start a superseding draft, pre-filled from this COA's record",
      access: "coa:publish",
      stepUp: true,
      mutating: true,
      tags: ["coas"],
      body: SupersessionSchema,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const old = await findCoa(tx, coaId, true);
          if (old.state !== "approved" && old.state !== "recorded") {
            throw new Problem(
              409,
              "Conflict",
              `only an issued COA can be superseded; this one is ${old.state}`,
            );
          }
          const [open] = await tx
            .select({ coaId: coas.coaId })
            .from(coas)
            .where(
              and(
                eq(coas.supersedesCoaId, coaId),
                inArray(coas.state, ["draft", "submitted", ...ISSUED]),
              ),
            );
          if (open) {
            throw new Problem(409, "Conflict", `COA ${open.coaId} already supersedes this one`, {
              coaId: open.coaId,
            });
          }
          const successor = generateId26();
          const [row] = (await tx
            .insert(coas)
            .values({
              orgId: p.orgId,
              coaId: successor,
              state: "draft",
              draft: draftFromRecord(old.record as Obj),
              intakeId: old.intakeId,
              supersedesCoaId: coaId,
              supersession: body,
              createdBy: actorOf(p),
              createdAt: at,
              updatedAt: at,
            })
            .returning()) as [CoaRow];
          await audit({
            action: "coa.supersede",
            subject: `coa:${successor}`,
            data: { supersedes: coaId, reasonCode: body.reasonCode, reason: body.reason },
          });
          return view(tx, await orgContext(tx, p.orgId), row);
        },
        actorOf(p),
      );
      return c.json(result, 201);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/:coaId/revoke",
      summary: "Revoke an issued COA with a reason",
      access: "coa:publish",
      stepUp: true,
      mutating: true,
      tags: ["coas"],
      body: z.strictObject({
        reasonCode: z.literal(REVOCATION_REASON_CODES),
        reason: z.string().min(1),
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const row = await findCoa(tx, coaId, true);
          if (row.state === "superseded") {
            throw new Problem(
              409,
              "Conflict",
              "a superseded COA cannot be revoked; revoke the COA that replaced it",
            );
          }
          if ((row.state !== "approved" && row.state !== "recorded") || row.recordHash === null) {
            throw new Problem(
              409,
              "Conflict",
              `only an issued COA can be revoked; this one is ${row.state}`,
            );
          }
          const org = await orgContext(tx, p.orgId);
          // Where the record is: the organization's registry, or one it used before (8.7).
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
          if (!checked.ok)
            throw badRequest("the revocation notice is invalid", { issues: checked.issues });
          const reasonHash = recordHash(notice);
          const [updated] = (await tx
            .update(coas)
            .set({ state: "revoked", revocation: notice, updatedAt: at })
            .where(eq(coas.coaId, coaId))
            .returning()) as [CoaRow];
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
            action: "coa.revoke",
            subject: `coa:${coaId}`,
            data: { reasonCode: body.reasonCode, reason: body.reason, reasonHash },
          });
          return view(tx, org, updated);
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/coas/:coaId/unpublish",
      summary:
        "Stop serving an issued COA's file and bundle (the public endpoint answers 410); the on-chain record remains",
      access: "coa:publish",
      stepUp: true,
      mutating: true,
      tags: ["coas"],
      body: z.strictObject({ reason: z.string().min(1) }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const at = now();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const row = await findCoa(tx, coaId, true);
          if (row.unpublishedAt !== null) throw new Problem(409, "Conflict", "already unpublished");
          if (![...ISSUED, "revoked"].includes(row.state)) {
            throw new Problem(409, "Conflict", `this COA is ${row.state}, so nothing is published`);
          }
          const [updated] = (await tx
            .update(coas)
            .set({ unpublishedAt: at, updatedAt: at })
            .where(eq(coas.coaId, coaId))
            .returning()) as [CoaRow];
          await audit({
            action: "coa.unpublish",
            subject: `coa:${coaId}`,
            data: { reason: body.reason },
          });
          return view(tx, await orgContext(tx, p.orgId), updated);
        },
        actorOf(p),
      );
      return c.json(result);
    },
  );

  const ListQuery = z.strictObject({
    state: z.enum(STATES).optional(),
    intakeId: z.string().min(1).optional(),
    labSampleId: z.string().min(1).optional(),
    /** Part of the report number, lab sample ID, or product name, in any case. */
    q: z.string().trim().min(1).max(100).optional(),
    limit: LimitSchema,
    cursor: z.string().optional(),
  });
  const content = sql`coalesce(${coas.record}, ${coas.draft})`;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/coas",
      summary: "List COAs, newest first",
      query: ListQuery,
      access: "read",
      mutating: false,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const q = parseQuery(ListQuery, c.req.query());
      const where: SQL[] = [];
      if (q.state) where.push(eq(coas.state, q.state));
      if (q.intakeId) where.push(eq(coas.intakeId, normalizeId26(q.intakeId) ?? q.intakeId));
      if (q.labSampleId) where.push(sql`${content}->'sample'->>'labSampleId' = ${q.labSampleId}`);
      if (q.q) {
        // %, _ and the escape character itself match only themselves.
        const like = `%${q.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        where.push(
          sql`(${content}->'report'->>'number' ilike ${like}
            or ${content}->'sample'->>'labSampleId' ilike ${like}
            or ${content}->'sample'->>'name' ilike ${like})`,
        );
      }
      if (q.cursor) {
        const [at, id] = decodeCursor(q.cursor);
        where.push(sql`(${coas.createdAt}, ${coas.coaId}) < (${at}, ${id})`);
      }
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            coaId: coas.coaId,
            state: coas.state,
            recordHash: coas.recordHash,
            intakeId: coas.intakeId,
            supersedesCoaId: coas.supersedesCoaId,
            reportNumber: sql<string | null>`${content}->'report'->>'number'`,
            labSampleId: sql<string | null>`${content}->'sample'->>'labSampleId'`,
            productName: sql<string | null>`${content}->'sample'->>'name'`,
            createdAt: coas.createdAt,
            updatedAt: coas.updatedAt,
          })
          .from(coas)
          .where(and(...where))
          .orderBy(desc(coas.createdAt), desc(coas.coaId))
          .limit(q.limit + 1),
      );
      return c.json(page(rows, q.limit, (r) => [r.createdAt, r.coaId]));
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/coas/:coaId",
      summary:
        "A COA: its draft and findings, or its frozen record; its chain progress and successors",
      access: "read",
      mutating: false,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const result = await db.withOrg(p.orgId, async (tx) => {
        const row = await findCoa(tx, coaId);
        const ops =
          row.recordHash === null
            ? []
            : await tx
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
        const successors = await tx
          .select({ coaId: coas.coaId, state: coas.state })
          .from(coas)
          .where(eq(coas.supersedesCoaId, coaId))
          .orderBy(asc(coas.createdAt));
        return { ...(await view(tx, await orgContext(tx, p.orgId), row)), chain: ops, successors };
      });
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/coas/:coaId/file",
      summary: "The COA's file, exactly as uploaded",
      access: "read",
      mutating: false,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const row = await db.withOrg(p.orgId, (tx) => findCoa(tx, coaId));
      if (row.fileKey === null) throw new Problem(404, "Not found", "this COA has no file yet");
      const bytes = await storage.get(row.fileKey);
      if (bytes === undefined) throw new Error(`stored file ${row.fileKey} is missing`);
      return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${safeFilename(row.fileName ?? "coa.pdf")}"`,
      });
    },
  );

  for (const format of ["svg", "png"] as const) {
    registry.add(
      app,
      {
        method: "get",
        path: `/api/v1/coas/:coaId/qr.${format}`,
        summary: `QR artwork for the COA's verification link (${format.toUpperCase()})`,
        access: "read",
        mutating: false,
        tags: ["coas"],
      },
      async (c) => {
        const p = ctx.principal(c);
        const coaId = coaIdParam(c);
        const org = await db.withOrg(p.orgId, async (tx) => {
          await findCoa(tx, coaId);
          return orgContext(tx, p.orgId);
        });
        const text = qrContent(org.verifyBaseUrl, coaId);
        return format === "svg"
          ? c.body(await qrSvg(text), 200, { "content-type": "image/svg+xml" })
          : c.body(new Uint8Array(await qrPng(text)), 200, { "content-type": "image/png" });
      },
    );
  }

  // A bale tag's QR (spec 6.4, 6.8): for a leaf this COA lists, the link to the verifier's page for
  // that bale, which fetches the proof from the lab's host and checks it.
  for (const format of ["svg", "png"] as const) {
    registry.add(
      app,
      {
        method: "get",
        path: `/api/v1/coas/:coaId/evidence/:leafHash/qr.${format}`,
        summary: `QR artwork for a bale the COA lists: the link to its verification page (${format.toUpperCase()})`,
        access: "read",
        mutating: false,
        tags: ["coas"],
      },
      async (c) => {
        const p = ctx.principal(c);
        const coaId = coaIdParam(c);
        const leaf = (c.req.param("leafHash") ?? "").toLowerCase();
        const org = await db.withOrg(p.orgId, async (tx) => {
          const row = await findCoa(tx, coaId);
          const listed =
            ((row.record ?? row.draft) as { evidence?: { leaf: string }[] } | null)?.evidence ?? [];
          if (!listed.some((e) => e.leaf === leaf))
            throw new Problem(404, "Not found", "this COA does not list that evidence");
          return orgContext(tx, p.orgId);
        });
        const text = baleQrContent(org.verifyBaseUrl, coaId, leaf);
        return format === "svg"
          ? c.body(await qrSvg(text), 200, { "content-type": "image/svg+xml" })
          : c.body(new Uint8Array(await qrPng(text)), 200, { "content-type": "image/png" });
      },
    );
  }

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/coas/:coaId/bundle",
      summary: "The COA's proof bundle (spec 6.6)",
      access: "read",
      mutating: false,
      tags: ["coas"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const coaId = coaIdParam(c);
      const bundle = await db.withOrg(p.orgId, async (tx) =>
        coaBundle(tx, ctx.secrets, p.orgId, await findCoa(tx, coaId)),
      );
      return c.json(bundle);
    },
  );
}
