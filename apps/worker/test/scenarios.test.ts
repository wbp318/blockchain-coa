// End to end (plan P4.10): the API over HTTP, the worker, a local chain, and the real coa-verify
// command, through scenarios S1, S2, S5, S6, and S8 (spec 4), and with failures injected: the
// chain unreachable then restored, a duplicate submission, one bad operation in a batch, and the
// worker killed mid-batch and restarted. Each COA ends with the verdict a reader would get. And
// the batch reference's threats (plan P7.4): T6, a lab hiding a retest, and T15, what the chain
// gives away. And the Ethereum seal (plan P8.6), on a second local chain, and replay (plan P9.7):
// a COA verified from the seals alone, the records chain never read. And S7, the audit (plan
// P9.5): the lab agent's evidence, the hourly checkpoint, and coa-verify audit --files.
import { mkdtempSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentApi, Notarizer } from "@vcoa/agent";
import {
  coaRegistryAbi,
  LocalKeySigner,
  MultiEndpointReader,
  type Signer,
  signerAccount,
} from "@vcoa/chain";
import { runCli } from "@vcoa/cli";
import {
  generateVrfKey,
  normalizeTrackingId,
  signBatchRef,
  type Tracking,
  ZERO_HASH,
} from "@vcoa/core";
import {
  alerts,
  auditLog,
  chainOps,
  type Database,
  enqueueChainOp,
  evidenceBatches,
  moveRecordsChain,
  openDatabase,
  organizations,
  sealLeaves,
  seals,
  setSealer,
} from "@vcoa/db";
import { eq, sql } from "drizzle-orm";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionData,
  getAddress,
  type Hex,
  http,
  type PublicClient,
} from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type Client,
  coaDraft,
  coaFlow,
  coaForm,
  type Env,
  intakeBody,
  keyClient,
  makeEnv,
  pdf,
  sha256,
  signedIn,
} from "../../api/test/helpers.ts";
import {
  AnchorWorker,
  type ChainPort,
  minimumGasLimit,
  PORTAL_ABI,
  planForcedInclusion,
  queueReattestation,
  queueRedo,
  reconcile,
  sendForcedInclusion,
  voidReport,
  type WorkerOrg,
} from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

const SEAL_CHAIN_ID = 31338;
let chain: LocalChain;
let sealChain: LocalChain;
beforeAll(async () => {
  [chain, sealChain] = await Promise.all([startChain(), startChain({ chainId: SEAL_CHAIN_ID })]);
  sealChain.port.finalized = undefined;
}, 180_000);
afterAll(() => {
  chain?.stop();
  sealChain?.stop();
});

let labs = 0;

/**
 * A lab on the local chain: issuer, published metadata, signer, API, and worker; with `seal`, its
 * own issuer on the seal chain too, the same signer authorized there (spec 8.5, 10.2).
 */
async function lab(opts: { seal?: boolean; more?: [number, ChainPort][] } = {}) {
  const n = ++labs;
  let signer: Signer = LocalKeySigner.random();
  const { issuerId, admin, adminSigner } = await chain.issuer(signer as LocalKeySigner);
  const sealIssuerId = opts.seal ? (await sealChain.issuer(signer)).issuerId : undefined;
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
  if (sealIssuerId !== undefined) {
    const registered = (
      await chain.port.events(chain.registry, issuerId, 0n, await chain.port.latestBlock())
    ).find((e) => e.name === "IssuerRegistered");
    await setSealer(env.db, env.orgId, {
      chainId: SEAL_CHAIN_ID,
      registry: sealChain.registry,
      issuerId: sealIssuerId,
      fromBlock: Number(registered?.blockNumber),
    });
  }
  // Spec 6.5: the admin prepares the document in the console and sends the call from their wallet.
  const adminUser = await signedIn(env, `admin@lab${n}.example`, ["admin"]);
  const prepared = await adminUser.req("PUT", "/api/v1/settings/issuer-metadata", {
    name: `Lab ${n} LLC`,
    licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: `DSHS-${n}` }],
    accreditations: [],
    registries: [
      { chainId: chain.chainId, address: chain.registry, issuerId, role: "records", fromBlock: 0 },
      ...(sealIssuerId === undefined
        ? []
        : [
            {
              chainId: SEAL_CHAIN_ID,
              address: sealChain.registry,
              issuerId: sealIssuerId,
              role: "seal",
              fromBlock: 0,
            },
          ]),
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

  // `down`: the chain is unreachable; `apiDown`: the lab's server is off, for readers.
  const state = { down: false, apiDown: false };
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
      chains: new Map([
        [chain.chainId, port],
        [SEAL_CHAIN_ID, sealChain.port],
        ...(opts.more ?? []),
      ]),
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
  const verify = async (target: string, extra: string[] = [], rpc = ["--rpc", chain.rpc]) => {
    let out = "";
    const code = await runCli([target, ...rpc, "--single-rpc", "--json", ...extra], {
      out: (t) => {
        out += t;
      },
      err: () => {},
      fetch: async (url) => {
        if (state.apiDown) throw new Error("injected: the lab's server is off");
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
      history?: { recordHash: string; status: string; kind?: number }[];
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
  /** The issuer admin sends a call the console prepared, from their own wallet. */
  const sendFromAdmin = async (call: { to: string; data: string }) =>
    chain.pub.waitForTransactionReceipt({
      hash: await wallet.sendTransaction({ to: call.to as Hex, data: call.data as Hex }),
    });
  return {
    n,
    env,
    host,
    issuerId,
    admin,
    adminUser,
    sendFromAdmin,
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

  // T9: a misused key is invalidated from a chosen time and the genuine records re-attested.
  // T21: the lab's admin voids the operator's signer from a chosen moment.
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

describe("S7: the audit (plan P9.5)", () => {
  test("an auditor's package: bundles, raw-data evidence, and the audit log check against the chain; a changed raw file is named", async () => {
    const l = await lab();
    const now = () => l.env.clock.t;

    // The instrument PC: a run of raw data, still for twenty minutes, notarized by the agent.
    const data = mkdtempSync(join(tmpdir(), "vcoa-s7-data-"));
    await mkdir(join(data, "run-42"));
    await writeFile(join(data, "run-42", "data.raw"), "absorbance 0.4212 0.4209 0.4215\n");
    await writeFile(join(data, "run-42", "sequence.csv"), "vial,sample\n1,S-0001\n");
    const still = (now() - 20 * 60_000) / 1000;
    for (const f of ["run-42/data.raw", "run-42/sequence.csv", "run-42", ""]) {
      await utimes(join(data, f), still, still);
    }
    const key = (await keyClient(l.env, ["evidence:write"])).bearer as string;
    const agent = new Notarizer({
      dir: data,
      stateDir: mkdtempSync(join(tmpdir(), "vcoa-s7-state-")),
      api: new AgentApi({
        base: "https://api.lab.example",
        key,
        fetch: (async (u: string | URL | Request, i?: RequestInit) =>
          l.env.app.request(String(u), i)) as typeof fetch,
      }),
      kind: "raw-data",
      instrument: "LC-7",
      host: "INST-PC-07",
      software: "coa-agent/test",
      settleSeconds: 600,
      now,
      log: () => {},
    });
    const [notarized] = (await agent.pass()).notarized;
    const leaf = notarized?.leafHash as string;
    // Ten minutes on, the worker batches it and records the root.
    l.env.clock.advance(600);
    await l.settle();
    await l.settle();

    // The COA names the leaf, and is approved and recorded.
    const rx = await signedIn(l.env, "rx-s7@lab.example", ["receiver"]);
    const pub = await signedIn(l.env, "pub-s7@lab.example", ["publisher"]);
    const ap = await signedIn(l.env, "ap-s7@lab.example", ["approver"]);
    const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({
        draft: coaDraft({ evidence: [{ leaf, kind: "raw-data", label: "LC-7, run-42" }] }),
        file: pdf("s7"),
        intakeId: intake.intakeId,
      }),
    );
    expect(created.json.ready).toBe(true);
    const coaId = created.json.coaId as string;
    await pub.post(`/api/v1/coas/${coaId}/submit`);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(200);
    await l.settle();
    await l.settle();
    // An hour on, the checkpoint seals the log so far; its batch's root is recorded.
    l.env.clock.advance(3600);
    await l.settle();
    await l.settle();

    // The auditor builds the package in the console.
    const auditor = await signedIn(l.env, "aud-s7@lab.example", ["auditor"]);
    const res = await l.env.app.request("/api/v1/audit-packages", {
      method: "POST",
      headers: {
        cookie: auditor.cookie as string,
        "x-vcoa-csrf": "1",
        "content-type": "application/json",
      },
      body: JSON.stringify({ coaId }),
    });
    expect(res.status).toBe(200);
    l.files.set("package.zip", new Uint8Array(await res.arrayBuffer()));

    // One command, against the chain alone, the issuer resolved from the package's domain.
    type Audit = {
      code: number;
      verdict: string;
      coas: { coaId: string; outcome: string; result: { verdict: string } }[];
      intakes: { outcome: string }[];
      evidence: { leafHash: string; kind: string; outcome: string; recordedAt: string }[];
      auditLog: { outcome: string; checkpoint?: string }[];
      files: { leafHash: string; outcome: string; problems: { path: string; problem: string }[] }[];
    };
    const audit = async () =>
      (await l.verify("audit", ["package.zip", "--files", data])) as unknown as Audit;
    const r = await audit();
    expect(r.verdict).toBe("VALID");
    expect(r.code).toBe(0);
    expect(r.coas).toMatchObject([{ coaId, outcome: "pass", result: { verdict: "VALID" } }]);
    expect(r.intakes).toMatchObject([{ outcome: "pass" }]);
    expect(r.evidence.find((e) => e.leafHash === leaf)).toMatchObject({
      kind: "raw-data",
      outcome: "pass",
    });
    expect(r.evidence.some((e) => e.kind === "audit-log" && e.outcome === "pass")).toBe(true);
    expect(r.auditLog.length).toBeGreaterThan(0);
    expect(r.auditLog.every((a) => a.outcome === "pass" && a.checkpoint !== undefined)).toBe(true);
    expect(r.files).toMatchObject([{ leafHash: leaf, outcome: "pass", problems: [] }]);

    // T8: the raw data changed after it was notarized, and the auditor's re-hash names the file.
    await writeFile(join(data, "run-42", "data.raw"), "absorbance 0.5212 0.4209 0.4215\n");
    const after = await audit();
    expect(after.verdict).toBe("INVALID");
    expect(after.code).toBe(20);
    expect(after.files).toMatchObject([
      {
        leafHash: leaf,
        outcome: "fail",
        problems: [{ path: "run-42/data.raw", problem: "content differs" }],
      },
    ]);
  });
});

describe("failure injection", () => {
  // T13: issuance never waits on the chain; the queue records everything once it is back.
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

describe("threats T6 and T15: the batch reference (plan P7.4)", () => {
  const lot = (id: string): Tracking => ({ scheme: "lot", jurisdiction: "US-TX", id });
  const KIND_INTAKE = 1; // 7.2 Kind
  const KIND_COA = 2;
  const bytes32 = (h: string) => `0x${h}` as Hex;
  const onChain = (issuerId: number, ref: string) =>
    chain.pub.readContract({
      address: chain.registry as Hex,
      abi: coaRegistryAbi,
      functionName: "batchRecordCount",
      args: [BigInt(issuerId), bytes32(ref)],
    });

  test("T6: every sample of a batch gets one reference, however it is typed and across a key rotation", async () => {
    const l = await lab();
    const rx = await signedIn(l.env, "rx-t6@lab.example", ["receiver"]);
    const intake = async (id: string, labSampleId: string) => {
      const r = await rx.post(
        "/api/v1/intakes",
        intakeBody({}, { labSampleId, tracking: lot(id) }),
      );
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json as { batchRef: string };
    };
    const a = await intake("HEMP-9|LOT-77", "S-77-A");
    // The same lot, typed another way: normalization (6.3) gives the same tracking key.
    const b = await intake("hemp 9 | lot 77", "S-77-B");
    const other = await intake("HEMP-9|LOT-78", "S-78-A");
    expect(b.batchRef).toBe(a.batchRef);
    expect(other.batchRef).not.toBe(a.batchRef);

    // The lab replaces its key and publishes it from the admin's wallet; the worker sees it.
    const rotated = await l.adminUser.post("/api/v1/settings/vrf-keys/rotate");
    expect(rotated.status, JSON.stringify(rotated.json)).toBe(200);
    await l.sendFromAdmin(rotated.json.prepared.transaction);
    await l.settle();
    const keys = (await l.adminUser.get("/api/v1/settings/vrf-keys")).json.keys as {
      keyId: string;
      status: string;
    }[];
    expect(keys.find((k) => k.keyId === rotated.json.keyId)?.status).toBe("active");
    // A later sample of the batch, under the new key, still joins the same history.
    const c = await intake("HEMP-9|LOT-77", "S-77-C");
    expect(c.batchRef).toBe(a.batchRef);

    await l.settle();
    expect(await onChain(l.issuerId, a.batchRef)).toBe(3n);
    expect(await onChain(l.issuerId, other.batchRef)).toBe(1n);
  });

  test("T6: a COA holder lists the whole batch from the chain alone, and the counts match", async () => {
    const l = await lab();
    // Two samples of one batch, a COA for each, and a correction of the first: 2 intakes, 3 COAs.
    const first = await coaFlow(l.env, "approved", "t6a");
    const second = await coaFlow(l.env, "approved", "t6b");
    await l.settle();
    const started = await first.ap.post(`/api/v1/coas/${first.coaId}/supersede`, {
      reasonCode: "minor-correction",
      reason: "Sample name misspelt",
    });
    const third: string = started.json.coaId;
    const draft = coaDraft();
    draft.sample.name = "Hemp Gummies 25 mg";
    await first.pub.patch(`/api/v1/coas/${third}`, coaForm({ draft, file: pdf("t6c") }));
    await first.pub.post(`/api/v1/coas/${third}/submit`);
    expect((await first.ap.post(`/api/v1/coas/${third}/approve`)).status).toBe(200);
    await l.settle();

    // The reader saved the second COA's bundle; then the lab's server goes off.
    const saved = await l.env.app.request(`https://${l.host}/public/v1/coas/${second.coaId}`);
    expect(saved.status).toBe(200);
    l.files.set("saved-bundle.json", new Uint8Array(await saved.arrayBuffer()));
    l.state.apiDown = true;
    const pinned = [
      "--chain",
      String(chain.chainId),
      "--registry",
      chain.registry.toLowerCase(),
      "--issuer",
      String(l.issuerId),
    ];
    const r = await l.verify("saved-bundle.json", pinned);
    expect(r.verdict).toBe("VALID");
    const check = (id: string) => r.extended?.find((c) => c.id === id)?.outcome;
    expect(check("batch.proof")).toBe("pass");
    expect(check("batch.history")).toBe("pass");
    const history = r.history ?? [];
    const kinds = history.map((h) => h.kind);
    // What the lab's own records say about this batch.
    l.state.apiDown = false;
    const ref = first.intake.batchRef as string;
    const intakes = (await first.rx.get(`/api/v1/intakes?batchRef=${ref}`)).json.items as unknown[];
    expect(intakes).toHaveLength(2);
    expect(history).toHaveLength(5);
    expect(kinds.filter((k) => k === KIND_INTAKE)).toHaveLength(2);
    expect(kinds.filter((k) => k === KIND_COA)).toHaveLength(3);
    expect(history.map((h) => h.status).sort()).toEqual([
      "active",
      "active",
      "active",
      "active",
      "superseded",
    ]);
    expect(await onChain(l.issuerId, ref)).toBe(5n);
  });

  test("T15: a tag number alone finds nothing, and the chain never holds the tag", async () => {
    const l = await lab();
    const id = "HEMP-9|LOT-42"; // what coaFlow's intake and COA carry
    const flow = await coaFlow(l.env, "approved", "t15");
    await l.settle();
    const ref = flow.intake.batchRef as string;
    expect(await onChain(l.issuerId, ref)).toBe(2n);

    // An outsider with the tag tries every reference they could compute without the lab's key.
    const utf8 = (s: string) => new TextEncoder().encode(s);
    const normalized = normalizeTrackingId("lot", id);
    const message = `coa-batchref-v1\0lot\0US-TX\0${normalized}`;
    const guesses = [
      sha256(utf8(id)),
      sha256(utf8(normalized)),
      sha256(utf8(message)),
      sha256(utf8(`coa-batchref-v1:out\0${message}`)),
      // Their own VRF key: a valid construction, but not the lab's, so a different reference.
      signBatchRef(generateVrfKey().secretKey, lot(id)).batchRef,
    ];
    for (const g of guesses) {
      expect(g).not.toBe(ref);
      expect(await onChain(l.issuerId, g)).toBe(0n);
    }

    // Nothing the registry logged, and no transaction sent to it, contains an identifier.
    const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
    const secrets = [id, normalized, "LOT-42", "S-0001", "Hemp Gummies 25mg"].map(hex);
    const logs = await chain.pub.getLogs({ address: chain.registry as Hex, fromBlock: 0n });
    const txs = await Promise.all(
      [...new Set(logs.map((g) => g.transactionHash))].map((hash) =>
        chain.pub.getTransaction({ hash: hash as Hex }),
      ),
    );
    const everything = [
      ...logs.map((g) => `${g.data}${g.topics.join("")}`),
      ...txs.map((tx) => tx.input),
    ]
      .join("")
      .toLowerCase();
    expect(everything.length).toBeGreaterThan(0);
    for (const s of secrets) expect(everything.includes(s)).toBe(false);
    // What it does show, as spec 10.3 says: that two records share an unnamed reference.
    expect(everything.includes(ref)).toBe(true);
  });
});

describe("the Ethereum seal (plan P8.6)", () => {
  // T14: every record is sealed into the seal chain daily, and the seals can be checked.
  test("sealed daily into the seal chain, proven in the bundle, honest by coa-verify seal; an altered stored log is caught", async () => {
    const l = await lab({ seal: true });
    const { coaId } = await coaFlow(l.env, "approved");
    await l.settle();
    // Every block final, then the next day: the worker seals what the lab recorded.
    chain.port.finalized = undefined;
    try {
      l.env.clock.advance(86_400);
      await l.settle(); // the seal is made and queued for the seal chain
      await l.settle(); // after the batch window: sent, mined, confirmed
      const sealOpts = ["--seal-rpc", sealChain.rpc, "--seal-chain", String(SEAL_CHAIN_ID)];

      // The COA's bundle carries a seal proof; the reader's check finds it on the seal chain.
      const r = await l.verify(l.link(coaId), sealOpts);
      expect(r.verdict).toBe("VALID");
      const sealCheck = r.extended?.find((c) => c.id === "seal.inclusion") as {
        outcome: string;
        values?: { sealedAt?: number };
      };
      expect(sealCheck.outcome).toBe("pass");
      expect(sealCheck.values?.sealedAt).toBeGreaterThan(0);

      // Anyone can check that every seal is honest against the records chain.
      const seal = async () => {
        let out = "";
        const code = await runCli(
          ["seal", `https://${l.host}`, "--rpc", chain.rpc, "--single-rpc", ...sealOpts],
          {
            out: (text) => {
              out += text;
            },
            err: () => {},
            fetch: async (url) => {
              const res = await l.env.app.request(url);
              return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
            },
            readFile: async () => new Uint8Array(),
          },
        );
        return { code, out };
      };
      const honest = await seal();
      expect(honest.out).toContain("all honest");
      expect(honest.out).toContain("Chain of seals: complete");
      expect(honest.code).toBe(0);

      // The lab's stored copy of one log is altered: the published list no longer rebuilds the
      // root, while the records chain still does.
      await l.env.db.asSystem((tx) =>
        tx
          .update(sealLeaves)
          .set({ log: sql`jsonb_set(${sealLeaves.log}, '{data}', '"00"')` })
          .where(eq(sealLeaves.leafIndex, 0)),
      );
      const altered = await seal();
      expect(altered.code).toBe(20);
      expect(altered.out).toContain("the published leaf list: root does not match");
      expect(altered.out).not.toContain("do not rebuild the seal's root");
    } finally {
      chain.port.finalized = 0n;
    }
  }, 180_000);

  // T14: a COA verifies from the seals alone, with the records chain never read.
  test("replay (plan P9.7): a COA verifies from the seals alone, the records chain never read", async () => {
    const l = await lab({ seal: true });
    const { coaId } = await coaFlow(l.env, "approved", "replay");
    await l.settle();
    chain.port.finalized = undefined;
    try {
      l.env.clock.advance(86_400);
      await l.settle(); // the day's seal is made and queued
      await l.settle(); // recorded on the seal chain
      // A COA approved after the seal: on the records chain, not yet in any seal.
      const late = await coaFlow(l.env, "approved", "late");
      await l.settle();

      const bundle = async (id: string) =>
        new Uint8Array(
          await (await l.env.app.request(`https://${l.host}/public/v1/coas/${id}`)).arrayBuffer(),
        );
      l.files.set("sealed.json", await bundle(coaId));
      l.files.set("late.json", await bundle(late.coaId));

      // Every chain the command asks for is recorded; only the seal chain is given to it.
      const asked: number[][] = [];
      const replay = async (bundles: string[]) => {
        let out = "";
        const code = await runCli(
          [
            "replay",
            `https://${l.host}`,
            ...bundles,
            "--seal-rpc",
            sealChain.rpc,
            "--seal-chain",
            String(SEAL_CHAIN_ID),
            "--single-rpc",
            "--json",
          ],
          {
            out: (t) => {
              out += t;
            },
            err: () => {},
            fetch: async (url) => {
              const r = await l.env.app.request(url);
              return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
            },
            readFile: async (path) => l.files.get(path) as Uint8Array,
            chain: (endpoints) => {
              asked.push(Object.keys(endpoints).map(Number));
              return new MultiEndpointReader({
                endpoints: {
                  [SEAL_CHAIN_ID]: [
                    createPublicClient({ transport: http(sealChain.rpc) }) as PublicClient,
                  ],
                },
                allowSingleEndpoint: true,
              });
            },
            now: () => Math.floor(l.env.clock.now().getTime() / 1000),
          },
        );
        return { code, ...(JSON.parse(out) as Record<string, unknown>) } as {
          code: number;
          ok: boolean;
          events: number;
          bundles: {
            verdict: string;
            core: { id: string; outcome: string }[];
            extended: { id: string; outcome: string }[];
          }[];
        };
      };

      const r = await replay(["sealed.json"]);
      expect(r.ok).toBe(true);
      expect(r.events).toBeGreaterThan(0);
      expect(r.code).toBe(0);
      const [verdict] = r.bundles;
      expect(verdict?.verdict).toBe("VALID");
      // Its seal proof checks on the seal chain; the issuer's domain binds against the rebuilt state.
      expect(verdict?.extended.find((c) => c.id === "seal.inclusion")?.outcome).toBe("pass");
      expect(asked).toEqual([[SEAL_CHAIN_ID]]);

      // The window a replay cannot cover (spec 10, T14): a record made since the last seal.
      const after = await replay(["late.json"]);
      expect(after.ok).toBe(true);
      expect(after.bundles[0]?.verdict).toBe("INVALID");
      expect(after.bundles[0]?.core.find((c) => c.id === "chain.exists")?.outcome).toBe("fail");
      // While the records chain stands, the same COA is valid there.
      expect((await l.verify(l.link(late.coaId))).verdict).toBe("VALID");
    } finally {
      chain.port.finalized = 0n;
    }
  }, 180_000);
});

describe("moving to another chain (spec 8.7; plan P10.7)", () => {
  test("old COAs keep verifying, new records go to the new chain, and a correction of an old COA goes where it is", async () => {
    const next = await startChain({ chainId: 31339 });
    try {
      const l = await lab({ seal: true, more: [[next.chainId, next.port]] });
      // Both chains, as a verifier that follows the lab's current details needs them.
      const both = ["--rpc", next.rpc, "--rpc", `${chain.chainId}=${chain.rpc}`];

      // Before the move: an intake and a COA on the first chain.
      const before = await coaFlow(l.env, "approved", "a");
      await l.settle();

      // The lab's admin registers the issuer on the new chain and authorizes the service's
      // signer there; the operator moves the organization; the worker records each registry's
      // link to the other (6.5).
      const moved = await next.issuer(l.signer());
      const registeredAt = Number(
        (
          await next.port.events(next.registry, moved.issuerId, 0n, await next.port.latestBlock())
        ).find((e) => e.name === "IssuerRegistered")?.blockNumber,
      );
      const oldTo = Number(await chain.port.latestBlock());
      const { links } = await moveRecordsChain(
        l.env.db,
        l.env.orgId,
        {
          chainId: next.chainId,
          registry: next.registry,
          issuerId: moved.issuerId,
          fromBlock: registeredAt,
        },
        oldTo,
        l.env.clock.now(),
      );
      await l.settle();
      expect(await l.recordedTimes(links.onOld)).toBe(1);
      // The console shows the new registry's signer call, not the old registry's state.
      const signerState = (await l.adminUser.get("/api/v1/settings/signer")).json;
      expect(signerState.transaction.to.toLowerCase()).toBe(next.registry.toLowerCase());
      expect(signerState.transaction.chainId).toBe(next.chainId);

      // The admin sets the lab's details, which now list both registries, on both: the console
      // prepares the call for each.
      const prepared = await l.adminUser.req("PUT", "/api/v1/settings/issuer-metadata", {
        name: `Lab ${l.n} LLC`,
        licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: `DSHS-${l.n}` }],
        accreditations: [],
        contact: { email: `qa@lab${l.n}.example` },
      });
      expect(prepared.status).toBe(200);
      expect(prepared.json.document.registries).toEqual([
        expect.objectContaining({ chainId: next.chainId, role: "records" }),
        expect.objectContaining({ chainId: chain.chainId, role: "records", toBlock: oldTo }),
        expect.objectContaining({ chainId: SEAL_CHAIN_ID, role: "seal" }),
      ]);
      const newAdmin = createWalletClient({
        account: signerAccount(moved.adminSigner),
        chain: next.chain,
        transport: http(next.rpc),
      });
      await next.pub.waitForTransactionReceipt({
        hash: await newAdmin.sendTransaction({
          to: prepared.json.transaction.to as Hex,
          data: prepared.json.transaction.data as Hex,
        }),
      });
      expect(prepared.json.alsoOn).toHaveLength(1);
      await l.sendFromAdmin(prepared.json.alsoOn[0]);
      await l.adminUser.post("/api/v1/settings/issuer-metadata/activate");

      // The COA from before the move verifies under the lab's current details.
      const old = await l.verify(l.link(before.coaId), [], both);
      expect(old.verdict).toBe("VALID");
      expect(old.core?.find((c) => c.id === "record.issuer")).toMatchObject({ outcome: "pass" });

      // After the move, a new COA goes to the new chain.
      const after = await coaFlow(l.env, "approved", "b");
      await l.settle();
      expect((await l.verify(l.link(after.coaId), [], both)).verdict).toBe("VALID");
      expect(await l.recordedTimes((await coaRow(after.pub, after.coaId)).recordHash)).toBe(0);

      // A correction of the old COA goes on the old registry, beside the COA it replaces (7.4).
      const started = await before.ap.post(`/api/v1/coas/${before.coaId}/supersede`, {
        reasonCode: "minor-correction",
        reason: "Sample name misspelt",
      });
      const corrected: string = started.json.coaId;
      const draft = coaDraft();
      draft.sample.name = "Hemp Gummies 25 mg";
      await before.pub.patch(
        `/api/v1/coas/${corrected}`,
        coaForm({ draft, file: pdf("corrected-after-move") }),
      );
      await before.pub.post(`/api/v1/coas/${corrected}/submit`);
      expect((await before.ap.post(`/api/v1/coas/${corrected}/approve`)).status).toBe(200);
      await l.settle();
      const row = await coaRow(before.pub, corrected);
      expect(row.state).toBe("recorded");
      expect(row.record.issuer.chainId).toBe(chain.chainId);
      expect(await l.recordedTimes(row.recordHash)).toBe(1);
      expect((await l.verify(l.link(before.coaId), [], both)).verdict).toBe("VALID_SUPERSEDED");
      expect((await l.verify(l.link(corrected), [], both)).verdict).toBe("VALID");

      // Withdrawals go where each record is.
      await before.ap.post(`/api/v1/coas/${corrected}/revoke`, {
        reasonCode: 1,
        reason: "Issued in error",
      });
      await after.ap.post(`/api/v1/coas/${after.coaId}/revoke`, {
        reasonCode: 1,
        reason: "Issued in error",
      });
      await l.settle();
      expect((await l.verify(l.link(corrected), [], both)).verdict).toBe("REVOKED");
      expect((await l.verify(l.link(after.coaId), [], both)).verdict).toBe("REVOKED");

      // A backup of the database now, before the day's seals; restored below.
      const backup = await (l.env.db.dump as NonNullable<Database["dump"]>)();

      // The next day's seals (8.5): each registry has its own chain of seals, the new one from
      // its registration, the old one carrying on, so the correction made there is sealed too.
      chain.port.finalized = undefined;
      next.port.finalized = undefined;
      l.env.clock.advance(86_400);
      await l.settle();
      await l.settle();
      const made = await l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(seals));
      const of = (chainId: number) =>
        made.filter(
          (m) => (m.document as { issuer: { chainId: number } }).issuer.chainId === chainId,
        );
      expect(
        of(next.chainId).map((m) => [m.fromBlock, (m.document as { prev?: string }).prev]),
      ).toEqual([[registeredAt, undefined]]);
      expect(of(chain.chainId)).toHaveLength(1);
      const sealOpts = ["--seal-rpc", sealChain.rpc, "--seal-chain", String(SEAL_CHAIN_ID)];
      for (const coaId of [corrected, after.coaId]) {
        const r = await l.verify(l.link(coaId), sealOpts, both);
        expect(r.extended?.find((c) => c.id === "seal.inclusion")?.outcome, coaId).toBe("pass");
      }

      // The restore check (spec 9.8; runbook RB-06) reads both registries, each record against
      // its own chain: on the live database it finds nothing, where reading only the new
      // registry would call every record on the old one missing, and --fix would unrecord them.
      const orgOf = async (db: Database): Promise<WorkerOrg> => {
        const [o] = await db.asSystem((tx) =>
          tx.select().from(organizations).where(eq(organizations.id, l.env.orgId)),
        );
        if (o === undefined) throw new Error("no organization");
        return {
          id: o.id,
          slug: o.slug,
          chainId: o.chainId,
          registry: o.registry as Hex,
          issuerId: o.issuerId,
          settings: o.settings,
          seal: {
            chainId: SEAL_CHAIN_ID,
            registry: o.sealRegistry as Hex,
            issuerId: o.sealIssuerId as number,
            fromBlock: o.sealFromBlock as number,
          },
        };
      };
      const check = async (db: Database, fix: boolean) =>
        reconcile(db, await orgOf(db), next.port, {
          fromBlock: 0n,
          fix,
          now: l.env.clock.now(),
          past: new Map([[chain.chainId, { port: chain.port, fromBlock: 0n }]]),
          sealPort: sealChain.port,
        });
      const live = await check(l.env.db, false);
      expect(live.chains).toEqual([next.chainId, chain.chainId]);
      expect(live.differences).toEqual([]);
      await expect(
        reconcile(l.env.db, await orgOf(l.env.db), next.port, {
          fromBlock: 0n,
          fix: false,
          now: l.env.clock.now(),
        }),
      ).rejects.toThrow(`no endpoint for chain ${chain.chainId}`);

      // Restored from the backup, the database lacks both of the day's seals. Left so, the worker
      // would seal the same blocks again: a second seal after the same one. They are found, and
      // rebuilt from the records chains, the same documents and leaves, found by their hashes.
      const restored = await openDatabase({ loadDataDir: backup });
      const lost = await check(restored, false);
      const ofKind = (r: typeof lost, kind: string) => r.differences.filter((d) => d.kind === kind);
      expect(ofKind(lost, "seal-unknown-to-service").map((d) => [d.recordHash, d.fixed])).toEqual(
        made.map((m) => [m.sealHash, false]),
      );
      // And the day's audit-log checkpoint, whose evidence batch was made after the backup.
      const batches = await l.env.db.withOrg(l.env.orgId, (tx) =>
        tx.select().from(evidenceBatches),
      );
      expect(ofKind(lost, "unknown-to-service").map((d) => d.recordHash)).toEqual([
        batches.at(-1)?.root,
      ]);
      expect(lost.differences).toHaveLength(3);
      const rebuilt = await check(restored, true);
      expect(ofKind(rebuilt, "seal-unknown-to-service").map((d) => d.fixed)).toEqual([true, true]);
      const leavesOf = async (db: Database) =>
        (await db.withOrg(l.env.orgId, (tx) => tx.select().from(sealLeaves))).map((r) => [
          r.sealHash,
          r.leafIndex,
          r.log,
        ]);
      const sealsOf = async (db: Database) =>
        (await db.withOrg(l.env.orgId, (tx) => tx.select().from(seals)))
          .map((r) => [r.sealHash, r.document, r.fromBlock, r.toBlock, r.txHash, r.blockNumber])
          .sort();
      expect(await sealsOf(restored)).toEqual(await sealsOf(l.env.db));
      expect((await leavesOf(restored)).sort()).toEqual((await leavesOf(l.env.db)).sort());
      expect((await check(restored, false)).differences.map((d) => d.kind)).toEqual([
        "unknown-to-service",
      ]);

      // A worker on the restored database goes on from the rebuilt seals: no second seal after
      // the same one, on either registry.
      const onRestored = new AnchorWorker({
        db: restored,
        chains: new Map<number, ChainPort>([
          [chain.chainId, chain.port],
          [SEAL_CHAIN_ID, sealChain.port],
          [next.chainId, next.port],
        ]),
        signerFor: async () => l.signer(),
        now: l.env.clock.now,
        log: () => {},
      });
      l.env.clock.advance(86_400);
      for (let i = 0; i < 4; i++) await onRestored.tick();
      const follows = (await restored.withOrg(l.env.orgId, (tx) => tx.select().from(seals))).map(
        (r) => {
          const d = r.document as { issuer: { chainId: number }; prev?: string };
          return `${d.issuer.chainId} after ${d.prev ?? "nothing"}`;
        },
      );
      expect(follows.length).toBeGreaterThanOrEqual(2);
      expect(new Set(follows).size).toBe(follows.length);
      await restored.close();
    } finally {
      chain.port.finalized = 0n;
      next.stop();
    }
  });
});

describe("a compromised key, with the operator's tools (spec 7.3, S8; runbook RB-04)", () => {
  test("T9: the void report tells the genuine actions from a forgery; only the genuine are redone, in order", async () => {
    const l = await lab();
    const before = await coaFlow(l.env, "approved", "a");
    await l.settle();
    const t0 = Number((await chain.pub.getBlock()).timestamp);
    await chain.call("evm_increaseTime", [100]);
    await chain.mine();

    // After the key is taken: genuine work through the service, a genuine withdrawal, and a
    // record the thief made with the key directly.
    const after = await coaFlow(l.env, "approved", "b");
    await l.settle();
    await after.ap.post(`/api/v1/coas/${after.coaId}/revoke`, {
      reasonCode: 1,
      reason: "Issued in error",
    });
    await l.settle();
    const forged = "f0".repeat(32);
    const thief = chain.writer(l.signer());
    await thief.record(l.issuerId, {
      recordHash: forged,
      kind: 2,
      purpose: 1,
      batchRef: ZERO_HASH,
      fileHash: "f1".repeat(32),
      supersedes: ZERO_HASH,
    });
    expect((await l.verify(l.link(after.coaId))).verdict).toBe("REVOKED");

    // The lab's admin invalidates the key from a time between the two COAs.
    const old = l.signer();
    await l.admin.invalidateSigner(l.issuerId, old.address, t0 + 50);
    expect((await l.verify(l.link(before.coaId))).verdict).toBe("VALID");
    expect((await l.verify(l.link(after.coaId))).verdict).toBe("INVALID");

    const org = { id: l.env.orgId, registry: chain.registry, issuerId: l.issuerId };
    const report = await voidReport(l.env.db, org, chain.port, old.address, t0 + 50);
    const afterRow = await coaRow(after.pub, after.coaId);
    expect(report.map((a) => [a.event, a.recordHash, a.genuine])).toEqual([
      ["Recorded", after.intake.recordHash, true],
      ["Recorded", afterRow.recordHash, true],
      ["Revoked", afterRow.recordHash, true],
      ["Recorded", forged, false],
    ]);

    // A new key, authorized by the admin; the genuine actions redone with it, the forgery not.
    const fresh = LocalKeySigner.random();
    await chain.fund(fresh.address);
    await l.admin.setSigner(l.issuerId, fresh.address);
    l.setSigner(fresh);
    expect(
      await queueRedo(l.env.db, l.env.orgId, chain.chainId, report, "operator", l.env.clock.now()),
    ).toBe(3);
    await l.settle();
    const r = await l.verify(l.link(after.coaId));
    expect(r.verdict).toBe("REVOKED");
    expect((await chain.port.record(chain.registry, l.issuerId, forged))?.effective).toBe(4);
  });
});

describe("forced inclusion through Ethereum (spec 8.4, rule R4; runbook RB-07), rehearsed locally", () => {
  test("T13: while the sequencer refuses the service, deposits carry the waiting records; the worker then confirms them from the chain", async () => {
    const l = await lab({ seal: true });
    const signer = l.signer();
    await sealChain.fund(signer.address);
    // The sequencer stops taking the service's transactions: here, the worker cannot reach it.
    l.state.down = true;
    const { pub, coaId, intake } = await coaFlow(l.env, "approved");
    await l.settle();
    expect((await coaRow(pub, coaId)).state).toBe("approved");

    // A stand-in for the portal: on local chains nothing derives the deposit, so the test runs
    // what the records chain would, the same call from the same address.
    const portal = { chainId: SEAL_CHAIN_ID, address: `0x${"0f".repeat(20)}` as Hex };
    const org = {
      id: l.env.orgId,
      chainId: chain.chainId,
      registry: chain.registry,
      issuerId: l.issuerId,
    };
    const forceOnce = async () => {
      const plan = await planForcedInclusion(l.env.db, org, chain.port, signer.address, portal);
      if (plan === undefined) throw new Error("nothing to force");
      const l1Tx = await sendForcedInclusion(
        l.env.db,
        l.env.orgId,
        plan,
        sealChain.port,
        signer,
        undefined,
        l.env.clock.now(),
      );
      expect((await sealChain.pub.waitForTransactionReceipt({ hash: l1Tx })).status).toBe(
        "success",
      );
      const { args } = decodeFunctionData({ abi: PORTAL_ABI, data: plan.l1.data });
      const [to, value, gasLimit, isCreation, data] = args;
      expect([to, value, isCreation]).toEqual([getAddress(chain.registry), 0n, false]);
      expect(gasLimit).toBeGreaterThanOrEqual(minimumGasLimit(data));
      await chain.call("hardhat_impersonateAccount", [signer.address]);
      const derived = (await chain.call("eth_sendTransaction", [
        { from: signer.address, to, data, gas: `0x${gasLimit.toString(16)}` },
      ])) as Hex;
      expect((await chain.pub.waitForTransactionReceipt({ hash: derived })).status).toBe("success");
      return plan.ops.map((o) => o.recordHash);
    };
    // The intake first, alone: a COA never goes in the same transaction as its own intake (9.3).
    expect(await forceOnce()).toEqual([intake.recordHash]);
    const coaHash = (await coaRow(pub, coaId)).recordHash;
    expect(await forceOnce()).toEqual([coaHash]);

    // The sequencer takes the service's transactions again: the worker finds both records on the
    // chain and confirms them from its log, sending nothing.
    l.state.down = false;
    await l.settle();
    expect((await coaRow(pub, coaId)).state).toBe("recorded");
    expect(await l.recordedTimes(coaHash)).toBe(1);
    expect((await l.verify(l.link(coaId))).verdict).toBe("VALID");
    const forced = await l.env.db.withOrg(l.env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "chain.force")),
    );
    expect(forced).toHaveLength(2);
  });
});
