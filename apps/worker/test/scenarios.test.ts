// End to end (plan P4.10): the API over HTTP, the worker, a local chain, and the real coa-verify
// command, through scenarios S1, S2, S5, S6, and S8 (spec 4), and with failures injected: the
// chain unreachable then restored, a duplicate submission, one bad operation in a batch, and the
// worker killed mid-batch and restarted. Each COA ends with the verdict a reader would get.
import { LocalKeySigner, type Signer, signerAccount } from "@vcoa/chain";
import { runCli } from "@vcoa/cli";
import { ZERO_HASH } from "@vcoa/core";
import { alerts, chainOps, enqueueChainOp } from "@vcoa/db";
import { createWalletClient, type Hex, http } from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type Client,
  coaDraft,
  coaFlow,
  coaForm,
  type Env,
  intakeBody,
  makeEnv,
  pdf,
  sha256,
  signedIn,
} from "../../api/test/helpers.ts";
import { AnchorWorker, type ChainPort, queueReattestation } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

let chain: LocalChain;
beforeAll(async () => {
  chain = await startChain();
}, 120_000);
afterAll(() => chain?.stop());

let labs = 0;

/** A lab on the local chain: issuer, published metadata, signer, API, and worker. */
async function lab() {
  const n = ++labs;
  let signer: Signer = LocalKeySigner.random();
  const { issuerId, admin, adminSigner } = await chain.issuer(signer as LocalKeySigner);
  const host = `verify.lab${n}.example`;
  const env: Env = await makeEnv({
    org: {
      slug: `lab-${n}`,
      chainId: chain.chainId,
      registry: chain.registry,
      issuerId,
      domain: host,
      verifyBaseUrl: `https://${host}`,
    },
  });
  // Spec 6.5: the admin prepares the document in the console and sends the call from their wallet.
  const adminUser = await signedIn(env, `admin@lab${n}.example`, ["admin"]);
  const prepared = await adminUser.req("PUT", "/api/v1/settings/issuer-metadata", {
    name: `Lab ${n} LLC`,
    licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: `DSHS-${n}` }],
    accreditations: [],
    registries: [
      { chainId: chain.chainId, address: chain.registry, issuerId, role: "records", fromBlock: 0 },
    ],
    contact: { email: `qa@lab${n}.example` },
  });
  if (prepared.status !== 200) throw new Error(JSON.stringify(prepared.json));
  const wallet = createWalletClient({
    account: signerAccount(adminSigner),
    chain: chain.chain,
    transport: http(chain.rpc),
  });
  await chain.pub.waitForTransactionReceipt({
    hash: await wallet.sendTransaction({
      to: prepared.json.transaction.to as Hex,
      data: prepared.json.transaction.data as Hex,
    }),
  });
  await adminUser.post("/api/v1/settings/issuer-metadata/activate");

  const state = { down: false };
  // The chain as the worker sees it; `down` makes every call fail, as when the RPC is unreachable.
  const port = new Proxy(chain.port, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        if (state.down) return Promise.reject(new Error("injected: the chain is unreachable"));
        return v.apply(target, args);
      };
    },
  }) as ChainPort;
  const logs: string[] = [];
  const newWorker = () =>
    new AnchorWorker({
      db: env.db,
      chains: new Map([[chain.chainId, port]]),
      signerFor: async () => signer,
      now: env.clock.now,
      log: (level, msg, data) => logs.push(`${level} ${msg} ${JSON.stringify(data ?? {})}`),
    });
  let worker = newWorker();
  /** Let the batch window pass, then tick until the outbox is idle. */
  const settle = async (ticks = 4) => {
    env.clock.advance(5);
    for (let i = 0; i < ticks; i++) await worker.tick();
  };

  const files = new Map<string, Uint8Array>();
  const verify = async (target: string, extra: string[] = []) => {
    let out = "";
    const code = await runCli([target, "--rpc", chain.rpc, "--single-rpc", "--json", ...extra], {
      out: (t) => {
        out += t;
      },
      err: () => {},
      fetch: async (url) => {
        const r = await env.app.request(url);
        return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
      },
      readFile: async (path) => {
        const f = files.get(path);
        if (f === undefined) throw new Error(`no file ${path}`);
        return f;
      },
      now: () => Math.floor(env.clock.now().getTime() / 1000),
    });
    const json = JSON.parse(out) as {
      verdict: string;
      status?: { recordedAt: number };
      history?: { recordHash: string; status: string; kind?: string }[];
      core?: { id: string; outcome: string }[];
      extended?: { id: string; outcome: string }[];
    };
    return { code, ...json };
  };
  const link = (coaId: string) => `https://${host}/v/${coaId}`;
  const recordedTimes = async (h: string) =>
    (
      await chain.port.events(chain.registry, issuerId, 0n, await chain.port.latestBlock(), h)
    ).filter((e) => e.name === "Recorded").length;
  return {
    n,
    env,
    issuerId,
    admin,
    state,
    logs,
    settle,
    verify,
    link,
    files,
    recordedTimes,
    signer: () => signer,
    setSigner: (s: Signer) => {
      signer = s;
    },
    restartWorker: () => {
      worker = newWorker();
    },
    tick: () => worker.tick(),
  };
}

const coaRow = async (pub: Client, coaId: string) => (await pub.get(`/api/v1/coas/${coaId}`)).json;

describe("scenarios", () => {
  test("S1 intake and S2 publish: PENDING until recorded, then VALID by link and by file", async () => {
    const l = await lab();
    const { rx, pub, intake, coaId, file } = await coaFlow(l.env, "approved");
    // Approved but not yet on-chain: the lab's API reports it is being recorded.
    expect((await l.verify(l.link(coaId))).verdict).toBe("PENDING");
    await l.settle();
    const i = (await rx.get(`/api/v1/intakes/${intake.intakeId}`)).json;
    expect(i.state).toBe("recorded");
    expect(i.chain).toEqual([expect.objectContaining({ op: "record", state: "confirmed" })]);
    expect((await coaRow(pub, coaId)).state).toBe("recorded");

    const r = await l.verify(l.link(coaId));
    expect(r.verdict).toBe("VALID");
    expect(r.code).toBe(0);
    // Entered together, yet the worker records the intake in an earlier transaction than its COA,
    // so a reader sees the intake committed before the result.
    const check = (id: string) =>
      [...(r.core ?? []), ...(r.extended ?? [])].find((c) => c.id === id);
    expect(check("intake.timing")?.outcome).toBe("pass");
    // Batch history: the intake and the COA, both under the same reference.
    expect(r.history?.map((h) => h.status).sort()).toEqual(["active", "active"]);

    l.files.set("coa.pdf", file);
    const byFile = await l.verify("coa.pdf", ["--base-url", `https://verify.lab${l.n}.example`]);
    expect(byFile.verdict).toBe("VALID");
    const altered = new Uint8Array(file);
    altered[altered.length - 2] = 0x21;
    l.files.set("altered.pdf", altered);
    expect(
      (await l.verify("altered.pdf", ["--base-url", `https://verify.lab${l.n}.example`])).verdict,
    ).toBe("NOT_FOUND");
  });

  test("S5 correction: the old COA verifies as superseded, the new one as valid", async () => {
    const l = await lab();
    const { pub, ap, coaId } = await coaFlow(l.env, "approved");
    await l.settle();
    const started = await ap.post(`/api/v1/coas/${coaId}/supersede`, {
      reasonCode: "minor-correction",
      reason: "Sample name misspelt",
    });
    const next: string = started.json.coaId;
    const corrected = pdf("corrected");
    const draft = coaDraft();
    draft.sample.name = "Hemp Gummies 25 mg";
    await pub.patch(`/api/v1/coas/${next}`, coaForm({ draft, file: corrected }));
    await pub.post(`/api/v1/coas/${next}/submit`);
    expect((await ap.post(`/api/v1/coas/${next}/approve`)).status).toBe(200);
    await l.settle();
    expect((await l.verify(l.link(coaId))).verdict).toBe("VALID_SUPERSEDED");
    expect((await l.verify(l.link(next))).verdict).toBe("VALID");
    expect((await coaRow(pub, next)).state).toBe("recorded");
  });

  test("S6 withdrawal: a revoked COA verifies as revoked", async () => {
    const l = await lab();
    const { ap, coaId } = await coaFlow(l.env, "approved");
    await l.settle();
    expect(
      (
        await ap.post(`/api/v1/coas/${coaId}/revoke`, {
          reasonCode: 2,
          reason: "Sample data invalid",
        })
      ).status,
    ).toBe(200);
    await l.settle();
    const r = await l.verify(l.link(coaId));
    expect(r.verdict).toBe("REVOKED");
    expect(r.code).toBe(11);
  });

  test("S8 key compromise: records after the invalidation are void until a new key re-attests them", async () => {
    const l = await lab();
    const before = await coaFlow(l.env, "approved", "a");
    await l.settle();
    const t0 = (await chain.pub.getBlock()).timestamp;
    await chain.call("evm_increaseTime", [100]);
    await chain.mine();
    const after = await coaFlow(l.env, "approved", "b");
    await l.settle();
    expect((await l.verify(l.link(after.coaId))).verdict).toBe("VALID");

    // The key is found to be compromised from a time between the two COAs.
    await l.admin.invalidateSigner(l.issuerId, l.signer().address, Number(t0) + 50);
    expect((await l.verify(l.link(before.coaId))).verdict).toBe("VALID");
    expect((await l.verify(l.link(after.coaId))).verdict).toBe("INVALID");

    // A new key, authorized by the admin; the genuine records it covered are re-attested.
    const fresh = LocalKeySigner.random();
    await chain.fund(fresh.address);
    await l.admin.setSigner(l.issuerId, fresh.address);
    l.setSigner(fresh);
    const coa = await coaRow(after.pub, after.coaId);
    await queueReattestation(
      l.env.db,
      l.env.orgId,
      [after.intake.recordHash, coa.recordHash],
      "operator",
      l.env.clock.now(),
    );
    await l.settle();
    const r = await l.verify(l.link(after.coaId));
    expect(r.verdict).toBe("VALID");
    const kinds = (await l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(alerts))).map(
      (a) => a.kind,
    );
    expect(kinds).toContain("signer-invalidated");
  });
});

describe("failure injection", () => {
  test("the chain unreachable, then restored: nothing lost", async () => {
    const l = await lab();
    l.state.down = true;
    const { pub, coaId } = await coaFlow(l.env, "approved");
    await l.settle(); // every tick fails; the API keeps working
    expect((await coaRow(pub, coaId)).state).toBe("approved");
    expect(l.logs.some((x) => x.includes("chain is unreachable"))).toBe(true);
    l.state.down = false;
    await l.settle();
    expect((await coaRow(pub, coaId)).state).toBe("recorded");
    expect((await l.verify(l.link(coaId))).verdict).toBe("VALID");
  });

  test("a duplicate submission is recorded once", async () => {
    const l = await lab();
    const rx = await signedIn(l.env, "rx@dup.example", ["receiver"]);
    const key = { "Idempotency-Key": "lims-batch-42" };
    const first = await rx.post("/api/v1/intakes", intakeBody(), key);
    const again = await rx.post("/api/v1/intakes", intakeBody(), key);
    expect(again.json.intakeId).toBe(first.json.intakeId);
    const { ap, coaId } = await coaFlow(l.env, "approved", "dup");
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(409);
    await l.settle();
    expect(await l.recordedTimes(first.json.recordHash)).toBe(1);
    const ops = await l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(chainOps));
    expect(ops.filter((o) => o.recordHash === first.json.recordHash)).toHaveLength(1);
  });

  test("one bad operation in a batch fails alone; the COAs around it are recorded", async () => {
    const l = await lab();
    const a = await coaFlow(l.env, "approved", "x");
    // An operation the registry will refuse, queued between good ones (as a bug might).
    const bad = sha256(pdf("bad"));
    await l.env.db.withOrg(l.env.orgId, (tx) =>
      enqueueChainOp(
        tx,
        l.env.orgId,
        {
          op: "record",
          recordHash: bad,
          payload: {
            kind: 2,
            purpose: 1,
            batchRef: ZERO_HASH,
            fileHash: bad,
            supersedes: sha256(pdf("nothing")),
          },
        },
        l.env.clock.now(),
      ),
    );
    const b = await coaFlow(l.env, "approved", "y");
    await l.settle();
    expect((await l.verify(l.link(a.coaId))).verdict).toBe("VALID");
    expect((await l.verify(l.link(b.coaId))).verdict).toBe("VALID");
    const failed = (await l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(chainOps))).filter(
      (o) => o.state === "failed",
    );
    expect(failed.map((o) => [o.recordHash, o.error])).toEqual([[bad, "InvalidSupersedes"]]);
  });

  test("the worker killed mid-batch and restarted: nothing lost, nothing recorded twice", async () => {
    const l = await lab();
    const { pub, coaId, intake } = await coaFlow(l.env, "approved");
    l.env.clock.advance(5);
    await l.tick(); // signs, stores, broadcasts; the chain mines it
    l.restartWorker(); // the process dies before it sees the receipt
    await l.settle();
    expect((await coaRow(pub, coaId)).state).toBe("recorded");
    const coa = await coaRow(pub, coaId);
    expect(await l.recordedTimes(intake.recordHash)).toBe(1);
    expect(await l.recordedTimes(coa.recordHash)).toBe(1);
    expect((await l.verify(l.link(coaId))).verdict).toBe("VALID");
  });
});
