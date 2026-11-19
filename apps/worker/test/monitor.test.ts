// Monitoring and alerts (spec 9.3, 11, R2, R3; plan P8.7): each alert reaches the operator's log
// once; the worker measures queue depth, confirmation latency, failures, balance, and seal lag, and
// raises an alert for a stalled queue, slow confirmation, an overdue seal, an RPC endpoint
// that disagrees with the primary or lags it, and an unusual surge of records (T9). No chain is needed: the outbox, records, and seals
// are written as the worker writes them, and the endpoints are stand-ins.
import { randomBytes } from "node:crypto";
import { ZERO_HASH } from "@vcoa/core";
import {
  alerts,
  chainOps,
  chainRecords,
  createOrganization,
  type Database,
  enqueueChainOp,
  openDatabase,
  seals,
  setSealer,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import { type Hex, HttpRequestError } from "viem";
import { describe, expect, test } from "vitest";
import { AnchorWorker, type ChainPort, checkEndpoint, raiseAlert } from "../src/index.ts";

const RECORDS = 31337;
const SEAL = 31338;
const hash = () => randomBytes(32).toString("hex");

/** A chain endpoint with a head, whose block hashes come from `hashOf`. */
function port(chainId: number, head: bigint, hashOf: (n: bigint) => string | undefined): ChainPort {
  return {
    chainId,
    latestBlock: async () => head,
    finalizedBlock: async () => head - 2n,
    block: async (n: bigint) => {
      const h = hashOf(n);
      return h === undefined ? undefined : { hash: h as Hex, timestamp: 0 };
    },
    events: async () => [],
    logs: async () => [],
  } as unknown as ChainPort;
}
const honest = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;

async function setup(chains = new Map<number, ChainPort>(), witnesses?: Map<number, ChainPort[]>) {
  const db: Database = await openDatabase();
  const clock = { t: Date.parse("2026-11-12T15:00:00Z") };
  const now = () => new Date(clock.t);
  const orgId = await createOrganization(
    db,
    {
      slug: "watched-lab",
      name: "Watched Lab",
      chainId: [...chains.keys()][0] ?? RECORDS,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      domain: "verify.watched.example",
      verifyBaseUrl: "https://verify.watched.example",
    },
    now(),
  );
  const logs: { level: string; msg: string; data: Record<string, unknown> }[] = [];
  const worker = new AnchorWorker({
    db,
    chains,
    ...(witnesses ? { witnesses } : {}),
    signerFor: async () => undefined, // nothing is sent: the outbox stays as written
    now,
    log: (level, msg, data) => logs.push({ level, msg, data: data ?? {} }),
  });
  const kinds = async () =>
    (await db.withOrg(orgId, (tx) => tx.select().from(alerts))).map((a) => [a.kind, a.severity]);
  const metrics = (chainId = RECORDS) =>
    logs.filter((l) => l.msg === "metrics" && l.data["chainId"] === chainId).at(-1)?.data;
  return { db, orgId, clock, now, worker, logs, kinds, metrics };
}

/** A record recorded `latency` seconds after it was queued, `ago` seconds before now. */
async function recorded(s: Awaited<ReturnType<typeof setup>>, ago: number, latency: number) {
  const h = hash();
  const at = s.clock.t - ago * 1000;
  await s.db.withOrg(s.orgId, async (tx) => {
    await tx.insert(chainOps).values({
      orgId: s.orgId,
      chainId: RECORDS,
      op: "record",
      recordHash: h,
      payload: {},
      state: "finalized",
      attempts: 1,
      nextAttemptAt: new Date(at - latency * 1000),
      createdAt: new Date(at - latency * 1000),
      updatedAt: new Date(at),
    });
    await tx.insert(chainRecords).values({
      orgId: s.orgId,
      recordHash: h,
      kind: 1,
      txHash: `0x${hash()}`,
      blockNumber: 100 + Math.floor(ago),
      blockHash: `0x${hash()}`,
      recordedAt: new Date(at),
      effective: 1,
      updatedAt: new Date(at),
    });
  });
  return h;
}

describe("alerts reach the operator", () => {
  test("each new alert is written to the log once, at its severity", async () => {
    const s = await setup();
    await s.db.withOrg(s.orgId, (tx) =>
      raiseAlert(tx, s.orgId, { kind: "test", severity: "critical", message: "Look" }, s.now()),
    );
    await s.worker.tick();
    await s.worker.tick();
    const sent = s.logs.filter((l) => l.msg === "alert");
    expect(sent).toEqual([
      {
        level: "error",
        msg: "alert",
        data: expect.objectContaining({
          org: "watched-lab",
          kind: "test",
          severity: "critical",
          message: "Look",
        }),
      },
    ]);
    const [row] = await s.db.withOrg(s.orgId, (tx) => tx.select().from(alerts));
    expect(row?.reportedAt).toBeInstanceOf(Date);
  });
});

describe("the queue and confirmation latency", () => {
  test("queue depth is measured; an operation waiting 15 minutes is a stalled queue", async () => {
    const s = await setup();
    const queue = (at: Date) =>
      s.db.withOrg(s.orgId, (tx) =>
        enqueueChainOp(
          tx,
          s.orgId,
          {
            op: "record",
            recordHash: hash(),
            payload: {
              kind: 1,
              purpose: 1,
              batchRef: ZERO_HASH,
              fileHash: ZERO_HASH,
              supersedes: ZERO_HASH,
            },
          },
          at,
        ),
      );
    await queue(s.now());
    await s.worker.tick();
    expect(s.metrics()).toMatchObject({ queued: 1, oldestQueuedSeconds: 0, inFlight: 0 });
    expect(await s.kinds()).toEqual([]);

    await queue(new Date(s.clock.t - 20 * 60_000));
    s.clock.t += 61_000;
    await s.worker.tick();
    expect(s.metrics()).toMatchObject({ queued: 2, oldestQueuedSeconds: 20 * 60 + 61 });
    expect(await s.kinds()).toEqual([["queue-stalled", "warning"]]);
  });

  test("latency over the last hour against the target: 95% within 60 seconds", async () => {
    const fast = await setup();
    for (let i = 0; i < 5; i++) await recorded(fast, 600 + i, 20);
    await fast.worker.tick();
    expect(fast.metrics()).toMatchObject({
      recorded1h: 5,
      p95ConfirmSeconds: 20,
      withinTargetShare: 1,
    });
    expect(await fast.kinds()).toEqual([]);

    const slow = await setup();
    for (let i = 0; i < 5; i++) await recorded(slow, 600 + i, i < 3 ? 20 : 180);
    await recorded(slow, 2 * 3600, 900); // older than an hour: not counted
    await slow.worker.tick();
    expect(slow.metrics()).toMatchObject({ recorded1h: 5, p95ConfirmSeconds: 180 });
    expect(slow.metrics()?.["withinTargetShare"]).toBeCloseTo(0.6);
    expect(await slow.kinds()).toEqual([["slow-confirmation", "warning"]]);
  });
});

describe("the seal (rule R3)", () => {
  test("a record not in a recorded seal after 48 hours is critical; a seal clears it", async () => {
    const s = await setup();
    await setSealer(s.db, s.orgId, {
      chainId: SEAL,
      registry: `0x${"22".repeat(20)}`,
      issuerId: 2,
      fromBlock: 1,
    });
    await recorded(s, 47 * 3600, 10);
    await s.worker.tick();
    expect(await s.kinds()).toEqual([]);

    s.clock.t += 2 * 3600_000;
    await s.worker.tick();
    expect(await s.kinds()).toEqual([["seal-overdue", "critical"]]);
    expect(s.logs.find((l) => l.msg === "alert")?.level).toBe("error");

    // Sealed: nothing waits any more.
    await s.db.withOrg(s.orgId, (tx) =>
      tx.insert(seals).values({
        orgId: s.orgId,
        sealHash: hash(),
        document: {},
        fromBlock: 1,
        toBlock: 1_000_000,
        chainId: SEAL,
        txHash: `0x${hash()}`,
        state: "finalized",
        createdAt: s.now(),
        recordedAt: s.now(),
      }),
    );
    s.clock.t += 61_000;
    await s.worker.tick();
    expect(s.logs.filter((l) => l.msg === "seal-lag").at(-1)?.data).toMatchObject({
      unsealedOldestSeconds: null,
    });
  });
});

describe("RPC endpoints (R2)", () => {
  test("a witness with the same finalized block agrees; another hash disagrees; far behind lags", async () => {
    const primary = port(RECORDS, 1000n, honest);
    expect(await checkEndpoint(primary, port(RECORDS, 1000n, honest), 50)).toEqual({
      state: "ok",
      block: 998n,
    });
    expect(
      await checkEndpoint(
        primary,
        port(RECORDS, 1000n, () => `0x${"ee".repeat(32)}`),
        50,
      ),
    ).toMatchObject({ state: "disagree", block: 998n });
    const behind = port(RECORDS, 900n, (n) => (n <= 900n ? honest(n) : undefined));
    expect(await checkEndpoint(primary, behind, 50)).toMatchObject({ state: "lag", behind: 100n });
    const slightly = port(RECORDS, 990n, (n) => (n <= 990n ? honest(n) : undefined));
    expect(await checkEndpoint(primary, slightly, 50)).toMatchObject({ state: "ok" });
    const broken = {
      ...port(RECORDS, 1000n, honest),
      block: async () => {
        throw new Error("connection refused");
      },
    } as unknown as ChainPort;
    expect(await checkEndpoint(primary, broken, 50)).toMatchObject({ state: "unreachable" });
    // A provider's error names its URL, key included; the alert and the log must not.
    const keyed = {
      ...broken,
      block: async () => {
        throw new HttpRequestError({
          url: "https://base.example-rpc.com/v2/SECRETKEY123",
          status: 503,
        });
      },
    } as unknown as ChainPort;
    const r = await checkEndpoint(primary, keyed, 50);
    expect(r).toMatchObject({ state: "unreachable" });
    expect(JSON.stringify(r)).not.toContain("SECRETKEY123");
    expect(JSON.stringify(r)).toContain("https://base.example-rpc.com/…");
  });

  test("the worker alerts every organization on a chain whose endpoints disagree", async () => {
    const primary = port(RECORDS, 1000n, honest);
    const liar = port(RECORDS, 1000n, () => `0x${"ee".repeat(32)}`);
    const s = await setup(new Map([[RECORDS, primary]]), new Map([[RECORDS, [liar]]]));
    await s.worker.tick();
    expect(await s.kinds()).toEqual([["rpc-disagreement", "critical"]]);
    expect(s.logs.find((l) => l.msg === "endpoints")?.data).toMatchObject({
      chainId: RECORDS,
      state: "disagree",
    });
    // Once a day per endpoint, however often it is seen.
    s.clock.t += 61_000;
    await s.worker.tick();
    expect(await s.kinds()).toHaveLength(1);
    const [row] = await s.db.withOrg(s.orgId, (tx) =>
      tx.select().from(alerts).where(eq(alerts.kind, "rpc-disagreement")),
    );
    expect(row?.message).toMatch(/give different hashes for block 998/);
  });
});

describe("T9: an unusual surge of records, as a misused key would make", () => {
  /** `perHour` intakes recorded every hour of the week before the last hour, and `lastHour` in it. */
  async function history(s: Awaited<ReturnType<typeof setup>>, perHour: number, lastHour: number) {
    const rows: number[] = [];
    for (let h = 1; h <= 7 * 24; h++) {
      for (let i = 0; i < perHour; i++) rows.push(s.clock.t - (h * 3600 + 60 + i) * 1000);
    }
    for (let i = 0; i < lastHour; i++) rows.push(s.clock.t - (60 + i) * 1000);
    await s.db.withOrg(s.orgId, async (tx) => {
      for (let i = 0; i < rows.length; i += 500) {
        await tx.insert(chainRecords).values(
          rows.slice(i, i + 500).map((at, j) => ({
            orgId: s.orgId,
            recordHash: hash(),
            kind: 1,
            txHash: `0x${hash()}`,
            blockNumber: i + j,
            blockHash: `0x${hash()}`,
            recordedAt: new Date(at),
            effective: 1,
            updatedAt: new Date(at),
          })),
        );
      }
    });
  }
  const volume = (s: Awaited<ReturnType<typeof setup>>) =>
    s.logs.filter((l) => l.msg === "volume").at(-1)?.data;

  test("sixty records in an hour from a lab that makes one an hour: an alert, once a day", async () => {
    const s = await setup();
    await history(s, 1, 60);
    await s.worker.tick();
    expect(volume(s)).toMatchObject({ lastHour: 60, baselinePerHour: 1 });
    expect(await s.kinds()).toEqual([["unusual-volume", "warning"]]);
    await s.worker.tick();
    expect(await s.kinds()).toHaveLength(1);
  });

  test("the same hour from a busy lab, or a small burst from a quiet one, is no alert", async () => {
    const busy = await setup();
    await history(busy, 20, 60);
    await busy.worker.tick();
    expect(await busy.kinds()).toEqual([]);
    const small = await setup();
    await history(small, 0, 30);
    await small.worker.tick();
    expect(volume(small)).toMatchObject({ lastHour: 30, baselinePerHour: 0 });
    expect(await small.kinds()).toEqual([]);
  });
});
