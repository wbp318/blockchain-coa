// A brand's acknowledgments (spec 14.2): the organization acting as a brand says, on the chain,
// that a COA is for its lot and product; a new one replaces and revokes the old, a withdrawal revokes,
// and the acknowledgment is served only once it is on-chain and only while it is in force.
import { type BrandAck, brandAckHash, type IssuerRef, KIND } from "@vcoa/core";
import { auditLog, chainOps, chainRecords, statementDocs } from "@vcoa/db";
import { asc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { type Env, makeEnv, publishIssuerMetadata, secondFactor, signedIn } from "./helpers.ts";

const HOST = "https://verify.demolab.example";
const LAB: IssuerRef = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 2 };
const COA = "ab".repeat(32);
const ack = (over: Record<string, unknown> = {}) => ({
  coa: { issuer: LAB, recordHash: COA },
  lot: "LOT-42",
  product: "Hemp Gummies 25mg",
  ...over,
});
const visit = (env: Env, path: string) => env.app.request(`${HOST}${path}`);

async function admin(env: Env) {
  const a = await signedIn(env, "admin@brand.example", ["admin"]);
  await secondFactor(env, a);
  return a;
}

const state = (env: Env) =>
  env.db.withOrg(env.orgId, async (tx) => ({
    docs: await tx.select().from(statementDocs).orderBy(asc(statementDocs.createdAt)),
    ops: await tx.select().from(chainOps).orderBy(asc(chainOps.id)),
    audit: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
  }));

const confirm = (env: Env, recordHash: string) =>
  env.db.withOrg(env.orgId, (tx) =>
    tx.insert(chainRecords).values({
      orgId: env.orgId,
      recordHash,
      kind: KIND.Statement,
      txHash: `0x${"ab".repeat(32)}`,
      blockNumber: 7,
      blockHash: `0x${"cd".repeat(32)}`,
      recordedAt: new Date("2026-11-10T16:00:00Z"),
      updatedAt: new Date(),
    }),
  );

describe("acknowledging a COA as a brand", () => {
  test("builds the acknowledgment, queues a Statement under the brand's issuer, and audits it", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const r = await a.req("PUT", "/api/v1/brand-acks", ack());
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ seq: 1, changed: true });
    const s = await state(env);
    const doc = s.docs[0]?.document as BrandAck;
    expect(doc).toMatchObject({
      type: "brand-ack",
      seq: 1,
      lot: "LOT-42",
      product: "Hemp Gummies 25mg",
    });
    expect(doc.coa).toEqual({ issuer: LAB, recordHash: COA });
    expect(brandAckHash(doc)).toBe(r.json.recordHash);
    expect(s.docs[0]).toMatchObject({ type: "brand-ack", subject: COA, state: "active" });
    expect(s.ops.at(-1)).toMatchObject({ op: "record", recordHash: r.json.recordHash });
    expect(s.ops.at(-1)?.payload).toMatchObject({ kind: KIND.Statement });
    expect(s.audit.at(-1)).toMatchObject({ action: "brand-ack.set", subject: `coa:${COA}` });
  });

  test("the same words again change nothing; other words replace and revoke; saying it again after withdrawing is new", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const first = await a.req("PUT", "/api/v1/brand-acks", ack());
    const same = await a.req("PUT", "/api/v1/brand-acks", ack({ lot: " LOT-42 " }));
    expect(same.json).toMatchObject({ changed: false, recordHash: first.json.recordHash });
    expect(
      (await state(env)).ops.filter((o) => o.recordHash === first.json.recordHash),
    ).toHaveLength(1);

    const second = await a.req("PUT", "/api/v1/brand-acks", ack({ lot: "LOT-43" }));
    expect(second.json).toMatchObject({ seq: 2, changed: true });
    let s = await state(env);
    expect(s.docs.map((d) => d.state)).toEqual(["revoked", "active"]);

    const gone = await a.req("DELETE", `/api/v1/brand-acks/${COA}`);
    expect(gone.json).toMatchObject({ withdrawn: true, recordHash: second.json.recordHash });
    // The words of the first, said again: a new document by its serial, not a refused one.
    const third = await a.req("PUT", "/api/v1/brand-acks", ack());
    expect(third.status).toBe(200);
    expect(third.json).toMatchObject({ seq: 3, changed: true });
    expect(third.json.recordHash).not.toBe(first.json.recordHash);
    s = await state(env);
    expect(s.docs.filter((d) => d.state === "active")).toHaveLength(1);
    const listed = await a.get("/api/v1/brand-acks");
    expect(listed.json.items).toHaveLength(3);
  });

  test("refused: no lot, no product, a COA that is not a hash, withdrawing what is not in force, a non-administrator", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const put = (body: unknown) => a.req("PUT", "/api/v1/brand-acks", body);
    expect((await put(ack({ lot: "" }))).status).toBe(400);
    expect((await put(ack({ lot: "   " }))).status).toBe(400);
    expect((await put(ack({ product: "" }))).status).toBe(400);
    expect((await put(ack({ coa: { issuer: LAB, recordHash: "short" } }))).status).toBe(400);
    expect((await a.req("DELETE", `/api/v1/brand-acks/${COA}`)).status).toBe(404);
    expect((await a.req("DELETE", "/api/v1/brand-acks/nope")).status).toBe(400);
    const rx = await signedIn(env, "rx@brand.example", ["receiver"]);
    await secondFactor(env, rx);
    expect((await rx.req("PUT", "/api/v1/brand-acks", ack())).status).toBe(403);
    expect((await state(env)).docs).toEqual([]);
  });

  test("two at once leave one in force", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    await a.req("PUT", "/api/v1/brand-acks", ack());
    const both = await Promise.all([
      a.req("PUT", "/api/v1/brand-acks", ack({ lot: "LOT-A" })),
      a.req("PUT", "/api/v1/brand-acks", ack({ lot: "LOT-B" })),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await state(env)).docs.filter((d) => d.state === "active")).toHaveLength(1);
  });
});

describe("serving an acknowledgment", () => {
  test("only once it is on-chain, and only while it is in force", async () => {
    const env = await makeEnv();
    await publishIssuerMetadata(env);
    const a = await admin(env);
    expect((await visit(env, `/public/v1/acknowledgments/${COA}`)).status).toBe(404);
    const first = await a.req("PUT", "/api/v1/brand-acks", ack());
    expect((await visit(env, `/public/v1/acknowledgments/${COA}`)).status).toBe(404); // not on-chain yet
    await confirm(env, first.json.recordHash);
    const served = await visit(env, `/public/v1/acknowledgments/${COA}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const doc = (await served.json()) as BrandAck;
    expect(brandAckHash(doc)).toBe(first.json.recordHash);

    const second = await a.req("PUT", "/api/v1/brand-acks", ack({ lot: "LOT-43" }));
    expect((await visit(env, `/public/v1/acknowledgments/${COA}`)).status).toBe(404); // replaced, new not yet on-chain
    await confirm(env, second.json.recordHash);
    const now = (await (await visit(env, `/public/v1/acknowledgments/${COA}`)).json()) as BrandAck;
    expect(now.lot).toBe("LOT-43");
    await a.req("DELETE", `/api/v1/brand-acks/${COA}`);
    expect((await visit(env, `/public/v1/acknowledgments/${COA}`)).status).toBe(404); // withdrawn
    expect((await visit(env, "/public/v1/acknowledgments/not-a-hash")).status).toBe(400);
  });
});
