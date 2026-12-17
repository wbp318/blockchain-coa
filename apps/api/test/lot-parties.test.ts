// A lot's parties (spec 14.1): the lot authority sets the list, it is recorded on-chain as a
// Statement under the lot's reference, a new list revokes the old one, and the list is served
// publicly only once it is on-chain and only while it is the current one.
import { type IssuerRef, KIND, lotParties, lotPartiesHash } from "@vcoa/core";
import { auditLog, chainOps, chainRecords, lotParties as lots } from "@vcoa/db";
import { asc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { type Env, makeEnv, publishIssuerMetadata, secondFactor, signedIn } from "./helpers.ts";

const HOST = "https://verify.demolab.example";
const LOT = "ab".repeat(32);
const party = (issuerId: number): IssuerRef => ({
  chainId: 31337,
  registry: `0x${"11".repeat(20)}`,
  issuerId,
});

/** An administrator with a fresh second factor (the route needs one). */
async function admin(env: Env) {
  const a = await signedIn(env, "admin@lab.example", ["admin"]);
  await secondFactor(env, a);
  return a;
}

const visit = (env: Env, path: string) => env.app.request(`${HOST}${path}`);

async function state(env: Env) {
  return env.db.withOrg(env.orgId, async (tx) => ({
    lists: await tx.select().from(lots).orderBy(asc(lots.createdAt)),
    ops: await tx.select().from(chainOps).orderBy(asc(chainOps.id)),
    audit: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
  }));
}

/** The chain confirms a record, as the worker's reconciliation would. */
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

describe("setting a lot's parties", () => {
  test("builds the list, queues a Statement under the lot's reference, and audits it", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const r = await a.req("PUT", "/api/v1/lot-parties", {
      batchRef: LOT,
      parties: [party(3), party(2)],
    });
    expect(r.status).toBe(200);
    const issuer = (await state(env)).lists[0]?.document as { authority: IssuerRef };
    const doc = lotParties(issuer.authority, LOT, [party(2), party(3)]);
    expect(r.json).toEqual({
      batchRef: LOT,
      recordHash: lotPartiesHash(doc),
      parties: 2,
      changed: true,
    });
    const s = await state(env);
    expect(s.lists[0]).toMatchObject({ state: "active", recordHash: lotPartiesHash(doc) });
    expect(s.lists[0]?.document).toEqual(doc); // parties in a fixed order, whatever was sent
    expect(s.ops.map((o) => [o.op, o.recordHash])).toEqual([["record", lotPartiesHash(doc)]]);
    expect(s.ops[0]?.payload).toEqual({
      kind: KIND.Statement,
      purpose: 0,
      batchRef: LOT,
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
    });
    expect(s.audit.at(-1)).toMatchObject({ action: "lot-parties.set", subject: `lot:${LOT}` });
  });

  test("the same list again changes nothing; a new list revokes the old one", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const put = (ids: number[]) =>
      a.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: ids.map(party) });
    const first = await put([2, 3]);
    expect((await put([3, 2])).json).toMatchObject({
      changed: false,
      recordHash: first.json.recordHash,
    });
    expect((await state(env)).ops).toHaveLength(1);

    const second = await put([2, 3, 4]);
    expect(second.json.changed).toBe(true);
    const s = await state(env);
    const stateOf = (hash: string) => s.lists.find((l) => l.recordHash === hash)?.state;
    expect(stateOf(first.json.recordHash)).toBe("revoked");
    expect(stateOf(second.json.recordHash)).toBe("active");
    expect(s.ops.map((o) => [o.op, o.recordHash])).toEqual([
      ["record", first.json.recordHash],
      ["revoke", first.json.recordHash],
      ["record", second.json.recordHash],
    ]);
    expect(s.ops[1]?.payload).toEqual({ reasonCode: 255, reasonHash: "0".repeat(64) });

    const listed = await a.get(`/api/v1/lot-parties?batchRef=${LOT}`);
    expect(listed.json.items.map((i: { state: string }) => i.state).sort()).toEqual([
      "active",
      "revoked",
    ]);
  });

  test("refused: a bad reference, no parties, a party that is not an issuer reference, a non-administrator", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const put = (body: unknown) => a.req("PUT", "/api/v1/lot-parties", body);
    expect((await put({ batchRef: "nope", parties: [party(2)] })).status).toBe(400);
    expect((await put({ batchRef: LOT, parties: [] })).status).toBe(400);
    expect((await put({ batchRef: LOT, parties: [{ issuerId: 2 }] })).status).toBe(400);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    await secondFactor(env, rx);
    expect(
      (await rx.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: [party(2)] })).status,
    ).toBe(403);
    expect((await state(env)).lists).toEqual([]);
  });
});

describe("serving a lot's parties", () => {
  test("only once the Statement is on-chain, and only the current list", async () => {
    const env = await makeEnv();
    await publishIssuerMetadata(env);
    const a = await admin(env);
    const put = (ids: number[]) =>
      a.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: ids.map(party) });
    expect((await visit(env, `/public/v1/lots/${LOT}/parties`)).status).toBe(404); // none set

    const first = await put([2, 3]);
    expect((await visit(env, `/public/v1/lots/${LOT}/parties`)).status).toBe(404); // not on-chain yet
    await confirm(env, first.json.recordHash);
    const served = await visit(env, `/public/v1/lots/${LOT}/parties`);
    expect(served.status).toBe(200);
    expect(served.headers.get("cache-control")).toBe("private");
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const doc = (await served.json()) as { parties: IssuerRef[]; batchRef: string; type: string };
    expect(doc).toMatchObject({ type: "lot-parties", v: 1, batchRef: LOT });
    expect(doc.parties.map((p) => p.issuerId)).toEqual([2, 3]);
    expect(lotPartiesHash(doc as never)).toBe(first.json.recordHash);

    // A replacement is not served until it is on-chain; the old list is no longer the current one.
    const second = await put([2, 3, 4]);
    expect((await visit(env, `/public/v1/lots/${LOT}/parties`)).status).toBe(404);
    await confirm(env, second.json.recordHash);
    const now = (await (await visit(env, `/public/v1/lots/${LOT}/parties`)).json()) as {
      parties: IssuerRef[];
    };
    expect(now.parties.map((p) => p.issuerId)).toEqual([2, 3, 4]);
    expect((await visit(env, `/public/v1/lots/${"cd".repeat(32)}/parties`)).status).toBe(404);
    expect((await visit(env, `/public/v1/lots/not-a-hash/parties`)).status).toBe(400);
  });
});

describe("a list that was replaced", () => {
  test("cannot be set again: its Statement is revoked, and a revoked record cannot be recorded again", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const put = (ids: number[]) =>
      a.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: ids.map(party) });
    await put([2, 3]);
    await put([2, 3, 4]);
    const again = await put([2, 3]);
    expect(again.status).toBe(409);
    expect((await state(env)).ops).toHaveLength(3); // record, record, revoke: nothing added
  });
});

describe("one list in force per lot", () => {
  test("two changes at once leave one active list, and every replaced list revoked", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const put = (ids: number[]) =>
      a.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: ids.map(party) });
    await put([2, 3]);
    const both = await Promise.all([put([2, 3, 4]), put([2, 3, 5])]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const s = await state(env);
    expect(s.lists.filter((l) => l.state === "active")).toHaveLength(1);
    expect(s.lists).toHaveLength(3);
    // Each of the two earlier lists was revoked once, and the last one stands.
    const revoked = s.ops.filter((o) => o.op === "revoke").map((o) => o.recordHash);
    const gone = s.lists.filter((l) => l.state === "revoked").map((l) => l.recordHash);
    expect([...revoked].sort()).toEqual([...gone].sort());
  });

  test("the database itself refuses a second active list for a lot", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    await a.req("PUT", "/api/v1/lot-parties", { batchRef: LOT, parties: [party(2)] });
    const [first] = (await state(env)).lists;
    await expect(
      env.db.withOrg(env.orgId, (tx) =>
        tx.insert(lots).values({
          ...(first as typeof lots.$inferInsert),
          recordHash: "cd".repeat(32),
        }),
      ),
    ).rejects.toThrow();
  });
});
