// The anchor worker (plan P4.8) against a real local chain: batching, pre-check, one transaction
// in flight per signer, fee cap, error isolation, confirmation and finality, re-queue on a block
// hash change, resend, balance watch, and alerts on registry events the service did not send.
import { randomBytes } from "node:crypto";
import { LocalKeySigner, type Signer } from "@vcoa/chain";
import { recordHash as canonicalHash, generateId26, generateVrfKey, ZERO_HASH } from "@vcoa/core";
import {
  alerts,
  auditLog,
  chainOps,
  chainRecords,
  chainTxs,
  coas,
  createOrganization,
  type Database,
  enqueueChainOp,
  intakes,
  openDatabase,
  organizations,
  type RecordPayload,
  signerBalances,
  vrfKeys,
} from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { parseTransaction } from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AnchorWorker, type WorkerConfig } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

let chain: LocalChain;
beforeAll(async () => {
  chain = await startChain();
}, 120_000);
afterAll(() => chain?.stop());

const hash = () => randomBytes(32).toString("hex");

class Clock {
  t = Date.parse("2026-11-10T15:00:00Z");
  now = () => new Date(this.t);
  advance(s: number) {
    this.t += s * 1000;
  }
}

let orgCount = 0;

/** A fresh database, organization, issuer, and signer, and a worker for them. */
async function setup(opts: { authorize?: boolean; config?: Partial<WorkerConfig> } = {}) {
  const db: Database = await openDatabase();
  const signer = LocalKeySigner.random();
  const { issuerId, admin } = await chain.issuer(signer, opts.authorize ?? true);
  const n = ++orgCount;
  const clock = new Clock();
  const orgId = await createOrganization(
    db,
    {
      slug: `lab-${n}`,
      name: `Lab ${n}`,
      chainId: chain.chainId,
      registry: chain.registry,
      issuerId,
      domain: `lab${n}.example`,
      verifyBaseUrl: `https://verify.lab${n}.example`,
    },
    clock.now(),
  );
  const logs: string[] = [];
  const worker = (
    signerFor: () => Promise<Signer | undefined> = async () => signer,
    config = opts.config,
  ) =>
    new AnchorWorker({
      db,
      chains: new Map([[chain.chainId, chain.port]]),
      signerFor,
      config: { eventsFromBlock: {}, ...config },
      now: clock.now,
      log: (level, msg, data) => logs.push(`${level} ${msg} ${JSON.stringify(data ?? {})}`),
    });
  const w = worker();
  const rows = () =>
    db.withOrg(orgId, async (tx) => ({
      ops: await tx.select().from(chainOps).orderBy(asc(chainOps.id)),
      txs: await tx.select().from(chainTxs).orderBy(asc(chainTxs.id)),
      records: await tx.select().from(chainRecords),
      intakes: await tx.select().from(intakes),
      coas: await tx.select().from(coas),
      alerts: await tx.select().from(alerts).orderBy(asc(alerts.id)),
      audit: await tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
    }));

  const queue = async (
    op: "record" | "revoke",
    recordHash: string,
    payload: Record<string, unknown>,
    intake = op === "record" && payload["kind"] === 1,
  ) =>
    db.withOrg(orgId, async (tx) => {
      if (intake) {
        await tx.insert(intakes).values({
          orgId,
          intakeId: generateId26(),
          record: { test: true },
          recordHash,
          purpose: "compliance",
          receivedAt: clock.now(),
          state: "queued",
          createdBy: "test",
          createdAt: clock.now(),
        });
      }
      await enqueueChainOp(tx, orgId, { op, recordHash, payload } as never, clock.now());
    });
  const intake = async (batchRef = ZERO_HASH) => {
    const h = hash();
    const payload: RecordPayload = {
      kind: 1,
      purpose: 1,
      batchRef,
      fileHash: ZERO_HASH,
      supersedes: ZERO_HASH,
    };
    await queue("record", h, payload as never);
    return h;
  };
  const onChain = (h: string) => chain.port.record(chain.registry, issuerId, h);
  return {
    db,
    orgId,
    issuerId,
    admin,
    signer,
    clock,
    worker,
    w,
    rows,
    queue,
    intake,
    onChain,
    logs,
  };
}

describe("sending", () => {
  test("waits for the batch window, sends one transaction, confirms, then finalizes", async () => {
    const s = await setup();
    const hs = [await s.intake(), await s.intake(), await s.intake()];
    await s.w.tick();
    expect((await s.rows()).txs).toEqual([]); // the oldest has not waited 5 seconds
    s.clock.advance(5);
    await s.w.tick(); // sends; automine mines it at once
    let r = await s.rows();
    expect(r.txs).toHaveLength(1);
    expect(r.ops.map((o) => o.state)).toEqual(["submitted", "submitted", "submitted"]);
    expect(r.audit.at(-1)).toMatchObject({
      actor: "worker",
      action: "chain.send",
      data: { operations: 3, call: "recordBatch" },
    });

    await s.w.tick(); // receipt: confirmed, not yet final
    r = await s.rows();
    expect(r.ops.map((o) => o.state)).toEqual(["confirmed", "confirmed", "confirmed"]);
    expect(r.txs[0]).toMatchObject({ state: "mined" });
    expect(r.intakes.map((i) => i.state)).toEqual(["recorded", "recorded", "recorded"]);
    expect(r.records).toHaveLength(3);
    for (const h of hs) expect((await s.onChain(h))?.kind).toBe(1);

    chain.port.finalized = undefined; // the local chain treats its head as final
    await s.w.tick();
    chain.port.finalized = 0n;
    r = await s.rows();
    expect(r.ops.map((o) => o.state)).toEqual(["finalized", "finalized", "finalized"]);
    expect(r.intakes.map((i) => i.state)).toEqual(["finalized", "finalized", "finalized"]);
    expect(r.records.every((x) => x.finalizedAt !== null)).toBe(true);
  });

  test("a full batch goes at once; more than a batch takes several transactions, one at a time", async () => {
    const s = await setup({ config: { maxBatch: 2 } });
    for (let i = 0; i < 5; i++) await s.intake();
    await s.w.tick();
    expect((await s.rows()).txs).toHaveLength(1);
    await s.w.tick(); // confirms the first, sends the next full batch
    await s.w.tick(); // the last one is alone: it waits out the batch window
    expect((await s.rows()).txs).toHaveLength(2);
    s.clock.advance(5);
    await s.w.tick();
    await s.w.tick();
    const r = await s.rows();
    expect(r.txs.map((t) => t.state)).toEqual(["mined", "mined", "mined"]);
    expect(r.ops.every((o) => o.state === "confirmed")).toBe(true);
    expect(new Set(r.txs.map((t) => t.nonce)).size).toBe(3);
  });

  test("a COA never shares a transaction with its intake, so the intake is recorded first", async () => {
    const s = await setup();
    const intakeHash = await s.intake();
    await s.intake();
    const coaHash = hash();
    await s.db.withOrg(s.orgId, async (tx) => {
      const [row] = await tx
        .select({ intakeId: intakes.intakeId })
        .from(intakes)
        .where(eq(intakes.recordHash, intakeHash));
      await tx.insert(coas).values({
        orgId: s.orgId,
        coaId: generateId26(),
        state: "approved",
        recordHash: coaHash,
        intakeId: row?.intakeId,
        createdBy: "test",
        createdAt: s.clock.now(),
        updatedAt: s.clock.now(),
      });
    });
    const payload: RecordPayload = {
      kind: 2,
      purpose: 1,
      batchRef: ZERO_HASH,
      fileHash: hash(),
      supersedes: ZERO_HASH,
    };
    await s.queue("record", coaHash, payload as never);
    await s.intake(); // queued after the COA: it waits its turn
    s.clock.advance(5);
    await s.w.tick(); // the two intakes; the batch ends before the COA
    let r = await s.rows();
    expect(r.txs).toHaveLength(1);
    expect(r.ops.map((o) => o.state)).toEqual(["submitted", "submitted", "queued", "queued"]);
    await s.w.tick(); // confirms the intakes, then sends the COA and the last intake
    await s.w.tick();
    r = await s.rows();
    expect(r.txs).toHaveLength(2);
    expect(r.ops.every((o) => o.state === "confirmed")).toBe(true);
    const at = (h: string) => r.records.find((x) => x.recordHash === h) as { recordedAt: Date };
    expect(at(coaHash).recordedAt.getTime()).toBeGreaterThan(at(intakeHash).recordedAt.getTime());
  });

  test("one transaction in flight per signer", async () => {
    const s = await setup();
    await chain.automine(false);
    try {
      await s.intake();
      s.clock.advance(5);
      await s.w.tick();
      await s.intake();
      s.clock.advance(5);
      await s.w.tick();
      await s.w.tick();
      expect((await s.rows()).txs).toHaveLength(1); // the second waits for the first
      await chain.mine();
      await s.w.tick(); // confirms the first, sends the second
      const r = await s.rows();
      expect(r.txs.map((t) => t.state)).toEqual(["mined", "sent"]);
      await chain.mine();
      await s.w.tick();
      expect((await s.rows()).ops.map((o) => o.state)).toEqual(["confirmed", "confirmed"]);
    } finally {
      await chain.automine(true);
    }
  });

  test("pre-check: a record already on-chain identically is confirmed without a transaction", async () => {
    const s = await setup();
    const h = hash();
    const payload: RecordPayload = {
      kind: 1,
      purpose: 1,
      batchRef: ZERO_HASH,
      fileHash: ZERO_HASH,
      supersedes: ZERO_HASH,
    };
    const direct = await chain
      .writer(s.signer)
      .record(s.issuerId, { kind: 1, purpose: 1, recordHash: h });
    await s.queue("record", h, payload as never);
    s.clock.advance(5);
    await s.w.tick();
    const r = await s.rows();
    expect(r.txs).toEqual([]);
    expect(r.ops[0]).toMatchObject({ state: "confirmed", txHash: direct.txHash });
    expect(r.records[0]?.txHash).toBe(direct.txHash);
    // The key was used outside the service, so the worker says so.
    expect(r.alerts.map((a) => a.kind)).toContain("foreign-record");
  });
});

describe("failures", () => {
  test("an operation the registry refuses fails alone; the rest of the batch is recorded", async () => {
    const s = await setup();
    const a = await s.intake();
    const bad = hash();
    await s.queue("record", bad, {
      kind: 2,
      purpose: 1,
      batchRef: ZERO_HASH,
      fileHash: hash(),
      supersedes: hash(), // supersedes nothing that exists
    });
    const b = await s.intake();
    s.clock.advance(5);
    await s.w.tick();
    await s.w.tick();
    const r = await s.rows();
    const byHash = new Map(r.ops.map((o) => [o.recordHash, o]));
    expect(byHash.get(bad)).toMatchObject({ state: "failed", error: "InvalidSupersedes" });
    expect(byHash.get(a)?.state).toBe("confirmed");
    expect(byHash.get(b)?.state).toBe("confirmed");
    expect(r.txs).toHaveLength(1);
    expect(r.alerts.filter((x) => x.kind !== "signer-changed")).toEqual([
      expect.objectContaining({ kind: "operation-failed", severity: "critical" }),
    ]);
    expect(r.audit.map((e) => e.action)).toContain("chain.op.fail");
    expect(await s.onChain(bad)).toBeUndefined();
  });

  test("a signer the issuer has not authorized: operations wait, none fails, the operator is told", async () => {
    const s = await setup({ authorize: false });
    const h = await s.intake();
    s.clock.advance(5);
    await s.w.tick();
    let r = await s.rows();
    expect(r.ops[0]?.state).toBe("queued");
    expect(r.alerts.map((a) => a.kind)).toEqual(["signer-not-authorized"]);
    await s.admin.setSigner(s.issuerId, s.signer.address);
    await s.w.tick();
    await s.w.tick();
    r = await s.rows();
    expect(r.ops[0]?.state).toBe("confirmed");
    expect((await s.onChain(h))?.kind).toBe(1);
  });

  test("above the fee cap nothing is sent, and the operator is told", async () => {
    const s = await setup({ config: { maxFeePerGas: { [chain.chainId]: 1n } } });
    await s.intake();
    s.clock.advance(5);
    await s.w.tick();
    await s.w.tick();
    let r = await s.rows();
    expect(r.txs).toEqual([]);
    // Once, not once a tick. (Setup's authorization of this signer is an info alert.)
    expect(r.alerts.map((a) => `${a.kind}/${a.severity}`).sort()).toEqual([
      "fee-cap/warning",
      "signer-changed/info",
    ]);
    const uncapped = s.worker(undefined, {});
    await uncapped.tick();
    await uncapped.tick();
    r = await s.rows();
    expect(r.ops[0]?.state).toBe("confirmed");
  });

  test("a transaction that never reached the node is sent again; a restarted worker carries on", async () => {
    const s = await setup();
    const h = await s.intake();
    s.clock.advance(5);
    chain.port.failSends = 1;
    await s.w.tick(); // signed and stored, but the broadcast failed
    expect((await s.rows()).txs[0]?.state).toBe("sent");
    const restarted = s.worker(); // as if the process died and came back
    await restarted.tick(); // the node does not know it: sent again
    await restarted.tick(); // mined: confirmed
    const r = await s.rows();
    expect(r.txs).toHaveLength(1);
    expect(r.ops[0]?.state).toBe("confirmed");
    expect((await s.onChain(h))?.kind).toBe(1);
  });

  // T13: a transaction the chain does not take is resent until it is, and recorded once.
  test("not mined in time: resent with the same nonce and a higher fee; recorded once", async () => {
    const s = await setup();
    await chain.automine(false);
    try {
      const h = await s.intake();
      s.clock.advance(5);
      await s.w.tick();
      s.clock.advance(61);
      await s.w.tick();
      let r = await s.rows();
      expect(r.txs.map((t) => t.state)).toEqual(["replaced", "sent"]);
      const [first, second] = r.txs;
      expect(second?.nonce).toBe(first?.nonce);
      expect(BigInt(second?.maxFeePerGas ?? 0)).toBeGreaterThan(BigInt(first?.maxFeePerGas ?? 0));
      expect(parseTransaction(second?.raw as `0x${string}`).data).toBe(
        parseTransaction(first?.raw as `0x${string}`).data,
      );
      await chain.mine();
      await s.w.tick();
      r = await s.rows();
      expect(r.txs.map((t) => t.state)).toEqual(["replaced", "mined"]);
      expect(r.ops[0]?.state).toBe("confirmed");
      expect((await s.onChain(h))?.kind).toBe(1);
      expect(r.audit.filter((e) => e.action === "chain.send")).toHaveLength(2);
    } finally {
      await chain.automine(true);
    }
  });

  test("a reorganization: the changed block's operations are re-queued and recorded again", async () => {
    const s = await setup();
    const h = await s.intake();
    s.clock.advance(5);
    const snap = await chain.snapshot();
    await s.w.tick();
    await s.w.tick();
    expect((await s.rows()).ops[0]?.state).toBe("confirmed");
    await chain.revert(snap); // the block that held it is gone
    await chain.mine(2);
    expect(await s.onChain(h)).toBeUndefined();
    await s.w.tick(); // sees the block hash change, re-queues, and sends again
    let r = await s.rows();
    expect(r.alerts.map((a) => a.kind)).toContain("reorg");
    expect(r.txs[0]?.state).toBe("reorged");
    expect(r.audit.map((e) => e.action)).toContain("chain.op.requeue");
    await s.w.tick();
    await s.w.tick();
    r = await s.rows();
    expect(r.ops[0]?.state).toBe("confirmed");
    expect(r.intakes[0]?.state).toBe("recorded");
    expect((await s.onChain(h))?.kind).toBe(1);
  });
});

describe("revocation, balance, foreign events, isolation", () => {
  test("a revocation waits for its record, then is sent alone", async () => {
    const s = await setup();
    const h = await s.intake();
    await s.queue("revoke", h, { reasonCode: 1, reasonHash: hash() });
    s.clock.advance(5);
    await s.w.tick(); // the record
    await s.w.tick(); // confirms it, sends the revocation
    await s.w.tick(); // confirms the revocation
    const r = await s.rows();
    expect(r.txs).toHaveLength(2);
    expect(r.ops.map((o) => [o.op, o.state])).toEqual([
      ["record", "confirmed"],
      ["revoke", "confirmed"],
    ]);
    expect(r.records[0]?.effective).toBe(3);
    expect((await s.onChain(h))?.effective).toBe(3);
  });

  test("each balance check is kept for the dashboard: balance, last week's spend, when", async () => {
    const s = await setup();
    const kept = () => s.db.withOrg(s.orgId, (tx) => tx.select().from(signerBalances));
    await s.w.tick(); // nothing sent yet: the balance is still worth showing
    let rows = await kept();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ chainId: chain.chainId, address: s.signer.address });
    expect(BigInt(rows[0]?.balanceWei ?? "0")).toBeGreaterThan(0n);
    expect(rows[0]?.weekSpendWei).toBe("0");

    await s.intake();
    s.clock.advance(5);
    await s.w.tick(); // sends
    await s.w.tick(); // mined: now it counts as spend
    rows = await kept();
    expect(rows).toHaveLength(1); // one row per chain, replaced each time
    expect(BigInt(rows[0]?.weekSpendWei ?? "0")).toBeGreaterThan(0n);
    expect(rows[0]?.checkedAt.getTime()).toBe(s.clock.t);
  });

  test("a low balance raises one alert a day", async () => {
    const s = await setup();
    await s.intake();
    s.clock.advance(5);
    await s.w.tick();
    await s.w.tick();
    const spent = (await s.rows()).txs[0];
    const weekSpend = BigInt(spent?.gasUsed ?? 0) * BigInt(spent?.effectiveGasPrice ?? 0);
    await chain.setBalance(s.signer.address, weekSpend); // about 7 days left
    await s.w.tick();
    await s.w.tick();
    const lows = (await s.rows()).alerts.filter((a) => a.kind === "low-balance");
    expect(lows).toHaveLength(1);
    expect(lows[0]?.data).toMatchObject({ days: 7 });
    await chain.setBalance(s.signer.address, 10n ** 19n);
  });

  test("T10: an admin transfer the service did not request is a critical alert", async () => {
    const s = await setup();
    await s.w.tick();
    // A thief with the admin key starts moving the issuer to an address of their own.
    await s.admin.transferIssuerAdmin(s.issuerId, LocalKeySigner.random().address);
    await s.w.tick();
    const changed = (await s.rows()).alerts.filter((a) => a.kind === "admin-changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]?.severity).toBe("critical");
    expect(changed[0]?.message).toMatch(/IssuerAdminTransferStarted/);
  });

  // T10: a signer the service did not authorize is an alert; T9: the service's own records are not.
  test("registry changes the service did not make are alerts; its own records are not", async () => {
    const s = await setup();
    await s.intake();
    s.clock.advance(5);
    await s.w.tick();
    await s.w.tick();
    const other = LocalKeySigner.random();
    await s.admin.setSigner(s.issuerId, other.address);
    await s.admin.setIssuerMetadata(
      s.issuerId,
      "cd".repeat(32),
      "https://example.invalid/new.json",
    );
    await s.w.tick();
    const kinds = (await s.rows()).alerts.map((a) => [a.kind, a.severity]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        ["signer-changed", "warning"],
        ["metadata-changed", "critical"], // no active document matches the new hash
      ]),
    );
    expect(kinds.map(([k]) => k)).not.toContain("foreign-record");
  });

  test("the prepared issuer document becomes active once its hash is on-chain", async () => {
    const s = await setup();
    // As the console prepares it (P6.6); the admin then sends its hash from their own wallet.
    const doc = { type: "issuer", v: 1, name: "Lab", updatedAt: "2026-11-11T00:00:00Z" };
    const settings = async () =>
      (
        await s.db.asSystem((tx) =>
          tx.select().from(organizations).where(eq(organizations.id, s.orgId)),
        )
      )[0]?.settings as Record<string, unknown>;
    await s.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { issuerMetadataPrepared: doc } })
        .where(eq(organizations.id, s.orgId)),
    );
    const hash = canonicalHash(doc);
    await s.admin.setIssuerMetadata(
      s.issuerId,
      hash,
      "https://lab.example/.well-known/coa-issuer.json",
    );
    await s.w.tick();

    const after = await settings();
    expect(after["issuerMetadata"]).toEqual(doc);
    expect(after["issuerMetadataPrepared"]).toBeUndefined();
    expect(after["issuerMetadataOnChain"]).toMatchObject({
      metadataHash: hash,
      metadataURI: "https://lab.example/.well-known/coa-issuer.json",
      blockNumber: expect.any(Number),
      txHash: expect.stringMatching(/^0x[0-9a-f]{64}$/),
    });
    const r = await s.rows();
    expect(r.alerts.map((a) => [a.kind, a.severity])).toContainEqual(["metadata-changed", "info"]);
    expect(r.audit.at(-1)).toMatchObject({
      actor: "worker",
      action: "settings.issuer-metadata.activate",
      data: { metadataHash: hash },
    });
  });

  test("a VRF key waiting for the issuer document becomes active when the chain has it", async () => {
    const s = await setup();
    const key = (keyId: string, status: string) => ({
      orgId: s.orgId,
      keyId,
      publicKey: generateVrfKey().publicKey,
      secretRef: `memory:${keyId}`,
      status,
      validFrom: new Date("2026-11-11T00:00:00Z"),
    });
    await s.db.asSystem((tx) =>
      tx.insert(vrfKeys).values([key("k1", "active"), key("k2", "pending")]),
    );
    // The document a rotation prepares (spec 10.2): the new key active, the old one retired.
    const doc = {
      type: "issuer",
      v: 1,
      name: "Lab",
      vrfKeys: [
        { id: "k1", status: "retired" },
        { id: "k2", status: "active" },
      ],
      updatedAt: "2026-11-11T00:00:00Z",
    };
    await s.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({ settings: { issuerMetadataPrepared: doc } })
        .where(eq(organizations.id, s.orgId)),
    );
    const statuses = async () =>
      Object.fromEntries(
        (
          await s.db.asSystem((tx) => tx.select().from(vrfKeys).where(eq(vrfKeys.orgId, s.orgId)))
        ).map((k) => [k.keyId, k.status]),
      );
    // Not before the chain has it.
    await s.w.tick();
    expect(await statuses()).toEqual({ k1: "active", k2: "pending" });
    await s.admin.setIssuerMetadata(s.issuerId, canonicalHash(doc), "https://lab.example/x.json");
    await s.w.tick();
    expect(await statuses()).toEqual({ k1: "retired", k2: "active" });
  });

  test("the service's own signer, as the chain has it, is kept for the console", async () => {
    const s = await setup(); // the issuer authorized the signer at setup
    await s.w.tick();
    const [org] = await s.db.asSystem((tx) =>
      tx.select().from(organizations).where(eq(organizations.id, s.orgId)),
    );
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    expect(settings["signerOnChain"]).toMatchObject({
      address: s.signer.address.toLowerCase(),
      validFrom: expect.any(Number),
      validUntil: 0,
      blockNumber: expect.any(Number),
    });
  });

  test("one organization's failure does not stop another's", async () => {
    const s = await setup();
    const h = await s.intake();
    s.clock.advance(5);
    // A second organization in the same database whose signer cannot be loaded.
    const broken = await createOrganization(s.db, {
      slug: "broken-lab",
      name: "Broken",
      chainId: chain.chainId,
      registry: chain.registry,
      issuerId: 999,
      domain: "broken.example",
      verifyBaseUrl: "https://verify.broken.example",
    });
    const both = new AnchorWorker({
      db: s.db,
      chains: new Map([[chain.chainId, chain.port]]),
      signerFor: async (org) => {
        if (org.id === broken) throw new Error("the key service is down");
        return s.signer;
      },
      now: s.clock.now,
      log: (level, msg, data) => s.logs.push(`${level} ${msg} ${JSON.stringify(data ?? {})}`),
    });
    await both.tick();
    await both.tick();
    expect((await s.rows()).ops[0]?.state).toBe("confirmed");
    expect((await s.onChain(h))?.kind).toBe(1);
    expect(s.logs.some((l) => l.includes("broken-lab") && l.includes("key service is down"))).toBe(
      true,
    );
  });
});
