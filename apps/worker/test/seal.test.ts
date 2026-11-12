// The Ethereum seal, made by the worker (spec 8.5, 9.3; plan P8.6), on two local chains: a records
// chain and a seal chain with its own chain id. Each period the worker seals the issuer's finalized
// logs since the last seal, chained to it, and records the seal on the seal chain as the lab's own
// sealer, through the same outbox as every other operation.
import { randomBytes } from "node:crypto";
import { LocalKeySigner } from "@vcoa/chain";
import {
  KIND,
  recordHash,
  type SealDocument,
  sealRoot,
  verifySealLeafList,
  walkSealChain,
  ZERO_HASH,
} from "@vcoa/core";
import {
  chainOps,
  chainRecords,
  createOrganization,
  type Database,
  enqueueChainOp,
  openDatabase,
  type RecordPayload,
  sealLeaves,
  seals,
  setSealer,
} from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import type { Hex } from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AnchorWorker } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

const SEAL_CHAIN_ID = 31338;
const HOUR = 3600;

let records: LocalChain;
let sealing: LocalChain;
beforeAll(async () => {
  [records, sealing] = await Promise.all([startChain(), startChain({ chainId: SEAL_CHAIN_ID })]);
  // Every block final at once, as the local node has it.
  records.port.finalized = undefined;
  sealing.port.finalized = undefined;
}, 180_000);
afterAll(() => {
  records?.stop();
  sealing?.stop();
});

const hash = () => randomBytes(32).toString("hex");

/** An organization on the records chain that seals into the seal chain, and a worker for it. */
async function setup() {
  const db: Database = await openDatabase();
  const signer = LocalKeySigner.random();
  const { issuerId } = await records.issuer(signer);
  // The lab's own issuer on the seal chain, with the same signer authorized (spec 10.2).
  const { issuerId: sealIssuerId } = await sealing.issuer(signer);
  const registered = (
    await records.port.events(records.registry, issuerId, 0n, await records.port.latestBlock())
  ).find((e) => e.name === "IssuerRegistered");
  const clock = { t: Date.parse("2026-11-12T00:30:00Z") };
  const now = () => new Date(clock.t);
  const orgId = await createOrganization(
    db,
    {
      slug: "sealing-lab",
      name: "Sealing Lab",
      chainId: records.chainId,
      registry: records.registry,
      issuerId,
      domain: "verify.sealinglab.example",
      verifyBaseUrl: "https://verify.sealinglab.example",
    },
    now(),
  );
  await setSealer(db, orgId, {
    chainId: SEAL_CHAIN_ID,
    registry: sealing.registry,
    issuerId: sealIssuerId,
    fromBlock: Number(registered?.blockNumber),
  });
  const worker = new AnchorWorker({
    db,
    chains: new Map([
      [records.chainId, records.port],
      [SEAL_CHAIN_ID, sealing.port],
    ]),
    signerFor: async () => signer,
    config: { sealIntervalSeconds: HOUR, batchWaitSeconds: 0 },
    now,
    log: () => {},
  });
  const record = () =>
    db.withOrg(orgId, (tx) =>
      enqueueChainOp(
        tx,
        orgId,
        {
          op: "record",
          recordHash: hash(),
          payload: {
            kind: 1,
            purpose: 1,
            batchRef: ZERO_HASH,
            fileHash: ZERO_HASH,
            supersedes: ZERO_HASH,
          } satisfies RecordPayload,
        },
        now(),
      ),
    );
  /** Ticks until the outbox is quiet: send, mine, confirm, finalize, on both chains. */
  const settle = async () => {
    for (let i = 0; i < 6; i++) await worker.tick();
  };
  const sealRows = () =>
    db.withOrg(orgId, (tx) => tx.select().from(seals).orderBy(asc(seals.fromBlock)));
  const leaves = (sealHash: string) =>
    db.withOrg(orgId, async (tx) =>
      (
        await tx
          .select()
          .from(sealLeaves)
          .where(eq(sealLeaves.sealHash, sealHash))
          .orderBy(asc(sealLeaves.leafIndex))
      ).map((l) => l.log as Parameters<typeof sealRoot>[0][number]),
    );
  return {
    db,
    orgId,
    issuerId,
    sealIssuerId,
    firstBlock: Number(registered?.blockNumber),
    clock,
    worker,
    record,
    settle,
    sealRows,
    leaves,
  };
}

describe("the worker's seals", () => {
  test("a period's finalized logs, sealed and recorded on the seal chain as the lab's sealer", async () => {
    const s = await setup();
    await s.record();
    await s.record();
    await s.settle();

    const [row] = await s.sealRows();
    expect(row).toBeDefined();
    const seal = row?.document as SealDocument;
    expect(seal).toMatchObject({
      type: "seal",
      v: 1,
      issuer: { chainId: records.chainId, registry: records.registry, issuerId: s.issuerId },
      fromBlock: s.firstBlock,
    });
    expect(seal.prev).toBeUndefined();
    expect(row?.sealHash).toBe(recordHash(seal));

    // The leaf list is every log of the issuer in the range, rebuilding the root.
    const leaves = await s.leaves(row?.sealHash as string);
    expect(verifySealLeafList(seal, leaves)).toEqual({ ok: true });
    const fromChain = await records.port.logs(
      records.registry,
      s.issuerId,
      BigInt(seal.fromBlock),
      BigInt(seal.toBlock),
    );
    expect(sealRoot(fromChain)).toBe(seal.root);
    expect(leaves).toHaveLength(seal.count);

    // Recorded on the seal chain, kind Seal, under the lab's own issuer there; finalized.
    const onSealChain = await sealing.port.record(
      sealing.registry,
      s.sealIssuerId,
      row?.sealHash as string,
    );
    expect(onSealChain?.kind).toBe(KIND.Seal);
    expect(row).toMatchObject({ state: "finalized", chainId: SEAL_CHAIN_ID });
    expect(row?.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(row?.recordedAt).toBeInstanceOf(Date);

    // A seal is not one of the lab's records, and the sealer's registry entry is not the console's.
    const recorded = await s.db.withOrg(s.orgId, (tx) => tx.select().from(chainRecords));
    expect(recorded.map((r) => r.recordHash)).not.toContain(row?.sealHash);
    expect(recorded).toHaveLength(2);
    const ops = await s.db.withOrg(s.orgId, (tx) => tx.select().from(chainOps));
    expect(ops.find((o) => o.recordHash === row?.sealHash)?.chainId).toBe(SEAL_CHAIN_ID);
  }, 120_000);

  test("one seal a period; an empty range waits; the next seal follows the last", async () => {
    const s = await setup();
    await s.record();
    await s.settle();
    expect(await s.sealRows()).toHaveLength(1);

    // The same period: nothing new, even with new records.
    await s.record();
    await s.settle();
    expect(await s.sealRows()).toHaveLength(1);

    // The next period seals what came since, chained to the first.
    s.clock.t += HOUR * 1000;
    await s.settle();
    const rows = await s.sealRows();
    expect(rows).toHaveLength(2);
    const [first, second] = rows.map((r) => r.document as SealDocument) as [
      SealDocument,
      SealDocument,
    ];
    expect(second.fromBlock).toBe(first.toBlock + 1);
    expect(second.prev).toBe(recordHash(first));
    expect(walkSealChain([first, second], { firstBlock: s.firstBlock })).toMatchObject({
      breaks: [],
      conflicts: [],
    });

    // A period with no events makes no seal; its blocks go into the next.
    s.clock.t += HOUR * 1000;
    await sealing.mine(1);
    await records.mine(3);
    await s.settle();
    expect(await s.sealRows()).toHaveLength(2);
    await s.record();
    s.clock.t += HOUR * 1000;
    await s.settle();
    const third = (await s.sealRows())[2]?.document as SealDocument;
    expect(third.fromBlock).toBe(second.toBlock + 1);
    expect(third.prev).toBe(recordHash(second));
  }, 180_000);

  test("a seal waiting to be recorded holds back the next", async () => {
    const s = await setup();
    const org = {
      id: s.orgId,
      slug: "sealing-lab",
      chainId: records.chainId,
      registry: records.registry as Hex,
      issuerId: s.issuerId,
      settings: {},
      seal: {
        chainId: SEAL_CHAIN_ID,
        registry: sealing.registry as Hex,
        issuerId: s.sealIssuerId,
        fromBlock: s.firstBlock,
      },
    };
    // The records chain only: the seal is made, but its sealer never runs.
    const recordAll = async () => {
      for (let i = 0; i < 3; i++) await s.worker.runOrg(org, records.port);
    };
    await s.record();
    await recordAll();
    await s.worker.seal(org, records.port);
    const [queued] = await s.sealRows();
    expect(queued?.state).toBe("queued");
    // A new period and a new record, before the first seal is recorded: no second seal.
    s.clock.t += HOUR * 1000;
    await s.record();
    await recordAll();
    await s.worker.seal(org, records.port);
    expect(await s.sealRows()).toHaveLength(1);
  }, 120_000);
});
