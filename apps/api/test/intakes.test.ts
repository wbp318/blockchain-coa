// Intakes (plan P4.5): the record, its batch reference, and its outbox row, in one transaction.
import {
  IntakeRecordSchema,
  isId26,
  RevocationNoticeSchema,
  recordHash,
  validateDocument,
  verifyBatchProof,
  ZERO_HASH,
} from "@vcoa/core";
import {
  auditLog,
  batches,
  chainOps,
  createOrganization,
  intakes,
  organizations,
  vrfKeys,
} from "@vcoa/db";
import { asc, eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { Client, type Env, intakeBody, makeEnv, secondFactor, signedIn } from "./helpers.ts";

const rows = async (env: Env) =>
  env.db.withOrg(env.orgId, async (tx) => ({
    intakes: await tx.select().from(intakes),
    ops: await tx.select().from(chainOps).orderBy(asc(chainOps.id)),
    batches: await tx.select().from(batches),
    audit: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
  }));

describe("creating an intake", () => {
  test("builds the record, fixes the batch reference, queues it, and audits it", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const r = await rx.post("/api/v1/intakes", intakeBody());
    expect(r.status).toBe(201);
    expect(r.json.state).toBe("queued");
    expect(isId26(r.json.intakeId)).toBe(true);

    const db = await rows(env);
    const [row] = db.intakes;
    const record = row?.record as Record<string, unknown>;
    expect(validateDocument(IntakeRecordSchema, record).ok).toBe(true);
    expect(record).toMatchObject({
      type: "intake",
      v: 1,
      intakeId: r.json.intakeId,
      issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 },
      receivedAt: "2026-11-10T14:00:00Z",
    });
    expect(row?.recordHash).toBe(recordHash(record));
    expect(r.json.recordHash).toBe(row?.recordHash);

    // The stored sigma verifies under the organization's VRF key and gives the reference.
    const [key] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys));
    expect(db.batches).toHaveLength(1);
    const batch = db.batches[0];
    expect(batch).toMatchObject({ keyId: "k1", normalizedId: "HEMP9|LOT42", onChain: true });
    const proof = verifyBatchProof(
      key?.publicKey as string,
      { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
      batch?.sigma as string,
    );
    expect(proof).toEqual({ ok: true, batchRef: r.json.batchRef });
    expect(row?.batchRef).toBe(r.json.batchRef);

    expect(db.ops).toHaveLength(1);
    expect(db.ops[0]).toMatchObject({
      op: "record",
      state: "queued",
      recordHash: r.json.recordHash,
      payload: {
        kind: 1,
        purpose: 1,
        batchRef: r.json.batchRef,
        fileHash: ZERO_HASH,
        supersedes: ZERO_HASH,
      },
    });
    expect(db.audit.at(-1)).toMatchObject({
      action: "intake.create",
      subject: `intake:${r.json.intakeId}`,
      data: { recordHash: r.json.recordHash, batchRef: r.json.batchRef, labSampleId: "S-0001" },
    });
  });

  test("one tracking key, however it is typed, gives one reference, stored once", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const a = await rx.post("/api/v1/intakes", intakeBody());
    const b = await rx.post(
      "/api/v1/intakes",
      intakeBody(
        { purpose: "retest" },
        {
          labSampleId: "S-0002",
          tracking: { scheme: "lot", jurisdiction: "US-TX", id: " hemp 9 | lot-42 " },
        },
      ),
    );
    expect(b.status).toBe(201);
    expect(b.json.batchRef).toBe(a.json.batchRef);
    expect(b.json.recordHash).not.toBe(a.json.recordHash);
    expect((await rows(env)).batches).toHaveLength(1);
  });

  test("without a tracking key there is no reference, on-chain or stored", async () => {
    const env = await makeEnv({ vrfKey: false });
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const r = await rx.post("/api/v1/intakes", intakeBody({}, { tracking: undefined }));
    expect(r.status).toBe(201);
    expect(r.json.batchRef).toBeNull();
    const db = await rows(env);
    expect(db.batches).toHaveLength(0);
    expect(db.ops[0]?.payload).toMatchObject({ batchRef: ZERO_HASH });
  });

  test("receivedAt defaults to now", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const r = await rx.post("/api/v1/intakes", intakeBody({ receivedAt: undefined }));
    const [row] = (await rows(env)).intakes as { record: { receivedAt: string } }[];
    expect(row?.record.receivedAt).toBe(`${env.clock.now().toISOString().slice(0, 19)}Z`);
    expect(r.status).toBe(201);
  });

  test("an API key with intake:write can create one, and is recorded as the actor", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const key = await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["intake:write"] });
    const lims = new Client(env);
    lims.bearer = key.json.key;
    const r = await lims.post("/api/v1/intakes", intakeBody());
    expect(r.status).toBe(201);
    const db = await rows(env);
    expect(db.intakes[0]?.createdBy).toBe(`apikey:${key.json.id}`);
    expect(db.audit.at(-1)?.actor).toBe(`apikey:${key.json.id}`);
  });
});

describe("refusals leave nothing behind", () => {
  const nothingWritten = async (env: Env, auditBefore: number) => {
    const db = await rows(env);
    expect(db.intakes).toHaveLength(0);
    expect(db.ops).toHaveLength(0);
    expect(db.batches).toHaveLength(0);
    expect(db.audit).toHaveLength(auditBefore);
  };

  test("schema errors are 400 with the issues", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const before = (await rows(env)).audit.length;
    const r = await rx.post("/api/v1/intakes", intakeBody({ color: "red" }, { matrix: "soup" }));
    expect(r.status).toBe(400);
    expect(r.json.issues.map((i: { path: string }) => i.path).sort()).toEqual([
      "",
      "sample.matrix",
    ]);
    const empty = await rx.post("/api/v1/intakes", intakeBody({}, { labSampleId: "" }));
    expect(empty.status).toBe(400);
    await nothingWritten(env, before);
  });

  test("an auditor cannot create an intake", async () => {
    const env = await makeEnv();
    const auditor = await signedIn(env, "au@lab.example", ["auditor"]);
    expect((await auditor.post("/api/v1/intakes", intakeBody())).status).toBe(403);
  });

  test("a tracking key with no active VRF key is refused, not recorded without its reference", async () => {
    const env = await makeEnv({ vrfKey: false });
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const before = (await rows(env)).audit.length;
    const r = await rx.post("/api/v1/intakes", intakeBody());
    expect(r.status).toBe(409);
    expect(r.json.title).toBe("No active VRF key");
    await nothingWritten(env, before);
  });

  test("a failure after the batch and intake are written rolls all of it back", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const before = (await rows(env)).audit.length;
    // Inject a failure at the last write but one: the outbox insert.
    await env.db.asSystem(async (tx) => {
      await tx.execute(sql`create function fail_outbox() returns trigger language plpgsql
        as $$ begin raise exception 'injected outbox failure'; end $$`);
      await tx.execute(sql`create trigger fail_outbox before insert on chain_ops
        for each row execute function fail_outbox()`);
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await rx.post("/api/v1/intakes", intakeBody());
    logged.mockRestore();
    expect(r.status).toBe(500);
    await nothingWritten(env, before);
  });
});

describe("jurisdiction profile", () => {
  test("us-tx-hemp: a lot tracking key is required; the findings cite the rule", async () => {
    const env = await makeEnv({ profile: "us-tx-hemp" });
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const none = await rx.post("/api/v1/intakes", intakeBody({}, { tracking: undefined }));
    expect(none.status).toBe(422);
    expect(none.json.errors).toEqual([
      expect.objectContaining({
        path: "sample.tracking",
        citation: expect.stringContaining("300.301"),
      }),
    ]);
    const metrc = await rx.post(
      "/api/v1/intakes",
      intakeBody({}, { tracking: { scheme: "metrc", jurisdiction: "US-TX", id: "1A4000000000" } }),
    );
    expect(metrc.status).toBe(422);
    expect((await rx.post("/api/v1/intakes", intakeBody())).status).toBe(201);
  });

  test("generic: an unparseable lot id is still refused, since it cannot give a reference", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const r = await rx.post(
      "/api/v1/intakes",
      intakeBody({}, { tracking: { scheme: "lot", jurisdiction: "US-TX", id: "no-bar" } }),
    );
    expect(r.status).toBe(422);
    expect(r.json.errors[0].path).toBe("sample.tracking.id");
  });
});

describe("reading intakes", () => {
  test("list newest first, page with a cursor, filter", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      env.clock.advance(1);
      const r = await rx.post("/api/v1/intakes", intakeBody({}, { labSampleId: `S-${n}` }));
      ids.push(r.json.intakeId);
    }
    const page1 = await rx.get("/api/v1/intakes?limit=2");
    expect(page1.json.items.map((i: { intakeId: string }) => i.intakeId)).toEqual([ids[2], ids[1]]);
    expect(page1.json.next).toBeDefined();
    const page2 = await rx.get(`/api/v1/intakes?limit=2&cursor=${page1.json.next}`);
    expect(page2.json.items.map((i: { intakeId: string }) => i.intakeId)).toEqual([ids[0]]);
    expect(page2.json.next).toBeUndefined();
    const one = await rx.get("/api/v1/intakes?labSampleId=S-2");
    expect(one.json.items).toHaveLength(1);
    expect(one.json.items[0]).toMatchObject({
      intakeId: ids[1],
      labSampleId: "S-2",
      state: "queued",
    });
    expect((await rx.get("/api/v1/intakes?state=revoked")).json.items).toEqual([]);
    expect((await rx.get("/api/v1/intakes?limit=0")).status).toBe(400);
    expect((await rx.get("/api/v1/intakes?cursor=nonsense")).status).toBe(400);
  });

  test("search by part of the lab sample ID, product, or tracking ID; the rows carry them", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const make = async (labSampleId: string, name: string, lot: string) => {
      env.clock.advance(1);
      const tracking = { scheme: "lot", jurisdiction: "US-TX", id: `HEMP-1|${lot}` };
      const r = await rx.post("/api/v1/intakes", intakeBody({}, { labSampleId, name, tracking }));
      return r.json.intakeId as string;
    };
    const a = await make("S-100", "Hemp Gummies 25mg", "LOT-7");
    const b = await make("S-200", "CBD Tincture", "LOT-8");
    const c = await make("X-50%", "Pre-roll", "LOT-9");
    const found = async (q: string) =>
      (await rx.get(`/api/v1/intakes?q=${encodeURIComponent(q)}`)).json.items.map(
        (i: { intakeId: string }) => i.intakeId,
      );
    expect(await found("s-1")).toEqual([a]);
    expect(await found("TINCTURE")).toEqual([b]);
    expect(await found("lot-9")).toEqual([c]);
    expect(await found("hemp-1")).toEqual([c, b, a]);
    // The pattern characters are literal.
    expect(await found("%")).toEqual([c]);
    expect(await found("_")).toEqual([]);
    expect((await rx.get("/api/v1/intakes?q=S-100")).json.items[0]).toMatchObject({
      labSampleId: "S-100",
      name: "Hemp Gummies 25mg",
      trackingId: "HEMP-1|LOT-7",
    });
    expect((await rx.get(`/api/v1/intakes?q=${"x".repeat(101)}`)).status).toBe(400);
  });

  test("read one by id, in any case; its record and chain progress", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const created = await rx.post("/api/v1/intakes", intakeBody());
    const r = await rx.get(`/api/v1/intakes/${created.json.intakeId.toLowerCase()}`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      intakeId: created.json.intakeId,
      recordHash: created.json.recordHash,
      state: "queued",
      chain: [{ op: "record", state: "queued" }],
      coas: [],
    });
    expect(r.json.record.sample.labSampleId).toBe("S-0001");
    expect((await rx.get("/api/v1/intakes/0ABCDEFGHJKMNPQRSTVWXYZ012")).status).toBe(404);
    expect((await rx.get("/api/v1/intakes/not-an-id")).status).toBe(404);
  });

  test("another organization's intake does not exist for you", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const created = await rx.post("/api/v1/intakes", intakeBody());
    const otherId = await createOrganization(env.db, {
      slug: "other-lab",
      name: "Other Lab",
      chainId: 31337,
      registry: `0x${"22".repeat(20)}`,
      issuerId: 2,
      domain: "verify.other.example",
      verifyBaseUrl: "https://verify.other.example",
    });
    const other = await signedIn(env, "rx@other.example", ["receiver", "approver"], {
      orgId: otherId,
      slug: "other-lab",
    });
    expect((await other.get(`/api/v1/intakes/${created.json.intakeId}`)).status).toBe(404);
    expect((await other.get("/api/v1/intakes")).json.items).toEqual([]);
    const revoke = await other.post(`/api/v1/intakes/${created.json.intakeId}/revoke`, {
      reasonCode: 1,
      reason: "x",
    });
    expect(revoke.status).toBe(404);
  });
});

describe("revoking an intake", () => {
  test("an approver revokes with a reason: notice, outbox row, audit; once only", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const approver = await signedIn(env, "ap@lab.example", ["approver"]);
    const created = await rx.post("/api/v1/intakes", intakeBody());
    const path = `/api/v1/intakes/${created.json.intakeId}/revoke`;
    const r = await approver.post(path, {
      reasonCode: 1,
      reason: "Entered against the wrong client",
    });
    expect(r.status).toBe(200);

    const db = await rows(env);
    const notice = db.intakes[0]?.revocation;
    expect(validateDocument(RevocationNoticeSchema, notice).ok).toBe(true);
    expect(notice).toMatchObject({
      recordHash: created.json.recordHash,
      reasonCode: 1,
      reason: "Entered against the wrong client",
      date: "2026-11-10",
    });
    expect(r.json.reasonHash).toBe(recordHash(notice));
    expect(db.intakes[0]?.state).toBe("revoked");
    expect(db.ops.map((o) => [o.op, o.recordHash])).toEqual([
      ["record", created.json.recordHash],
      ["revoke", created.json.recordHash],
    ]);
    expect(db.ops[1]?.payload).toEqual({ reasonCode: 1, reasonHash: r.json.reasonHash });
    expect(db.audit.at(-1)).toMatchObject({
      action: "intake.revoke",
      actor: expect.stringMatching(/^user:/),
    });

    expect((await approver.post(path, { reasonCode: 1, reason: "again" })).status).toBe(409);
    const detail = await rx.get(`/api/v1/intakes/${created.json.intakeId}`);
    expect(detail.json.chain.map((o: { op: string }) => o.op)).toEqual(["record", "revoke"]);
  });

  test("needs the approver role and a fresh second factor; a reason code from the list", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const approver = await signedIn(env, "ap@lab.example", ["approver"]);
    const created = await rx.post("/api/v1/intakes", intakeBody());
    const path = `/api/v1/intakes/${created.json.intakeId}/revoke`;
    const body = { reasonCode: 2, reason: "Sample spoiled" };
    expect((await rx.post(path, body)).status).toBe(403);
    expect((await approver.post(path, { reasonCode: 7, reason: "x" })).status).toBe(400);
    expect((await approver.post(path, { reasonCode: 2, reason: "" })).status).toBe(400);
    env.clock.advance(301);
    expect((await approver.post(path, body)).json.stepUp).toBe(true);
    await secondFactor(env, approver);
    expect((await approver.post(path, body)).status).toBe(200);
  });

  test("an API key cannot revoke, even with coa:publish and automatic publishing on", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin", "receiver"]);
    await env.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { autoPublish: true } })
        .where(eq(organizations.id, env.orgId)),
    );
    const key = await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["coa:publish"] });
    const created = await admin.post("/api/v1/intakes", intakeBody());
    const lims = new Client(env);
    lims.bearer = key.json.key;
    const r = await lims.post(`/api/v1/intakes/${created.json.intakeId}/revoke`, {
      reasonCode: 1,
      reason: "x",
    });
    expect(r.status).toBe(403);
  });
});
