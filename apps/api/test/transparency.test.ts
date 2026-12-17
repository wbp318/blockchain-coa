// Transparency reports (spec 14.3): the lab makes a finished month's report from the COAs the chain
// shows it recorded, commits to them, records the report as a Statement, and serves the report, its
// leaves, and each COA's proof once it is on-chain.
import {
  auditTransparency,
  type ChainCoa,
  type CoaRecord,
  KIND,
  outcomeFlags,
  type TransparencyProof,
  type TransparencyReport,
  verifyTransparencyProof,
  ZERO_HASH,
} from "@vcoa/core";
import { auditLog, chainOps, chainRecords, coas, statementDocs } from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  coaFlow,
  type Env,
  makeEnv,
  publishIssuerMetadata,
  secondFactor,
  signedIn,
} from "./helpers.ts";

const HOST = "https://verify.demolab.example";
const visit = (env: Env, path: string) => env.app.request(`${HOST}${path}`);

async function admin(env: Env) {
  const a = await signedIn(env, "admin@lab.example", ["admin"]);
  await secondFactor(env, a);
  return a;
}

/** The chain confirms a record, as the worker's reconciliation would. */
const confirm = (env: Env, recordHash: string, kind: number, at: string) =>
  env.db.withOrg(env.orgId, (tx) =>
    tx.insert(chainRecords).values({
      orgId: env.orgId,
      recordHash,
      kind,
      txHash: `0x${"ab".repeat(32)}`,
      blockNumber: 7,
      blockHash: `0x${"cd".repeat(32)}`,
      recordedAt: new Date(at),
      updatedAt: new Date(),
    }),
  );

/** Approve a COA, and have the chain confirm it at `at`. Returns its record hash. */
async function recordedCoa(env: Env, tag: string, at: string): Promise<string> {
  const { coaId } = await coaFlow(env, "approved", tag);
  const [row] = await env.db.withOrg(env.orgId, (tx) =>
    tx.select({ h: coas.recordHash }).from(coas).where(eq(coas.coaId, coaId)),
  );
  const hash = row?.h as string;
  await confirm(env, hash, KIND.Coa, at);
  return hash;
}

const state = (env: Env) =>
  env.db.withOrg(env.orgId, async (tx) => ({
    docs: await tx.select().from(statementDocs).orderBy(asc(statementDocs.createdAt)),
    ops: await tx.select().from(chainOps).orderBy(asc(chainOps.id)),
    audit: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
  }));

describe("making a month's report", () => {
  test("counts the COAs the chain shows for the month, commits to them, and queues the Statement", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const h1 = await recordedCoa(env, "1", "2026-10-03T10:00:00Z");
    const h2 = await recordedCoa(env, "2", "2026-10-28T10:00:00Z");
    await recordedCoa(env, "3", "2026-09-30T23:59:59Z"); // the month before: not counted
    const r = await a.post("/api/v1/transparency/2026-10", {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ period: "2026-10", coas: 2, changed: true });
    const s = await state(env);
    const doc = s.docs[0]?.document as TransparencyReport;
    expect(doc).toMatchObject({ type: "transparency-report", period: "2026-10" });
    expect(doc.counts.coas).toBe(2);
    expect(doc.counts.byPurpose).toEqual({ compliance: 2 });
    expect(doc.commitment).toEqual({ leaves: 2, root: r.json.root });
    expect(s.ops.at(-1)).toMatchObject({ op: "record", recordHash: r.json.recordHash });
    expect(s.ops.at(-1)?.payload).toMatchObject({ kind: KIND.Statement, batchRef: ZERO_HASH });
    expect(s.audit.at(-1)).toMatchObject({
      action: "transparency.make",
      subject: "transparency:2026-10",
    });
    void h1;
    void h2;
  });

  test("the same month again changes nothing; a COA recorded late makes a new report that replaces it", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    await recordedCoa(env, "1", "2026-10-03T10:00:00Z");
    const first = await a.post("/api/v1/transparency/2026-10", {});
    expect((await a.post("/api/v1/transparency/2026-10", {})).json).toMatchObject({
      changed: false,
      recordHash: first.json.recordHash,
    });
    expect(
      (await state(env)).ops.filter((o) => o.recordHash === first.json.recordHash),
    ).toHaveLength(1);
    await recordedCoa(env, "2", "2026-10-31T23:00:00Z");
    const second = await a.post("/api/v1/transparency/2026-10", {});
    expect(second.json).toMatchObject({ coas: 2, changed: true });
    const s = await state(env);
    expect(s.docs.map((d) => d.state)).toEqual(["revoked", "active"]);
    expect(
      s.ops
        .filter(
          (o) => o.recordHash === first.json.recordHash || o.recordHash === second.json.recordHash,
        )
        .map((o) => o.op),
    ).toEqual(["record", "revoke", "record"]);
    const listed = await a.get("/api/v1/transparency");
    expect(listed.json.items.map((i: { period: string }) => i.period)).toEqual([
      "2026-10",
      "2026-10",
    ]);
  });

  test("refused: a month that is not over, one with a COA not on the chain yet, one with none, a bad period, a non-administrator", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    const now = env.clock.now().toISOString().slice(0, 7);
    expect((await a.post(`/api/v1/transparency/${now}`, {})).status).toBe(409);
    expect((await a.post("/api/v1/transparency/2026-10", {})).status).toBe(409); // none recorded
    expect((await a.post("/api/v1/transparency/2026-13", {})).status).toBe(400);
    expect((await a.post("/api/v1/transparency/october", {})).status).toBe(400);
    // Approved in a finished month and not confirmed by the chain: a report now could leave it out.
    const nov = env.clock.t;
    env.clock.t = Date.parse("2026-10-20T10:00:00Z");
    await coaFlow(env, "approved", "p");
    env.clock.t = nov;
    const waiting = await a.post("/api/v1/transparency/2026-10", {});
    expect(waiting.status).toBe(409);
    expect(JSON.stringify(waiting.json)).toContain("not on the chain yet");
    const rx = await signedIn(env, "rx-t@lab.example", ["receiver"]);
    await secondFactor(env, rx);
    expect((await rx.post("/api/v1/transparency/2026-10", {})).status).toBe(403);
  });
});

describe("serving a month's report", () => {
  test("the report, its leaves, and each COA's proof, only once the Statement is on-chain", async () => {
    const env = await makeEnv();
    await publishIssuerMetadata(env);
    const a = await admin(env);
    const h1 = await recordedCoa(env, "1", "2026-10-03T10:00:00Z");
    const h2 = await recordedCoa(env, "2", "2026-10-28T10:00:00Z");
    const made = await a.post("/api/v1/transparency/2026-10", {});
    expect((await visit(env, "/public/v1/transparency/2026-10")).status).toBe(404); // not on-chain yet
    await confirm(env, made.json.recordHash, KIND.Statement, "2026-11-02T10:00:00Z");

    const served = await visit(env, "/public/v1/transparency/2026-10");
    expect(served.status).toBe(200);
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const doc = (await served.json()) as TransparencyReport;
    expect(doc.commitment.leaves).toBe(2);

    const leaves = (await (await visit(env, "/public/v1/transparency/2026-10/leaves")).json()) as {
      leaves: { recordHash: string; flags: unknown }[];
    };
    expect(leaves.leaves.map((l) => l.recordHash).sort()).toEqual([h1, h2].sort());

    for (const h of [h1, h2]) {
      const p = (await (
        await visit(env, `/public/v1/transparency/2026-10/proof/${h}`)
      ).json()) as TransparencyProof;
      expect(p.root).toBe(doc.commitment.root);
      expect(verifyTransparencyProof(p)).toBe(true);
      // Counted as what it is: the flags are those of the COA's own record.
      const [row] = await env.db.withOrg(env.orgId, (tx) =>
        tx.select({ record: coas.record }).from(coas).where(eq(coas.recordHash, h)),
      );
      expect(p.leaf.flags).toEqual(outcomeFlags(row?.record as CoaRecord));
    }
    expect(
      (await visit(env, `/public/v1/transparency/2026-10/proof/${"ee".repeat(32)}`)).status,
    ).toBe(404);
    expect((await visit(env, "/public/v1/transparency/2026-09")).status).toBe(404);
    expect((await visit(env, "/public/v1/transparency/nope")).status).toBe(400);

    // An auditor who reads the chain, not the lab, finds the report complete.
    const chainCoas: ChainCoa[] = [h1, h2].map((recordHash) => ({
      recordHash,
      purpose: 1,
      supersedes: ZERO_HASH,
    }));
    expect(auditTransparency(doc, leaves.leaves as never, chainCoas)).toEqual([]);
  });

  test("a replaced report is not served, and a month whose COAs changed under its report is not served", async () => {
    const env = await makeEnv();
    const a = await admin(env);
    await recordedCoa(env, "1", "2026-10-03T10:00:00Z");
    const first = await a.post("/api/v1/transparency/2026-10", {});
    await confirm(env, first.json.recordHash, KIND.Statement, "2026-11-02T10:00:00Z");
    expect((await visit(env, "/public/v1/transparency/2026-10")).status).toBe(200);
    await recordedCoa(env, "2", "2026-10-31T23:00:00Z"); // recorded under the month after its report
    expect((await visit(env, "/public/v1/transparency/2026-10")).status).toBe(503);
    const second = await a.post("/api/v1/transparency/2026-10", {});
    expect(second.json.changed).toBe(true);
    expect((await visit(env, "/public/v1/transparency/2026-10")).status).toBe(404); // the new one is not on-chain yet
    await confirm(env, second.json.recordHash, KIND.Statement, "2026-11-03T10:00:00Z");
    const doc = (await (
      await visit(env, "/public/v1/transparency/2026-10")
    ).json()) as TransparencyReport;
    expect(doc.commitment.leaves).toBe(2);
  });
});
