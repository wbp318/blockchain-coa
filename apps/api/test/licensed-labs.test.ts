// A regulator's list of licensed labs (spec 14.1): the regulator sets the list, it is recorded
// on-chain as a Statement under its own issuer, a new list revokes the old one, and the list is
// served publicly only once it is on-chain and only while it is the current one.
import { type IssuerRef, KIND, licensedLabs, licensedLabsHash } from "@vcoa/core";
import { auditLog, chainOps, chainRecords, statementDocs } from "@vcoa/db";
import { asc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { type Env, makeEnv, publishIssuerMetadata, secondFactor, signedIn } from "./helpers.ts";

const HOST = "https://verify.demolab.example";
const lab = (issuerId: number): IssuerRef => ({
  chainId: 31337,
  registry: `0x${"11".repeat(20)}`,
  issuerId,
});

async function admin(env: Env) {
  const a = await signedIn(env, "admin@lab.example", ["admin"]);
  await secondFactor(env, a);
  return a;
}

const visit = (env: Env, path: string) => env.app.request(`${HOST}${path}`);

const state = (env: Env) =>
  env.db.withOrg(env.orgId, async (tx) => ({
    lists: await tx.select().from(statementDocs).orderBy(asc(statementDocs.createdAt)),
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

const put = (a: Awaited<ReturnType<typeof admin>>, ids: number[]) =>
  a.req("PUT", "/api/v1/licensed-labs", { labs: ids.map(lab) });

describe("setting the licensed labs", () => {
  test("builds the list, queues a Statement under the regulator's issuer, and audits it", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const r = await put(a, [3, 2]);
    expect(r.status).toBe(200);
    const s = await state(env);
    const regulator = (s.lists[0] as { document: { regulator: IssuerRef } }).document.regulator;
    const doc = licensedLabs(regulator, 1, [lab(2), lab(3)]);
    expect(r.json).toEqual({ seq: 1, recordHash: licensedLabsHash(doc), labs: 2, changed: true });
    expect(s.lists[0]).toMatchObject({
      type: "licensed-labs",
      state: "active",
      recordHash: licensedLabsHash(doc),
    });
    expect(s.lists[0]?.document).toEqual(doc); // labs in a fixed order, whatever was sent
    expect(s.ops.map((o) => [o.op, o.recordHash])).toEqual([["record", licensedLabsHash(doc)]]);
    expect(s.ops[0]?.payload).toEqual({
      kind: KIND.Statement,
      purpose: 0,
      batchRef: "0".repeat(64),
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
    });
    expect(s.audit.at(-1)).toMatchObject({ action: "licensed-labs.set" });
  });

  test("the same labs again change nothing; new labs revoke the old list", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const first = await put(a, [2, 3]);
    expect((await put(a, [3, 2])).json).toMatchObject({
      changed: false,
      recordHash: first.json.recordHash,
    });
    expect((await state(env)).ops).toHaveLength(1);

    const second = await put(a, [2, 3, 4]);
    expect(second.json).toMatchObject({ changed: true, seq: 2 });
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

    const listed = await a.get("/api/v1/licensed-labs");
    expect(listed.json.items.map((i: { state: string }) => i.state).sort()).toEqual([
      "active",
      "revoked",
    ]);
  });

  test("a lab taken off the list and put back is a new list, not a refused one", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const first = await put(a, [2, 3]);
    await put(a, [2]);
    const back = await put(a, [2, 3]);
    expect(back.status).toBe(200);
    expect(back.json).toMatchObject({ changed: true, seq: 3 });
    expect(back.json.recordHash).not.toBe(first.json.recordHash);
    expect((await state(env)).lists.filter((l) => l.state === "active")).toHaveLength(1);
  });

  test("refused: no labs, a lab that is not an issuer reference, a non-administrator", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    expect((await a.req("PUT", "/api/v1/licensed-labs", { labs: [] })).status).toBe(400);
    expect((await a.req("PUT", "/api/v1/licensed-labs", { labs: [{ issuerId: 2 }] })).status).toBe(
      400,
    );
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    await secondFactor(env, rx);
    expect((await put(rx, [2])).status).toBe(403);
    expect((await state(env)).lists).toEqual([]);
  });

  test("two changes at once leave one list in force", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    await put(a, [2]);
    const both = await Promise.all([put(a, [2, 3]), put(a, [2, 4])]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const s = await state(env);
    expect(s.lists.filter((l) => l.state === "active")).toHaveLength(1);
    expect(new Set(s.lists.map((l) => (l.document as { seq: number }).seq)).size).toBe(3);
  });
});

describe("serving the licensed labs", () => {
  test("only once the Statement is on-chain, and only the current list", async () => {
    const env = await makeEnv();
    await publishIssuerMetadata(env);
    const a = await admin(env);
    expect((await visit(env, "/public/v1/licensed-labs")).status).toBe(404); // none set

    const first = await put(a, [2, 3]);
    expect((await visit(env, "/public/v1/licensed-labs")).status).toBe(404); // not on-chain yet
    await confirm(env, first.json.recordHash);
    const served = await visit(env, "/public/v1/licensed-labs");
    expect(served.status).toBe(200);
    expect(served.headers.get("cache-control")).toBe("private");
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const doc = (await served.json()) as { labs: IssuerRef[]; type: string };
    expect(doc.type).toBe("licensed-labs");
    expect(doc.labs.map((l) => l.issuerId)).toEqual([2, 3]);
    expect(licensedLabsHash(doc as never)).toBe(first.json.recordHash);

    const second = await put(a, [2]);
    expect((await visit(env, "/public/v1/licensed-labs")).status).toBe(404);
    await confirm(env, second.json.recordHash);
    const now = (await (await visit(env, "/public/v1/licensed-labs")).json()) as {
      labs: IssuerRef[];
    };
    expect(now.labs.map((l) => l.issuerId)).toEqual([2]);
  });
});
