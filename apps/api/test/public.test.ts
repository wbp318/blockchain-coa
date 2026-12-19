// Public endpoints (plan P4.7): bundles by coaId, record hash, and file hash; the file; issuer
// metadata; 404 and 410; no anchor while pending; rate limits, CORS, Cache-Control: private.
import { coaRegistryAbi } from "@vcoa/chain";
import { CoaBundleSchema, IssuerMetadataSchema, recordHash, validateDocument } from "@vcoa/core";
import {
  chainRecords,
  createOrganization,
  evidenceLeaves,
  organizations,
  signerBalances,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import { decodeFunctionData, getAddress } from "viem";
import { describe, expect, test } from "vitest";
import {
  coaDraft,
  coaFlow,
  coaForm,
  type Env,
  evidenceBatch,
  intakeBody,
  keyClient,
  makeEnv,
  manifest,
  pdf,
  publishIssuerMetadata,
  secondFactor,
  sha256,
  signedIn,
} from "./helpers.ts";

const HOST = "https://verify.demolab.example";

/** A visitor: no session, no key, on the lab's verification host. */
function visitor(env: Env, headers: Record<string, string> = {}) {
  return async (path: string, init: RequestInit = {}) => {
    const r = await env.app.request(`${HOST}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    const text = r.headers.get("content-type")?.includes("json") ? await r.text() : undefined;
    return {
      status: r.status,
      headers: r.headers,
      json: text ? JSON.parse(text) : undefined,
      res: r,
    };
  };
}

async function published(env: Env) {
  const flow = await coaFlow(env, "approved");
  await publishIssuerMetadata(env);
  return flow;
}

describe("bundles", () => {
  // T16: public answers tell search engines not to index them.
  test("by coaId, record hash, and file hash: the same bundle, private, for anyone, not indexed", async () => {
    const env = await makeEnv();
    const { coaId, file } = await published(env);
    const get = visitor(env);
    const byId = await get(`/public/v1/coas/${coaId.toLowerCase()}`);
    expect(byId.status).toBe(200);
    expect(validateDocument(CoaBundleSchema, byId.json).ok).toBe(true);
    expect(byId.json.record.coaId).toBe(coaId);
    expect(byId.json.anchor).toBeUndefined(); // pending: the verifier shows PENDING
    expect(byId.headers.get("access-control-allow-origin")).toBe("*");
    expect(byId.headers.get("cache-control")).toBe("private");
    expect(byId.headers.get("x-robots-tag")).toBe("noindex");

    const byRecord = await get(`/public/v1/coas/by-record/${byId.json.recordHash.toUpperCase()}`);
    expect(byRecord.json).toEqual(byId.json);
    const byFile = await get(`/public/v1/coas/by-file/${sha256(file)}`);
    expect(byFile.json).toEqual(byId.json);

    const f = await get(`/public/v1/coas/${coaId}/file`);
    expect(f.headers.get("content-type")).toBe("application/pdf");
    expect(f.headers.get("cache-control")).toBe("private");
    expect(new Uint8Array(await f.res.arrayBuffer())).toEqual(file);
  });

  test("once recorded, the bundle carries the anchor as a hint", async () => {
    const env = await makeEnv();
    const { coaId } = await published(env);
    const bundle = (await visitor(env)(`/public/v1/coas/${coaId}`)).json;
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(chainRecords).values({
        orgId: env.orgId,
        recordHash: bundle.recordHash,
        kind: 2,
        txHash: `0x${"ab".repeat(32)}`,
        blockNumber: 1234,
        blockHash: `0x${"cd".repeat(32)}`,
        recordedAt: new Date("2026-11-10T16:00:00Z"),
        updatedAt: new Date(),
      }),
    );
    const anchored = (await visitor(env)(`/public/v1/coas/${coaId}`)).json;
    expect(anchored.anchor).toEqual({
      chainId: 31337,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      txHash: `0x${"ab".repeat(32)}`,
      blockNumber: 1234,
      recordedAt: "2026-11-10T16:00:00Z",
    });
  });

  test("unknown or unissued is 404, a malformed hash 400, problems carry CORS too", async () => {
    const env = await makeEnv();
    const { pub } = await published(env);
    const draft = (await pub.post("/api/v1/coas/reserve")).json.coaId;
    const get = visitor(env);
    for (const path of [
      "/public/v1/coas/0ABCDEFGHJKMNPQRSTVWXYZ012",
      `/public/v1/coas/${draft}`,
      `/public/v1/coas/${draft}/file`,
      "/public/v1/coas/not-an-id",
      `/public/v1/coas/by-record/${"0".repeat(64)}`,
    ]) {
      const r = await get(path);
      expect(r.status, path).toBe(404);
      expect(r.headers.get("content-type")).toMatch(/problem\+json/);
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
    }
    expect((await get("/public/v1/coas/by-file/xyz")).status).toBe(400);
  });

  test("an unpublished COA is 410 by every route; unpublishing needs an approver, a fresh factor, and is audited", async () => {
    const env = await makeEnv();
    const { pub, ap, coaId, file } = await published(env);
    const recordHashOf = (await visitor(env)(`/public/v1/coas/${coaId}`)).json.recordHash;
    expect((await pub.post(`/api/v1/coas/${coaId}/unpublish`, { reason: "x" })).status).toBe(403);
    env.clock.advance(301);
    expect((await ap.post(`/api/v1/coas/${coaId}/unpublish`, { reason: "x" })).status).toBe(401);
    await secondFactor(env, ap);
    const r = await ap.post(`/api/v1/coas/${coaId}/unpublish`, { reason: "Client request" });
    expect(r.status).toBe(200);
    expect(r.json.unpublishedAt).toBeTruthy();
    const get = visitor(env);
    for (const path of [
      `/public/v1/coas/${coaId}`,
      `/public/v1/coas/${coaId}/file`,
      `/public/v1/coas/by-record/${recordHashOf}`,
      `/public/v1/coas/by-file/${sha256(file)}`,
    ]) {
      expect((await get(path)).status, path).toBe(410);
    }
    expect((await ap.post(`/api/v1/coas/${coaId}/unpublish`, { reason: "again" })).status).toBe(
      409,
    );
    // Staff still see it.
    expect((await pub.get(`/api/v1/coas/${coaId}/bundle`)).status).toBe(200);
  });

  test("a COA is served only from its own lab's verification host", async () => {
    const env = await makeEnv();
    const { coaId } = await published(env);
    await createOrganization(env.db, {
      slug: "other-lab",
      name: "Other Lab",
      chainId: 31337,
      registry: `0x${"22".repeat(20)}`,
      issuerId: 2,
      domain: "verify.other.example",
      verifyBaseUrl: "https://verify.other.example",
    });
    expect(
      (await env.app.request(`https://verify.other.example/public/v1/coas/${coaId}`)).status,
    ).toBe(404);
    expect((await env.app.request(`https://nobody.example/public/v1/coas/${coaId}`)).status).toBe(
      404,
    );
    // One organization per verification host.
    await expect(
      createOrganization(env.db, {
        slug: "copycat",
        name: "Copycat",
        chainId: 31337,
        registry: `0x${"33".repeat(20)}`,
        issuerId: 3,
        domain: "verify.demolab.example",
        verifyBaseUrl: "https://verify.demolab.example",
      }),
    ).rejects.toThrow();
  });

  test("credentials are ignored, even a bad one; preflight is answered", async () => {
    const env = await makeEnv();
    const { coaId } = await published(env);
    const get = visitor(env, {
      authorization: "Bearer vcoa_nonsense",
      cookie: "vcoa_session=nonsense",
    });
    expect((await get(`/public/v1/coas/${coaId}`)).status).toBe(200);
    const pre = await env.app.request(`${HOST}/public/v1/coas/${coaId}`, {
      method: "OPTIONS",
      headers: { origin: "https://anywhere.example", "access-control-request-method": "GET" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("rate limits", () => {
  test.each(["memory", "database"] as const)(
    "per client, per window; 429 with Retry-After; other clients unaffected (%s store)",
    async (rateLimitStore) => {
      const env = await makeEnv({
        config: {
          publicRateLimit: { max: 3, windowSeconds: 60 },
          trustProxy: true,
          rateLimitStore,
        },
      });
      await publishIssuerMetadata(env);
      const a = visitor(env, { "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
      const b = visitor(env, { "x-forwarded-for": "198.51.100.2" });
      for (let i = 0; i < 3; i++) expect((await a("/public/v1/issuer")).status).toBe(200);
      const limited = await a("/public/v1/issuer");
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("60");
      expect(limited.headers.get("access-control-allow-origin")).toBe("*");
      expect((await b("/public/v1/issuer")).status).toBe(200);
      env.clock.advance(60);
      expect((await a("/public/v1/issuer")).status).toBe(200);
    },
  );
});

describe("issuer metadata", () => {
  test("served at /public/v1/issuer and /.well-known/coa-issuer.json, and 404 before it is published", async () => {
    const env = await makeEnv();
    const get = visitor(env);
    expect((await get("/.well-known/coa-issuer.json")).status).toBe(404);
    const doc = await publishIssuerMetadata(env);
    const wk = await get("/.well-known/coa-issuer.json");
    expect(wk.json).toEqual(doc);
    expect(wk.headers.get("access-control-allow-origin")).toBe("*");
    expect((await get("/public/v1/issuer")).json).toEqual(doc);
    const config = (await get("/public/v1/config")).json;
    expect(config).toEqual({
      chainId: 31337,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      rpc: [],
    });
  });

  test("prepare, send the admin call, activate: the new document is served and put in bundles", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const details = {
      name: "Demo Lab LLC",
      displayName: "Demo Lab",
      licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: "DSHS-123" }],
      accreditations: [{ standard: "ISO/IEC 17025:2017", body: "A2LA", certificate: "1234.01" }],
      registries: [
        {
          chainId: 31337,
          address: `0x${"11".repeat(20)}`,
          issuerId: 1,
          role: "records",
          fromBlock: 0,
        },
      ],
      contact: { email: "qa@demolab.example" },
    };
    const prepared = await admin.req("PUT", "/api/v1/settings/issuer-metadata", details);
    expect(prepared.status).toBe(200);
    const doc = prepared.json.document;
    expect(validateDocument(IssuerMetadataSchema, doc).ok).toBe(true);
    expect(doc).toMatchObject({
      domain: "verify.demolab.example",
      verifyBaseUrl: HOST,
      vrfKeys: [{ id: "k1", status: "active", alg: "bls12381-basic-v1" }],
      updatedAt: "2026-11-10T15:00:30Z",
    });
    expect(prepared.json.metadataHash).toBe(recordHash(doc));
    expect(prepared.json.metadataURI).toBe(`${HOST}/.well-known/coa-issuer.json`);
    const call = decodeFunctionData({ abi: coaRegistryAbi, data: prepared.json.transaction.data });
    expect(call).toEqual({
      functionName: "setIssuerMetadata",
      args: [1n, `0x${prepared.json.metadataHash}`, `${HOST}/.well-known/coa-issuer.json`],
    });
    expect(prepared.json.transaction.to).toBe(`0x${"11".repeat(20)}`);

    // Not served until activated.
    expect((await visitor(env)("/public/v1/issuer")).status).toBe(404);
    const state = await admin.get("/api/v1/settings/issuer-metadata");
    // The prepared document carries its admin call, so the console can show it again later.
    expect(state.json).toEqual({
      active: null,
      prepared: {
        metadataHash: prepared.json.metadataHash,
        document: doc,
        metadataURI: prepared.json.metadataURI,
        transaction: prepared.json.transaction,
      },
      onChain: null,
    });
    expect((await admin.post("/api/v1/settings/issuer-metadata/activate")).json).toEqual({
      metadataHash: prepared.json.metadataHash,
    });
    expect((await visitor(env)("/public/v1/issuer")).json).toEqual(doc);
    expect((await admin.post("/api/v1/settings/issuer-metadata/activate")).status).toBe(409);
  });

  test("without registries, the document lists the organization's own", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const prepared = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
      name: "Demo Lab LLC",
      licenses: [],
      accreditations: [],
      contact: { email: "qa@demolab.example" },
    });
    expect(prepared.status).toBe(200);
    expect(prepared.json.document.registries).toEqual([
      {
        chainId: 31337,
        address: `0x${"11".repeat(20)}`,
        issuerId: 1,
        role: "records",
        fromBlock: 0,
      },
    ]);
  });

  test("what the chain holds, as the worker last saw it, is shown beside the documents", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const onChain = {
      metadataHash: "ab".repeat(32),
      metadataURI: `${HOST}/.well-known/coa-issuer.json`,
      blockNumber: 12,
      txHash: `0x${"cd".repeat(32)}`,
    };
    await env.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { issuerMetadataOnChain: onChain } })
        .where(eq(organizations.id, env.orgId)),
    );
    expect((await admin.get("/api/v1/settings/issuer-metadata")).json.onChain).toEqual(onChain);
  });

  test("the service's signer: its address, whether the chain has authorized it, and the call", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    // Before the worker has run there is no signer to show.
    expect((await admin.get("/api/v1/settings/signer")).json).toEqual({
      address: null,
      onChain: null,
      transaction: null,
    });
    const address = `0x${"aa".repeat(20)}`;
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(signerBalances).values({
        orgId: env.orgId,
        chainId: 31337,
        address,
        balanceWei: "1",
        weekSpendWei: "0",
        checkedAt: env.clock.now(),
      }),
    );
    const s = (await admin.get("/api/v1/settings/signer")).json;
    expect(s.address).toBe(address);
    expect(s.onChain).toBeNull();
    expect(s.transaction.to).toBe(`0x${"11".repeat(20)}`);
    expect(decodeFunctionData({ abi: coaRegistryAbi, data: s.transaction.data })).toEqual({
      functionName: "setSigner",
      args: [1n, getAddress(address), 0, 0],
    });
    const seen = { address, validFrom: 1, validUntil: 0, blockNumber: 3, txHash: "0x01" };
    await env.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { signerOnChain: seen } })
        .where(eq(organizations.id, env.orgId)),
    );
    expect((await admin.get("/api/v1/settings/signer")).json.onChain).toEqual(seen);
  });

  test("the document must list the organization's own registry, and be valid", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const base = {
      name: "Lab",
      licenses: [],
      accreditations: [],
      contact: { email: "qa@lab.example" },
    };
    const elsewhere = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
      ...base,
      registries: [
        { chainId: 1, address: `0x${"11".repeat(20)}`, issuerId: 1, role: "records", fromBlock: 0 },
      ],
    });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.json.expected).toMatchObject({ chainId: 31337, issuerId: 1 });
    const invalid = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
      ...base,
      contact: { email: "" },
      registries: [
        {
          chainId: 31337,
          address: `0x${"11".repeat(20)}`,
          issuerId: 1,
          role: "records",
          fromBlock: 0,
        },
      ],
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json.issues.length).toBeGreaterThan(0);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    expect((await rx.req("PUT", "/api/v1/settings/issuer-metadata", base)).status).toBe(403);
  });
});

describe("a bale's proof", () => {
  /** An approved COA that lists one leaf, and a leaf it does not list; both in a recorded batch. */
  async function listed(recorded: boolean) {
    const env = await makeEnv();
    const agent = await keyClient(env, ["evidence:write", "read"]);
    const submit = async () => {
      const r = await agent.post("/api/v1/evidence", { kind: "raw-data", manifest: manifest() });
      expect(r.status).toBe(201);
      env.clock.advance(1);
      return r.json.leafHash as string;
    };
    const bale = await submit();
    const other = await submit();
    await evidenceBatch(env, [bale, other], recorded);
    const proof = { leaf: { bale: 7 }, path: [], root: "00".repeat(32) };
    await env.db.withOrg(env.orgId, (tx) =>
      tx.update(evidenceLeaves).set({ proof }).where(eq(evidenceLeaves.leafHash, bale)),
    );
    await publishIssuerMetadata(env);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({
        draft: coaDraft({ evidence: [{ leaf: bale, kind: "raw-data" }] }),
        file: pdf("bale"),
        intakeId: intake.intakeId,
      }),
    );
    const coaId = created.json.coaId as string;
    await pub.post(`/api/v1/coas/${coaId}/submit`);
    await ap.post(`/api/v1/coas/${coaId}/approve`);
    return { env, coaId, bale, other, proof };
  }

  test("the proof of a leaf the COA lists, in the file the verifier's bale page reads", async () => {
    const { env, coaId, bale, proof } = await listed(true);
    const r = await visitor(env)(`/public/v1/coas/${coaId.toLowerCase()}/evidence/${bale}`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ type: "bale-proof", v: 1, coaId, proof });
    expect(r.headers.get("cache-control")).toBe("private");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
  });

  test("a leaf the COA does not list, or no such COA or leaf: 404; the same for each", async () => {
    const { env, coaId, bale, other } = await listed(true);
    const get = visitor(env);
    for (const path of [
      `/public/v1/coas/${coaId}/evidence/${other}`, // the lab's, but not listed by this COA
      `/public/v1/coas/${coaId}/evidence/${"ab".repeat(32)}`,
      `/public/v1/coas/3N8KQ2T7VWXYZ0123456789ABC/evidence/${bale}`,
    ]) {
      const r = await get(path);
      expect(r.status, path).toBe(404);
    }
    expect((await get(`/public/v1/coas/${coaId}/evidence/not-a-hash`)).status).toBe(400);
  });

  test("while its batch's root is not on-chain, 409", async () => {
    const { env, coaId, bale } = await listed(false);
    expect((await visitor(env)(`/public/v1/coas/${coaId}/evidence/${bale}`)).status).toBe(409);
  });
});
