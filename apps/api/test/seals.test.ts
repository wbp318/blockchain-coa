// Seals in the API (spec 8.5, 9.2; plan P8.6): the issuer document names the lab's sealer; the
// public endpoints publish each recorded seal with its ordered logs; and a record's bundle carries
// a proof that its Recorded log is in a seal. The worker makes and records seals (apps/worker);
// here they are stored as it stores them.
import {
  CoaBundleSchema,
  encodeRegistryLog,
  hashLeaf,
  type Log,
  MerkleTree,
  recordHash,
  sealLeafHash,
  sealRoot,
  validateDocument,
  verifyInclusion,
  ZERO_HASH,
} from "@vcoa/core";
import { chainRecords, sealLeaves, seals, setSealer } from "@vcoa/db";
import { describe, expect, test } from "vitest";
import { coaFlow, type Env, makeEnv, publishIssuerMetadata, signedIn } from "./helpers.ts";

const HOST = "https://verify.demolab.example";
const SEALER = { chainId: 1, registry: `0x${"22".repeat(20)}`, issuerId: 9 };
const ISSUER = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));

const get = async (env: Env, path: string) => {
  const r = await env.app.request(`${HOST}${path}`);
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
};

/** A seal over these logs, stored as the worker stores it. */
async function storeSeal(env: Env, logs: Log[], state: string, txHash: string | null) {
  const seal = {
    type: "seal",
    v: 1,
    issuer: ISSUER,
    fromBlock: logs[0]?.blockNumber ?? 0,
    toBlock: logs.at(-1)?.blockNumber ?? 0,
    count: logs.length,
    root: sealRoot(logs),
  };
  const sealHash = recordHash(seal);
  await env.db.withOrg(env.orgId, async (tx) => {
    await tx.insert(seals).values({
      orgId: env.orgId,
      sealHash,
      document: seal,
      fromBlock: seal.fromBlock,
      toBlock: seal.toBlock,
      chainId: SEALER.chainId,
      txHash,
      state,
      createdAt: env.clock.now(),
      ...(txHash ? { blockNumber: 500, recordedAt: env.clock.now() } : {}),
    });
    await tx
      .insert(sealLeaves)
      .values(logs.map((log, leafIndex) => ({ orgId: env.orgId, sealHash, leafIndex, log })));
  });
  return { seal, sealHash };
}

const recorded = (h: string, blockNumber: number, logIndex = 0): Log =>
  encodeRegistryLog(
    {
      name: "Recorded",
      issuerId: ISSUER.issuerId,
      recordHash: h,
      batchRef: ZERO_HASH,
      kind: 1,
      purpose: 1,
      fileHash: ZERO_HASH,
      supersedes: ZERO_HASH,
      signer: `0x${"33".repeat(20)}`,
    },
    { blockNumber, logIndex, blockTimestamp: 1_794_000_000 + blockNumber },
  );

describe("seals in the API", () => {
  test("an issuer that does not seal has no seals to publish", async () => {
    const env = await makeEnv();
    expect((await get(env, "/public/v1/seals")).status).toBe(404);
  });

  test("the issuer document names the lab's sealer with role seal", async () => {
    const env = await makeEnv();
    await setSealer(env.db, env.orgId, { ...SEALER, fromBlock: 1 });
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const r = await admin.req("PUT", "/api/v1/settings/issuer-metadata", {
      name: "Demo Lab LLC",
      licenses: [],
      accreditations: [],
      contact: { email: "qa@demolab.example" },
    });
    const entry = (i: typeof ISSUER, role: string) => ({
      chainId: i.chainId,
      address: i.registry,
      issuerId: i.issuerId,
      role,
      fromBlock: 0,
    });
    expect(r.json.document.registries).toEqual([entry(ISSUER, "records"), entry(SEALER, "seal")]);
  });

  test("recorded seals are published with their ordered logs; queued ones are not", async () => {
    const env = await makeEnv();
    await setSealer(env.db, env.orgId, { ...SEALER, fromBlock: 1 });
    const logs = [recorded("aa".repeat(32), 10), recorded("bb".repeat(32), 11, 2)];
    const done = await storeSeal(env, logs, "finalized", `0x${"77".repeat(32)}`);
    const waiting = await storeSeal(env, [recorded("cc".repeat(32), 12)], "queued", null);

    const list = await get(env, "/public/v1/seals");
    expect(list.status).toBe(200);
    expect(list.json["sealer"]).toEqual(SEALER);
    expect(list.json["seals"]).toEqual([
      {
        sealHash: done.sealHash,
        seal: done.seal,
        txHash: `0x${"77".repeat(32)}`,
        recordedAt: expect.any(String),
        final: true,
      },
    ]);
    const one = await get(env, `/public/v1/seals/${done.sealHash}`);
    expect(one.json["logs"]).toEqual(logs);
    expect(one.json["anchor"]).toEqual({ ...SEALER, txHash: `0x${"77".repeat(32)}` });
    expect((await get(env, `/public/v1/seals/${waiting.sealHash}`)).status).toBe(404);
    expect((await get(env, "/public/v1/seals/not-a-hash")).status).toBe(400);
  });

  test("a recorded COA's bundle carries a proof that its Recorded log is in the seal", async () => {
    const env = await makeEnv();
    await setSealer(env.db, env.orgId, { ...SEALER, fromBlock: 1 });
    const { coaId } = await coaFlow(env, "approved");
    await publishIssuerMetadata(env);
    const h = (await get(env, `/public/v1/coas/${coaId}`)).json["recordHash"] as string;
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(chainRecords).values({
        orgId: env.orgId,
        recordHash: h,
        kind: 2,
        txHash: `0x${"44".repeat(32)}`,
        blockNumber: 11,
        blockHash: `0x${"55".repeat(32)}`,
        recordedAt: env.clock.now(),
        effective: 1,
        updatedAt: env.clock.now(),
      }),
    );
    const logs = [recorded("aa".repeat(32), 10), recorded(h, 11), recorded("bb".repeat(32), 12)];
    const { seal } = await storeSeal(env, logs, "recorded", `0x${"77".repeat(32)}`);

    const bundle = (await get(env, `/public/v1/coas/${coaId}`)).json;
    expect(validateDocument(CoaBundleSchema, bundle).ok).toBe(true);
    const [proof] = bundle["seals"] as {
      seal: unknown;
      log: Log;
      index: number;
      path: string[];
      anchor: unknown;
    }[];
    expect(proof?.seal).toEqual(seal);
    expect(proof?.index).toBe(1);
    expect(proof?.log).toEqual(logs[1]);
    expect(proof?.anchor).toEqual({ ...SEALER, txHash: `0x${"77".repeat(32)}` });
    const tree = new MerkleTree(logs.map((l) => bytes(sealLeafHash(l))));
    expect(
      verifyInclusion(
        hashLeaf(bytes(sealLeafHash(proof?.log as Log))),
        proof?.index as number,
        seal.count,
        (proof?.path ?? []).map(bytes),
        tree.root,
      ),
    ).toBe(true);
  });
});
