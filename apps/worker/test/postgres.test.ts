// On real PostgreSQL (plan P4.11; CI's Linux job sets DATABASE_URL): two worker processes, each
// with its own connection pool, sharing one signer, never double-send.
import { randomBytes } from "node:crypto";
import { LocalKeySigner } from "@vcoa/chain";
import { generateId26, ZERO_HASH } from "@vcoa/core";
import {
  alerts,
  chainOps,
  chainTxs,
  createOrganization,
  type Database,
  enqueueChainOp,
  intakes,
  openDatabase,
} from "@vcoa/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AnchorWorker } from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

const url = process.env["DATABASE_URL"];

describe.skipIf(!url)("on real PostgreSQL", () => {
  let chain: LocalChain;
  const dbs: Database[] = [];
  beforeAll(async () => {
    chain = await startChain();
  }, 120_000);
  afterAll(async () => {
    chain?.stop();
    for (const db of dbs) await db.close();
  });

  test("two workers with one signer: every record sent once, every nonce used once", async () => {
    const a = await openDatabase({ url: url as string });
    const b = await openDatabase({ url: url as string });
    dbs.push(a, b);
    const signer = LocalKeySigner.random();
    const { issuerId } = await chain.issuer(signer);
    const tag = randomBytes(4).toString("hex");
    let t = Date.parse("2026-11-10T15:00:00Z");
    const now = () => new Date(t);
    const orgId = await createOrganization(
      a,
      {
        slug: `pg-${tag}`,
        name: "Postgres Lab",
        chainId: chain.chainId,
        registry: chain.registry,
        issuerId,
        domain: `pg-${tag}.example`,
        verifyBaseUrl: `https://verify.pg-${tag}.example`,
      },
      now(),
    );
    const hashes: string[] = [];
    await a.withOrg(orgId, async (tx) => {
      for (let i = 0; i < 30; i++) {
        const h = randomBytes(32).toString("hex");
        hashes.push(h);
        await tx.insert(intakes).values({
          orgId,
          intakeId: generateId26(),
          record: { test: i },
          recordHash: h,
          purpose: "compliance",
          receivedAt: now(),
          state: "queued",
          createdBy: "test",
          createdAt: now(),
        });
        await enqueueChainOp(
          tx,
          orgId,
          {
            op: "record",
            recordHash: h,
            payload: {
              kind: 1,
              purpose: 1,
              batchRef: ZERO_HASH,
              fileHash: ZERO_HASH,
              supersedes: ZERO_HASH,
            },
          },
          now(),
        );
      }
    });

    const worker = (db: Database) =>
      new AnchorWorker({
        db,
        chains: new Map([[chain.chainId, chain.port]]),
        signerFor: async (org) => (org.id === orgId ? signer : undefined),
        config: { maxBatch: 7 },
        now,
        log: () => {},
      });
    const w1 = worker(a);
    const w2 = worker(b);
    t += 5000;
    for (let i = 0; i < 16; i++) await Promise.all([w1.tick(), w2.tick()]);

    const { ops, txs, raised } = await a.withOrg(orgId, async (tx) => ({
      ops: await tx.select().from(chainOps),
      txs: await tx.select().from(chainTxs),
      raised: await tx.select().from(alerts),
    }));
    expect(ops.every((o) => o.state === "confirmed")).toBe(true);
    // 30 operations at 7 a batch: 5 transactions, each mined, no replacements, no drops.
    expect(txs.map((x) => x.state)).toEqual(["mined", "mined", "mined", "mined", "mined"]);
    expect(new Set(txs.map((x) => x.nonce)).size).toBe(txs.length);
    expect(raised.map((x) => x.kind).filter((k) => k !== "signer-changed")).toEqual([]);
    const latest = await chain.port.latestBlock();
    for (const h of hashes) {
      const recorded = (await chain.port.events(chain.registry, issuerId, 0n, latest, h)).filter(
        (e) => e.name === "Recorded",
      );
      expect(recorded, h).toHaveLength(1);
    }
  });
});
