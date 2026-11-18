// COAs (plan P4.6): reserve, upload with hash check, edit, profile validation, submit, approve
// (freeze, hash, outbox), supersede, revoke, QR artwork, bundle.
import {
  CoaBundleSchema,
  CoaRecordSchema,
  recordHash,
  validateDocument,
  verifyBatchProof,
  ZERO_HASH,
} from "@vcoa/core";
import { auditLog, chainOps, coas, createOrganization, organizations } from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { describe, expect, test } from "vitest";
import { qrContent } from "../src/qr.ts";
import {
  Client,
  coaDraft,
  coaFlow,
  coaForm,
  type Env,
  intakeBody,
  makeEnv,
  pdf,
  publishIssuerMetadata,
  secondFactor,
  sha256,
  signedIn,
} from "./helpers.ts";

const auditActions = async (env: Env) =>
  (
    await env.db.withOrg(env.orgId, (tx) =>
      tx.select({ action: auditLog.action }).from(auditLog).orderBy(asc(auditLog.seq)),
    )
  ).map((a) => a.action);

const ops = (env: Env) =>
  env.db.withOrg(env.orgId, (tx) => tx.select().from(chainOps).orderBy(asc(chainOps.id)));

const coaRow = async (env: Env, coaId: string) =>
  (await env.db.withOrg(env.orgId, (tx) => tx.select().from(coas).where(eq(coas.coaId, coaId))))[0];

describe("publishing a COA (scenario S2)", () => {
  // T5: once approved, a COA cannot be edited.
  test("reserve, upload, submit, approve: the record is frozen, hashed, and queued", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;

    const reserved = await pub.post("/api/v1/coas/reserve");
    expect(reserved.status).toBe(201);
    const coaId: string = reserved.json.coaId;
    expect(reserved.json.link).toBe(`https://verify.demolab.example/v/${coaId}`);
    expect(reserved.json.qr.content).toBe(`HTTPS://VERIFY.DEMOLAB.EXAMPLE/V/${coaId}`);

    const file = pdf();
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({ draft: coaDraft(), file, intakeId: intake.intakeId, coaId: coaId.toLowerCase() }),
    );
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      coaId,
      state: "draft",
      ready: true,
      intakeId: intake.intakeId,
    });
    expect(created.json.findings.schema).toEqual([]);
    expect(created.json.file).toEqual({
      name: "TX-2026-00123.pdf",
      size: file.length,
      sha256: sha256(file),
    });

    expect((await pub.post(`/api/v1/coas/${coaId}/submit`)).json.state).toBe("submitted");
    const approved = await ap.post(`/api/v1/coas/${coaId}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.json.state).toBe("approved");

    const row = await coaRow(env, coaId);
    const record = row?.record as Record<string, never>;
    expect(validateDocument(CoaRecordSchema, record).ok).toBe(true);
    expect(row?.recordHash).toBe(recordHash(record));
    expect(record).toMatchObject({
      type: "coa",
      coaId,
      issuer: { chainId: 31337, issuerId: 1 },
      report: { revision: 0, number: "R-2026-001" },
      sample: { intake: { recordHash: intake.recordHash } },
      file: {
        name: "TX-2026-00123.pdf",
        mediaType: "application/pdf",
        size: file.length,
        sha256: sha256(file),
      },
    });
    // Same tracking key as the intake, so the same batch reference.
    expect(row?.batchRef).toBe(intake.batchRef);

    const queued = await ops(env);
    expect(queued.map((o) => o.op)).toEqual(["record", "record"]);
    expect(queued[1]).toMatchObject({
      recordHash: row?.recordHash,
      payload: {
        kind: 2,
        purpose: 1,
        batchRef: intake.batchRef,
        fileHash: sha256(file),
        supersedes: ZERO_HASH,
      },
    });
    expect(await auditActions(env)).toEqual(
      expect.arrayContaining(["coa.reserve", "coa.create", "coa.submit", "coa.approve"]),
    );

    // An approved record is frozen.
    expect((await pub.patch(`/api/v1/coas/${coaId}`, { draft: coaDraft() })).status).toBe(409);
  });

  test("the bundle: record, hash, batch proofs, issuer metadata, and no anchor while pending", async () => {
    const env = await makeEnv();
    const { pub, coaId } = await coaFlow(env, "approved");
    expect((await pub.get(`/api/v1/coas/${coaId}/bundle`)).status).toBe(409); // no metadata yet
    const metadata = await publishIssuerMetadata(env);
    const r = await pub.get(`/api/v1/coas/${coaId}/bundle`);
    expect(r.status).toBe(200);
    expect(validateDocument(CoaBundleSchema, r.json).ok).toBe(true);
    expect(r.json.anchor).toBeUndefined();
    expect(r.json.recordHash).toBe(recordHash(r.json.record));
    expect(r.json.issuerMetadata).toEqual(metadata);
    const [proof] = r.json.batch.proofs;
    const derived = verifyBatchProof(
      metadata.vrfKeys[0]?.publicKey as string,
      r.json.record.sample.tracking,
      proof.sigma,
    );
    expect(derived).toEqual({ ok: true, batchRef: (await coaRow(env, coaId))?.batchRef });
  });

  test("the file comes back byte for byte; QR artwork in SVG and PNG, in alphanumeric mode", async () => {
    const env = await makeEnv();
    const { pub, coaId, file } = await coaFlow(env, "draft");
    const got = await pub.raw(`/api/v1/coas/${coaId}/file`);
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(file);
    const svg = await pub.raw(`/api/v1/coas/${coaId}/qr.svg`);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    expect(await svg.text()).toMatch(/^<svg/);
    const png = new Uint8Array(await (await pub.raw(`/api/v1/coas/${coaId}/qr.png`)).arrayBuffer());
    expect(Array.from(png.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const content = qrContent("https://verify.demolab.example", coaId);
    expect(
      QRCode.create(content, { errorCorrectionLevel: "M" }).segments.map((s) => s.mode.id),
    ).toEqual(["Alphanumeric"]);
    // A base URL outside alphanumeric mode is carried as is.
    expect(qrContent("https://verify.demolab.example/a_b", coaId)).toBe(
      `https://verify.demolab.example/a_b/v/${coaId}`,
    );
  });
});

describe("uploads", () => {
  test("the hash computed before upload must match; the file must be a PDF; nothing is kept otherwise", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const file = pdf();
    const changed = await pub.post(
      "/api/v1/coas",
      coaForm({ draft: coaDraft(), file, sha256: sha256(pdf("2")) }),
    );
    expect(changed.status).toBe(422);
    expect(changed.json.title).toBe("File changed in transit");
    const notPdf = new TextEncoder().encode("hello");
    expect(
      (await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: notPdf }))).status,
    ).toBe(415);
    const noHash = coaForm({ draft: coaDraft(), file });
    noHash.delete("sha256");
    expect((await pub.post("/api/v1/coas", noHash)).status).toBe(400);
    expect((await pub.post("/api/v1/coas", coaForm({ draft: coaDraft() }))).status).toBe(400);
    expect((await pub.post("/api/v1/coas", { draft: coaDraft() })).status).toBe(415);
    const extra = coaForm({ draft: coaDraft(), file });
    extra.set("colour", "red");
    expect((await pub.post("/api/v1/coas", extra)).status).toBe(400);
    expect(await env.db.withOrg(env.orgId, (tx) => tx.select().from(coas))).toEqual([]);
  });

  test("members the service sets are refused in a draft", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const draft = coaDraft({ coaId: "x", file: {} }) as Record<string, unknown>;
    (draft["report"] as Record<string, unknown>)["revision"] = 3;
    const r = await pub.post("/api/v1/coas", coaForm({ draft, file: pdf() }));
    expect(r.status).toBe(400);
    expect(r.json.issues).toEqual([
      "coaId is set by the service",
      "file is set by the service",
      "report.revision is set by the service",
    ]);
  });

  test("a body over the limit is refused", async () => {
    const env = await makeEnv({ config: { maxUploadBytes: 2000 } });
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const big = new Uint8Array(4000);
    big.set(pdf());
    expect((await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: big }))).status).toBe(
      413,
    );
  });

  test("a reserved id is used once, and only if reserved", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const { coaId } = (await pub.post("/api/v1/coas/reserve")).json;
    expect(
      (await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: pdf(), coaId }))).status,
    ).toBe(201);
    expect(
      (await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: pdf("2"), coaId })))
        .status,
    ).toBe(409);
    const unknown = "0ABCDEFGHJKMNPQRSTVWXYZ012";
    expect(
      (
        await pub.post(
          "/api/v1/coas",
          coaForm({ draft: coaDraft(), file: pdf("3"), coaId: unknown }),
        )
      ).status,
    ).toBe(404);
  });
});

describe("findings, editing, and submission", () => {
  test("an incomplete draft is kept, with findings, and cannot be submitted until complete", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({ draft: { sample: { labSampleId: "S-1" } }, file: pdf() }),
    );
    expect(created.status).toBe(201);
    expect(created.json.ready).toBe(false);
    expect(created.json.findings.schema.length).toBeGreaterThan(0);
    expect(created.json.findings.links).toEqual([
      expect.objectContaining({ path: "sample.intake", severity: "warning" }),
      expect.objectContaining({ path: "sample.tracking", severity: "warning" }),
    ]);
    const coaId = created.json.coaId;
    const refused = await pub.post(`/api/v1/coas/${coaId}/submit`);
    expect(refused.status).toBe(422);
    expect(refused.json.findings.schema.length).toBeGreaterThan(0);

    const edited = await pub.patch(`/api/v1/coas/${coaId}`, { draft: coaDraft() });
    expect(edited.json).toMatchObject({ state: "draft", ready: true });
    expect((await pub.post(`/api/v1/coas/${coaId}/submit`)).status).toBe(200);
    // Editing a submitted COA returns it to draft.
    const back = await pub.patch(`/api/v1/coas/${coaId}`, {
      draft: coaDraft({ ext: { note: "x" } }),
    });
    expect(back.json.state).toBe("draft");
    const log = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
    );
    expect(log.at(-1)).toMatchObject({
      action: "coa.edit",
      data: { changed: ["draft"], returnedToDraft: true },
    });
    expect((await pub.patch(`/api/v1/coas/${coaId}`, {})).status).toBe(400);
  });

  test("replacing the file with a multipart PATCH", async () => {
    const env = await makeEnv();
    const { pub, coaId } = await coaFlow(env, "draft");
    const next = pdf("corrected");
    const r = await pub.patch(`/api/v1/coas/${coaId}`, coaForm({ file: next, name: "fixed.pdf" }));
    expect(r.status).toBe(200);
    expect(r.json.file).toEqual({ name: "fixed.pdf", size: next.length, sha256: sha256(next) });
    const got = new Uint8Array(await (await pub.raw(`/api/v1/coas/${coaId}/file`)).arrayBuffer());
    expect(got).toEqual(next);
  });

  test("the COA's tracking key must be the intake's", async () => {
    const env = await makeEnv();
    const { pub, coaId } = await coaFlow(env, "draft");
    const other = coaDraft();
    other.sample.tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-99" };
    const r = await pub.patch(`/api/v1/coas/${coaId}`, { draft: other });
    expect(r.json.ready).toBe(false);
    expect(r.json.findings.links).toEqual([
      expect.objectContaining({ path: "sample.tracking", severity: "error" }),
    ]);
  });

  test("no tracking ID: a warning that readers will see no batch history (plan P7.3)", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const draft = coaDraft();
    delete (draft.sample as { tracking?: unknown }).tracking;
    const r = await pub.post("/api/v1/coas", coaForm({ draft, file: pdf() }));
    expect(r.json.findings.links).toContainEqual({
      path: "sample.tracking",
      severity: "warning",
      message:
        "no tracking ID: readers will see that this COA's batch history is unavailable, so they cannot tell how many samples and COAs the lab recorded for the batch",
    });
    // A warning only: it can still be submitted.
    expect(r.json.ready).toBe(true);

    // Where the profile requires one, the profile's error says so, and nothing else.
    const tx = await makeEnv({ profile: "us-tx-hemp" });
    const txPub = await signedIn(tx, "pub@lab.example", ["publisher"]);
    const txr = await txPub.post("/api/v1/coas", coaForm({ draft, file: pdf() }));
    expect(
      txr.json.findings.links.filter((l: { path: string }) => l.path === "sample.tracking"),
    ).toEqual([]);
    expect(txr.json.findings.profile.errors).toContainEqual(
      expect.objectContaining({ path: "sample.tracking" }),
    );
  });

  test("us-tx-hemp: the profile's requirements are errors, with citations", async () => {
    const env = await makeEnv({ profile: "us-tx-hemp" });
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const r = await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: pdf() }));
    expect(r.json.ready).toBe(false);
    const paths = r.json.findings.profile.errors.map((e: { path: string }) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining(["report.expiresOn", "sample.sampler", "parties"]),
    );
    expect(r.json.findings.profile.errors[0].citation).toMatch(/300\.301/);
  });

  test("an unknown intake is refused; a revoked one is a warning", async () => {
    const env = await makeEnv();
    const { pub, ap, rx, coaId } = await coaFlow(env, "draft");
    expect(
      (await pub.patch(`/api/v1/coas/${coaId}`, { intakeId: "0ABCDEFGHJKMNPQRSTVWXYZ012" })).status,
    ).toBe(422);
    const other = (await rx.post("/api/v1/intakes", intakeBody({}, { labSampleId: "S-9" }))).json;
    await ap.post(`/api/v1/intakes/${other.intakeId}/revoke`, { reasonCode: 1, reason: "error" });
    const r = await pub.patch(`/api/v1/coas/${coaId}`, { intakeId: other.intakeId });
    expect(r.json.findings.links).toEqual([
      expect.objectContaining({ message: "the intake is revoked" }),
    ]);
    expect(r.json.ready).toBe(true);
  });
});

describe("approval", () => {
  test("needs the approver role and a fresh second factor", async () => {
    const env = await makeEnv();
    const { pub, ap, coaId } = await coaFlow(env, "submitted");
    expect((await pub.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(403);
    env.clock.advance(301);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).json.stepUp).toBe(true);
    await secondFactor(env, ap);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(200);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(409);
  });

  test("without an intake the approver must give a reason, which is kept and audited", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    const { coaId } = (await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: pdf() })))
      .json;
    await pub.post(`/api/v1/coas/${coaId}/submit`);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(422);
    expect(
      (await ap.post(`/api/v1/coas/${coaId}/approve`, { noIntakeReason: "maybe" })).status,
    ).toBe(400);
    const r = await ap.post(`/api/v1/coas/${coaId}/approve`, { noIntakeReason: "legacy" });
    expect(r.json).toMatchObject({ state: "approved", noIntakeReason: "legacy" });
    expect((r.json.record as { sample: Record<string, unknown> }).sample["intake"]).toBeUndefined();
    const log = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
    );
    expect(log.at(-1)).toMatchObject({ action: "coa.approve", data: { noIntakeReason: "legacy" } });
  });

  test("an API key approves only when the organization enables automatic publishing", async () => {
    const env = await makeEnv();
    const { coaId } = await coaFlow(env, "submitted");
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const key = (await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["coa:publish"] }))
      .json;
    const lims = new Client(env);
    lims.bearer = key.key;
    expect((await lims.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(403);
    await env.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { autoPublish: true } })
        .where(eq(organizations.id, env.orgId)),
    );
    const r = await lims.post(`/api/v1/coas/${coaId}/approve`);
    expect(r.status).toBe(200);
    expect(r.json.approvedBy).toBe(`apikey:${key.id}`);
  });

  test("a file already on another issued COA is refused", async () => {
    const env = await makeEnv();
    const { pub, file } = await coaFlow(env, "approved");
    const r = await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file }));
    expect(r.json.ready).toBe(false);
    expect(r.json.findings.links).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "file", severity: "error" })]),
    );
  });
});

describe("supersession and revocation", () => {
  test("a corrected reissue: prefilled draft, revision + 1, supersedes on-chain, old COA superseded", async () => {
    const env = await makeEnv();
    const { pub, ap, coaId, file, intake } = await coaFlow(env, "approved");
    const old = await coaRow(env, coaId);
    const body = { reasonCode: "minor-correction", reason: "Sample name misspelt" };
    expect((await pub.post(`/api/v1/coas/${coaId}/supersede`, body)).status).toBe(403);
    const started = await ap.post(`/api/v1/coas/${coaId}/supersede`, body);
    expect(started.status).toBe(201);
    const next: string = started.json.coaId;
    expect(started.json).toMatchObject({
      state: "draft",
      supersedesCoaId: coaId,
      intakeId: intake.intakeId,
    });
    // Prefilled from the old record, without what the service sets.
    expect(started.json.draft.report).toEqual(coaDraft().report);
    expect(started.json.draft.sample).toEqual(coaDraft().sample);
    expect((await ap.post(`/api/v1/coas/${coaId}/supersede`, body)).json.coaId).toBe(next);

    // The same file may be reissued when superseding the COA that holds it.
    const draft = coaDraft();
    draft.sample.name = "Hemp Gummies 25 mg";
    await pub.patch(`/api/v1/coas/${next}`, coaForm({ draft, file }));
    expect((await pub.post(`/api/v1/coas/${next}/submit`)).status).toBe(200);
    const approved = await ap.post(`/api/v1/coas/${next}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.json.record.report).toMatchObject({
      revision: 1,
      supersedes: { recordHash: old?.recordHash, coaId, ...body },
    });
    expect((await coaRow(env, coaId))?.state).toBe("superseded");
    expect((await ops(env)).at(-1)?.payload).toMatchObject({
      kind: 2,
      supersedes: old?.recordHash,
    });
    const detail = await pub.get(`/api/v1/coas/${coaId}`);
    expect(detail.json.successors).toEqual([{ coaId: next, state: "approved" }]);
    const revoke = await ap.post(`/api/v1/coas/${coaId}/revoke`, { reasonCode: 1, reason: "x" });
    expect(revoke.status).toBe(409);
  });

  test("revoking an issued COA: notice, outbox row, and the bundle carries the notice", async () => {
    const env = await makeEnv();
    const { pub, ap, coaId } = await coaFlow(env, "approved");
    await publishIssuerMetadata(env);
    const r = await ap.post(`/api/v1/coas/${coaId}/revoke`, {
      reasonCode: 2,
      reason: "Sample data invalid",
    });
    expect(r.status).toBe(200);
    expect(r.json.state).toBe("revoked");
    const last = (await ops(env)).at(-1);
    expect(last).toMatchObject({
      op: "revoke",
      payload: { reasonCode: 2, reasonHash: recordHash(r.json.revocation) },
    });
    const bundle = await pub.get(`/api/v1/coas/${coaId}/bundle`);
    expect(bundle.json.revocation).toEqual(r.json.revocation);
    expect(
      (await ap.post(`/api/v1/coas/${coaId}/revoke`, { reasonCode: 2, reason: "again" })).status,
    ).toBe(409);
  });
});

describe("reading COAs", () => {
  test("search by part of the report number, lab sample ID, or product; rows carry the product", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const make = async (number: string, name: string, labSampleId: string, tag: string) => {
      env.clock.advance(1);
      const draft = coaDraft();
      draft.report.number = number;
      draft.sample.name = name;
      draft.sample.labSampleId = labSampleId;
      const r = await pub.post("/api/v1/coas", coaForm({ draft, file: pdf(tag) }));
      return r.json.coaId as string;
    };
    const a = await make("R-2026-100", "Hemp Gummies 25mg", "S-1", "a");
    const b = await make("R-2026-200", "CBD Tincture", "S-2", "b");
    const found = async (q: string) =>
      (await pub.get(`/api/v1/coas?q=${encodeURIComponent(q)}`)).json.items.map(
        (i: { coaId: string }) => i.coaId,
      );
    expect(await found("2026-1")).toEqual([a]);
    expect(await found("TINCTURE")).toEqual([b]);
    expect(await found("s-")).toEqual([b, a]);
    expect(await found("%")).toEqual([]);
    expect((await pub.get("/api/v1/coas?q=S-1")).json.items[0]).toMatchObject({
      reportNumber: "R-2026-100",
      productName: "Hemp Gummies 25mg",
    });
  });

  test("list newest first with filters and a cursor; another organization sees nothing", async () => {
    const env = await makeEnv();
    const { pub, intake } = await coaFlow(env, "approved");
    // Later, so the order does not fall back to the random coaId.
    env.clock.advance(1);
    await pub.post("/api/v1/coas/reserve");
    const all = await pub.get("/api/v1/coas?limit=1");
    expect(all.json.items).toHaveLength(1);
    expect(all.json.items[0].state).toBe("reserved");
    const rest = await pub.get(`/api/v1/coas?limit=1&cursor=${all.json.next}`);
    expect(rest.json.items[0]).toMatchObject({
      state: "approved",
      reportNumber: "R-2026-001",
      labSampleId: "S-0001",
    });
    expect(rest.json.next).toBeUndefined();
    expect((await pub.get(`/api/v1/coas?intakeId=${intake.intakeId}`)).json.items).toHaveLength(1);
    expect((await pub.get("/api/v1/coas?state=revoked")).json.items).toEqual([]);
    expect((await pub.get("/api/v1/coas?state=lost")).status).toBe(400);

    const otherId = await createOrganization(env.db, {
      slug: "other-lab",
      name: "Other Lab",
      chainId: 31337,
      registry: `0x${"22".repeat(20)}`,
      issuerId: 2,
      domain: "verify.other.example",
      verifyBaseUrl: "https://verify.other.example",
    });
    const other = await signedIn(env, "pub@other.example", ["publisher"], {
      orgId: otherId,
      slug: "other-lab",
    });
    const { coaId } = rest.json.items[0];
    expect((await other.get(`/api/v1/coas/${coaId}`)).status).toBe(404);
    expect((await other.raw(`/api/v1/coas/${coaId}/file`)).status).toBe(404);
    expect((await other.get("/api/v1/coas")).json.items).toEqual([]);
  });
});
