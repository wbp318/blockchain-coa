// Evidence leaves through the API (spec 6.4, 9.2; plan P9.1): who may submit one, the envelope the
// service adds, the manifest rules, the clock check, the audit entry, and a proof refused until the
// leaf's batch is on-chain. Batching and recording are the worker's (apps/worker/test/evidence.test.ts).
import { EvidenceLeafSchema, recordHash, validateDocument } from "@vcoa/core";
import { auditLog } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { Client, keyClient, makeEnv, manifest, signedIn } from "./helpers.ts";

const H = (c: string) => c.repeat(64);

describe("submitting an evidence leaf", () => {
  test("a key with evidence:write submits a leaf; the service adds the envelope", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write", "read"]);
    const r = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      source: { instrument: "LC-MS 2", host: "INST-PC-07" },
      labSampleIds: ["S-0001"],
      manifest: manifest(),
    });
    expect(r.status).toBe(201);
    expect(r.json.state).toBe("waiting");
    const leaf = r.json.leaf;
    expect(validateDocument(EvidenceLeafSchema, leaf).ok).toBe(true);
    expect(leaf).toMatchObject({
      type: "evidence",
      v: 1,
      issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 },
      kind: "raw-data",
      // The test clock, moved 30 s by the administrator's second factor.
      createdAt: "2026-11-10T15:00:30Z",
    });
    expect(leaf.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(r.json.leafHash).toBe(recordHash(leaf));

    const got = await agent.get(`/api/v1/evidence/${r.json.leafHash}`);
    expect(got.status).toBe(200);
    expect(got.json).toMatchObject({ leafHash: r.json.leafHash, state: "waiting", batch: null });
    expect(got.json.leaf).toEqual(leaf);

    const [entry] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "evidence.submit")),
    );
    expect(entry?.subject).toBe(`evidence:${r.json.leafHash}`);
    expect(entry?.data).toEqual({
      kind: "raw-data",
      files: 3,
      bytes: 1336,
      labSampleIds: ["S-0001"],
    });
  });

  test("the same manifest twice makes two leaves, each with its own nonce", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write"]);
    const a = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
    const b = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
    expect(a.json.leafHash).not.toBe(b.json.leafHash);
  });

  test("only an API key with evidence:write may submit; no staff role can", async () => {
    const env = await makeEnv();
    const body = { kind: "qc", manifest: manifest() };
    const reader = await keyClient(env, ["read", "intake:write", "coa:write", "coa:publish"]);
    expect((await reader.post("/api/v1/evidence", body)).status).toBe(403);
    const staff = await signedIn(env, "all@lab.example", [
      "receiver",
      "publisher",
      "approver",
      "admin",
      "auditor",
    ]);
    expect((await staff.post("/api/v1/evidence", body)).status).toBe(403);
    expect((await new Client(env).post("/api/v1/evidence", body)).status).toBe(401);
  });

  test("the manifest rules of 6.4: code-point order, no duplicates, relative paths", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write"]);
    const bad = async (m: unknown[]) => {
      const r = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: m });
      expect(r.status).toBe(400);
      return JSON.stringify(r.json);
    };
    const [a, b] = manifest() as [object, object];
    await bad([b, a]);
    await bad([a, a]);
    await bad([{ path: "../secret", size: 1, sha256: H("d") }]);
    await bad([{ path: "C:\\data\\x.raw", size: 1, sha256: H("d") }]);
    await bad([{ path: "a//b", size: 1, sha256: H("d") }]);
    await bad([{ path: "x", size: -1, sha256: H("d") }]);
    await bad([{ path: "x", size: 1, sha256: "A".repeat(64) }]);
    await bad([]);
    // Code-point order, not UTF-16 order: U+FF5E sorts before U+1F600 by code point, after it in
    // UTF-16, so this order is right.
    const ok = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      manifest: [
        { path: "\uFF5E", size: 1, sha256: H("e") },
        { path: "\u{1F600}", size: 1, sha256: H("f") },
      ],
    });
    expect(ok.status).toBe(201);
  });

  test("an audit-log leaf is the service's own: a client's is refused, well-formed or not", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write"]);
    for (const path of ["audit-log/1-9", "audit-log/01-9"]) {
      const r = await agent.post("/api/v1/evidence", {
        kind: "audit-log",
        manifest: [{ path, size: 9, sha256: H("a") }],
      });
      expect(r.status).toBe(422);
      expect(r.json.title).toBe("Audit-log leaves are the service's");
    }
  });

  test("createdAt from the client is kept, unless it is ahead of the service's clock", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write"]);
    const earlier = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      createdAt: "2026-11-09T08:00:00Z",
      manifest: manifest(),
    });
    expect(earlier.status).toBe(201);
    expect(earlier.json.leaf.createdAt).toBe("2026-11-09T08:00:00Z");
    // The clock reads 15:00:30 after the admin's sign-in; five minutes' grace.
    const soon = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      createdAt: "2026-11-10T15:04:00Z",
      manifest: manifest(),
    });
    expect(soon.status).toBe(201);
    const future = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      createdAt: "2026-11-10T16:00:00Z",
      manifest: manifest(),
    });
    expect(future.status).toBe(422);
    expect(future.json.title).toBe("Created in the future");
  });
});

describe("an evidence proof", () => {
  test("is refused while the leaf waits, and unknown leaves are not found", async () => {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write", "read"]);
    const r = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
    const proof = await agent.get(`/api/v1/evidence/${r.json.leafHash}/proof`);
    expect(proof.status).toBe(409);
    expect(proof.json).toMatchObject({ title: "Not recorded yet", state: "waiting" });
    expect((await agent.get(`/api/v1/evidence/${H("0")}/proof`)).status).toBe(404);
    expect((await agent.get("/api/v1/evidence/not-a-hash")).status).toBe(404);
  });

  test("another organization's leaf is not found", async () => {
    const a = await makeEnv();
    const agent = await keyClient(a, ["evidence:write", "read"]);
    const r = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
    const b = await makeEnv({ org: { slug: "other-lab" } });
    const other = await keyClient(b, ["read"]);
    expect((await other.get(`/api/v1/evidence/${r.json.leafHash}`)).status).toBe(404);
  });
});
