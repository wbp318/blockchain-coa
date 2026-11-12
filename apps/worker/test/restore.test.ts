// The backup and restore rehearsal (spec 9.8; plan P8.8), on a local chain with the API and the
// worker: a lab works, its database is backed up mid-stream, it keeps working, then the database is
// lost and restored from the backup. The reconcile tool, with the registry as the cross-check,
// finds what the backup missed, repairs what it can, and reports what it cannot; afterwards the
// worker carries on without recording anything twice.
import { LocalKeySigner } from "@vcoa/chain";
import { ZERO_HASH } from "@vcoa/core";
import {
  chainOps,
  chainRecords,
  chainTxs,
  coas,
  type Database,
  enqueueChainOp,
  intakes,
  openDatabase,
  organizations,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Hex } from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { coaFlow, makeEnv } from "../../api/test/helpers.ts";
import { AnchorWorker, reconcile, type WorkerOrg } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

let chain: LocalChain;
beforeAll(async () => {
  chain = await startChain();
}, 120_000);
afterAll(() => chain?.stop());

const kinds = (r: { differences: { kind: string }[] }) => r.differences.map((d) => d.kind).sort();

describe("backup and restore, with the chain as the cross-check", () => {
  test("a restored database is rebuilt from the registry; nothing is recorded twice", async () => {
    const signer = LocalKeySigner.random();
    const { issuerId } = await chain.issuer(signer);
    const env = await makeEnv({
      org: {
        slug: "restored-lab",
        chainId: chain.chainId,
        registry: chain.registry,
        issuerId,
        domain: "verify.restored.example",
        verifyBaseUrl: "https://verify.restored.example",
      },
    });
    const workerOn = (db: Database) =>
      new AnchorWorker({
        db,
        chains: new Map([[chain.chainId, chain.port]]),
        signerFor: async () => signer,
        now: env.clock.now,
        log: () => {},
      });
    const settle = async (db: Database) => {
      const w = workerOn(db);
      env.clock.advance(5);
      for (let i = 0; i < 4; i++) await w.tick();
    };
    const recordHashOf = async (db: Database, coaId: string) =>
      (
        await db.withOrg(env.orgId, (tx) =>
          tx.select({ h: coas.recordHash }).from(coas).where(eq(coas.coaId, coaId)),
        )
      )[0]?.h as string;

    // Before the backup: one sample and COA recorded; a second pair approved, still queued.
    const first = await coaFlow(env, "approved", "a");
    await settle(env.db);
    const second = await coaFlow(env, "approved", "b");
    const backup = await (env.db.dump as NonNullable<Database["dump"]>)();

    // After it: the second pair lands, the first COA is withdrawn, a third pair is recorded.
    await settle(env.db);
    expect(
      (
        await first.ap.post(`/api/v1/coas/${first.coaId}/revoke`, {
          reasonCode: 1,
          reason: "error",
        })
      ).status,
    ).toBe(200);
    await settle(env.db);
    const third = await coaFlow(env, "approved", "c");
    await settle(env.db);

    // The database is lost; the backup is restored.
    const restored = await openDatabase({ loadDataDir: backup });
    const [row] = await restored.asSystem((tx) =>
      tx.select().from(organizations).where(eq(organizations.id, env.orgId)),
    );
    const org: WorkerOrg = {
      id: env.orgId,
      slug: "restored-lab",
      chainId: chain.chainId,
      registry: row?.registry as Hex,
      issuerId,
      settings: {},
    };
    const check = (fix: boolean) =>
      reconcile(restored, org, chain.port, { fromBlock: 0n, fix, now: env.clock.now() });

    const found = await check(false);
    expect(found.onChain).toBe(6);
    expect(found.inDatabase).toBe(2);
    expect(kinds(found)).toEqual([
      "not-in-database", // the second pair, which landed after the backup
      "not-in-database",
      "status-differs", // the first COA, withdrawn after the backup
      "unknown-to-service", // the third pair: made after the backup, its data lost
      "unknown-to-service",
    ]);
    const firstHash = await recordHashOf(env.db, first.coaId);
    const thirdHash = await recordHashOf(env.db, third.coaId);
    expect(found.differences.find((d) => d.kind === "status-differs")?.recordHash).toBe(firstHash);
    expect(
      found.differences.filter((d) => d.kind === "unknown-to-service").map((d) => d.recordHash),
    ).toContain(thirdHash);
    expect(found.differences.every((d) => !d.fixed)).toBe(true);

    // Fixed from the chain: the second pair recorded, the first COA withdrawn on record.
    const fixed = await check(true);
    expect(fixed.differences.filter((d) => d.fixed)).toHaveLength(3);
    const state = await restored.withOrg(env.orgId, async (tx) => ({
      coa: (await tx.select().from(coas).where(eq(coas.coaId, second.coaId)))[0]?.state,
      intake: (
        await tx.select().from(intakes).where(eq(intakes.intakeId, second.intake.intakeId))
      )[0]?.state,
      records: await tx.select().from(chainRecords),
    }));
    expect(state.coa).toBe("recorded");
    expect(state.intake).toBe("recorded");
    expect(state.records).toHaveLength(4);
    expect(state.records.find((r) => r.recordHash === firstHash)?.effective).toBe(3);
    expect(kinds(await check(false))).toEqual(["unknown-to-service", "unknown-to-service"]);

    // The worker on the restored database carries on, and sends nothing already on the chain.
    const txsBefore = (await restored.withOrg(env.orgId, (tx) => tx.select().from(chainTxs)))
      .length;
    await settle(restored);
    expect((await restored.withOrg(env.orgId, (tx) => tx.select().from(chainTxs))).length).toBe(
      txsBefore,
    );

    // A record the database says is recorded but the chain does not have: re-queued and sent.
    const lost = "ab".repeat(32);
    await restored.withOrg(env.orgId, async (tx) => {
      const id = await enqueueChainOp(
        tx,
        env.orgId,
        {
          op: "record",
          recordHash: lost,
          payload: {
            kind: 1,
            purpose: 1,
            batchRef: ZERO_HASH,
            fileHash: ZERO_HASH,
            supersedes: ZERO_HASH,
          },
        },
        env.clock.now(),
      );
      await tx
        .update(chainOps)
        .set({
          state: "confirmed",
          txHash: `0x${"99".repeat(32)}`,
          blockNumber: 1,
          blockHash: `0x${"98".repeat(32)}`,
        })
        .where(eq(chainOps.id, id));
      await tx.insert(chainRecords).values({
        orgId: env.orgId,
        recordHash: lost,
        kind: 1,
        txHash: `0x${"99".repeat(32)}`,
        blockNumber: 1,
        blockHash: `0x${"98".repeat(32)}`,
        recordedAt: env.clock.now(),
        effective: 1,
        updatedAt: env.clock.now(),
      });
    });
    const missing = await check(true);
    expect(missing.differences.find((d) => d.recordHash === lost)).toMatchObject({
      kind: "not-on-chain",
      fixed: true,
    });
    await settle(restored);
    expect(await chain.port.record(chain.registry, issuerId, lost)).toMatchObject({ kind: 1 });
    expect(kinds(await check(false))).toEqual(["unknown-to-service", "unknown-to-service"]);
  }, 180_000);
});
