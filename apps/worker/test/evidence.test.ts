// Evidence batches on a local chain (spec 6.4, 9.3; plan P9.1): leaves submitted through the API
// wait for the interval, go into one RFC 6962 tree in the order they were made, and the root is
// recorded on-chain as an evidence root; each leaf's proof then verifies to it. No leaves, no
// batch; later leaves wait for the next interval; and a batch follows its root to finalized.
import { LocalKeySigner } from "@vcoa/chain";
import { EvidenceProofSchema, validateDocument, verifyEvidenceProof } from "@vcoa/core";
import { auditLog, evidenceBatches } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type Client, type Env, keyClient, makeEnv, manifest } from "../../api/test/helpers.ts";
import { AnchorWorker } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

let chain: LocalChain;
beforeAll(async () => {
  chain = await startChain();
}, 180_000);
afterAll(() => chain?.stop());

let labs = 0;
async function lab(): Promise<{ env: Env; agent: Client; worker: AnchorWorker; issuerId: number }> {
  const n = ++labs;
  const signer = LocalKeySigner.random();
  const { issuerId } = await chain.issuer(signer);
  const env = await makeEnv({
    org: { slug: `ev-lab-${n}`, chainId: chain.chainId, registry: chain.registry, issuerId },
  });
  const worker = new AnchorWorker({
    db: env.db,
    chains: new Map([[chain.chainId, chain.port]]),
    signerFor: async () => signer,
    now: env.clock.now,
    log: () => {},
  });
  return { env, agent: await keyClient(env, ["evidence:write", "read"]), worker, issuerId };
}

/** A few ticks a few seconds apart: enough to send, confirm, and finalize what is due. */
async function settle(env: Env, worker: AnchorWorker) {
  for (let i = 0; i < 4; i++) {
    env.clock.advance(5);
    await worker.tick();
  }
}

async function submit(agent: Client, tag: string) {
  const r = await agent.post("/api/v1/evidence", {
    kind: "raw-data",
    source: { instrument: `LC-${tag}` },
    manifest: manifest(),
  });
  expect(r.status).toBe(201);
  return r.json.leafHash as string;
}

test("one batch an interval: its root on-chain as an evidence root, and every proof verifies", async () => {
  chain.port.finalized = 0n;
  const { env, agent, worker, issuerId } = await lab();
  const first = [await submit(agent, "1"), await submit(agent, "2"), await submit(agent, "3")];

  await settle(env, worker);
  const batches = await env.db.withOrg(env.orgId, (tx) => tx.select().from(evidenceBatches));
  expect(batches).toHaveLength(1);
  expect(batches[0]).toMatchObject({ size: 3, state: "recorded" });
  const root = batches[0]?.root as string;

  // On-chain: a Recorded event of kind EvidenceRoot whose record hash is the root.
  const events = await chain.port.events(
    chain.registry,
    issuerId,
    0n,
    await chain.port.latestBlock(),
  );
  const recorded = events.find(
    (e) => e.name === "Recorded" && String(e.args["recordHash"]).replace(/^0x/, "") === root,
  );
  expect(recorded).toBeDefined();
  expect(Number(recorded?.args["kind"])).toBe(3);

  // Each leaf's proof: in the order the leaves were made, verifying to the root.
  for (const [index, leafHash] of first.entries()) {
    const r = await agent.get(`/api/v1/evidence/${leafHash}/proof`);
    expect(r.status).toBe(200);
    const proof = validateDocument(EvidenceProofSchema, r.json);
    expect(proof.ok).toBe(true);
    expect(r.json).toMatchObject({ leafHash, root, index, size: 3 });
    expect(verifyEvidenceProof(r.json)).toEqual({ ok: true });
    expect((await agent.get(`/api/v1/evidence/${leafHash}`)).json).toMatchObject({
      state: "recorded",
      batch: { root, size: 3, index },
    });
  }

  // A tampered manifest no longer verifies.
  const proof = (await agent.get(`/api/v1/evidence/${first[1]}/proof`)).json;
  proof.leaf.manifest[0].size += 1;
  expect(verifyEvidenceProof(proof).ok).toBe(false);

  const [entry] = await env.db.withOrg(env.orgId, (tx) =>
    tx.select().from(auditLog).where(eq(auditLog.action, "evidence.batch")),
  );
  expect(entry?.data).toEqual({ root, size: 3 });

  // Later leaves wait for the next interval; the first batch is untouched.
  const later = [await submit(agent, "4"), await submit(agent, "5")];
  await settle(env, worker);
  const waiting = await agent.get(`/api/v1/evidence/${later[0]}/proof`);
  expect(waiting.status).toBe(409);
  expect(waiting.json.state).toBe("waiting");
  env.clock.advance(600);
  await settle(env, worker);
  const after = await env.db.withOrg(env.orgId, (tx) => tx.select().from(evidenceBatches));
  expect(after.map((b) => b.size).sort()).toEqual([2, 3]);
  for (const h of later) {
    const r = await agent.get(`/api/v1/evidence/${h}/proof`);
    expect(r.status).toBe(200);
    expect(r.json.size).toBe(2);
    expect(verifyEvidenceProof(r.json)).toEqual({ ok: true });
  }

  // An interval with nothing waiting makes no batch.
  env.clock.advance(600);
  await settle(env, worker);
  expect(await env.db.withOrg(env.orgId, (tx) => tx.select().from(evidenceBatches))).toHaveLength(
    2,
  );

  // Finality reaches the batches with their roots.
  chain.port.finalized = undefined;
  await settle(env, worker);
  const final = await env.db.withOrg(env.orgId, (tx) => tx.select().from(evidenceBatches));
  expect(final.every((b) => b.state === "finalized")).toBe(true);
  expect((await agent.get(`/api/v1/evidence/${first[0]}`)).json.state).toBe("finalized");
});

test("a closed batch waits for its root: the proof is refused until the root is recorded", async () => {
  chain.port.finalized = 0n;
  const { env, agent, worker } = await lab();
  const leafHash = await submit(agent, "x");
  // The node refuses the transaction: the batch is closed, its root queued, nothing on-chain.
  chain.port.failSends = 1;
  env.clock.advance(5);
  await worker.tick();
  const r = await agent.get(`/api/v1/evidence/${leafHash}/proof`);
  expect(r.status).toBe(409);
  expect(r.json.state).toBe("batched");
  chain.port.failSends = 0;
  env.clock.advance(120);
  await settle(env, worker);
  expect((await agent.get(`/api/v1/evidence/${leafHash}/proof`)).status).toBe(200);
});
