// Invariant I10 (spec 7.5): the contract's state, including every record's effective status,
// equals what core's replay rebuilds from the emitted events and block timestamps (8.5).
// Random action sequences from a seeded generator; every revert is expected and skipped.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { type Address, type Hex, keccak256, toHex } from "viem";
import { type IssuerState, type Log, replay } from "../../core/src/index.ts";

const SEQUENCES = Number(process.env["REPLAY_SEQUENCES"] ?? 6);
const STEPS = Number(process.env["REPLAY_STEPS"] ?? 80);

/** mulberry32: small, seeded, reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)] as T,
  };
}

const strip = (h: Hex) => h.slice(2).toLowerCase();
const lower = (a: Address) => a.toLowerCase();
const ZERO = `0x${"0".repeat(64)}` as Hex;
const hashes = Array.from({ length: 8 }, (_, i) => keccak256(toHex(`h${i}`)));
const batches = [ZERO, ...Array.from({ length: 3 }, (_, i) => keccak256(toHex(`b${i}`)))];
const files = Array.from({ length: 3 }, (_, i) => keccak256(toHex(`f${i}`)));

describe("I10: contract state equals core's replay of its events", async () => {
  for (let seq = 0; seq < SEQUENCES; seq++) {
    it(`random sequence ${seq} (${STEPS} steps)`, async () => {
      const { viem, networkHelpers } = await network.create();
      const reg = await viem.deployContract("CoaRegistry");
      const pub = await viem.getPublicClient();
      const wallets = (await viem.getWalletClients()).slice(0, 7);
      const accounts = wallets.map((w) => w.account);
      const [admin0, admin1] = accounts as [(typeof accounts)[0], (typeof accounts)[0]];
      const signers = accounts.slice(3, 7);
      const r = rng(1000 + seq);

      await reg.write.registerIssuer([keccak256(toHex("m0")), "u0"], { account: admin0 });
      await reg.write.registerIssuer([keccak256(toHex("m1")), ""], { account: admin1 });
      const ids = [1n, 2n];
      for (const id of ids) {
        for (const s of signers) {
          await reg.write.setSigner([id, s.address, 0, 0], {
            account: id === 1n ? admin0 : admin1,
          });
        }
      }

      const now = async () => Number((await pub.getBlock()).timestamp);
      const adminOf = async (id: bigint) => {
        const i = await reg.read.getIssuer([id]);
        return accounts.find((a) => lower(a.address) === lower(i.admin)) ?? admin0;
      };
      const attempt = async (fn: () => Promise<unknown>) => {
        try {
          await fn();
        } catch {
          // Reverts are part of the exploration.
        }
      };

      for (let step = 0; step < STEPS; step++) {
        const id = r.pick(ids);
        const action = r.int(11);
        const signer = r.pick(signers);
        const h = r.pick(hashes);
        if (action === 0) {
          await networkHelpers.time.increase(r.int(3 * 86400));
        } else if (action <= 3) {
          const kind = 1 + r.int(5);
          const coa = kind === 2;
          const plain = kind === 1 || kind === 4;
          const input = {
            kind,
            purpose: coa || plain ? 1 + r.int(5) : 0,
            recordHash: h,
            batchRef: coa || plain ? r.pick(batches) : ZERO,
            fileHash: coa ? r.pick(files) : ZERO,
            supersedes: coa && r.int(3) === 0 ? r.pick(hashes) : ZERO,
          };
          await attempt(() => reg.write.record([id, input], { account: signer }));
        } else if (action === 4) {
          // Compromise: invalidate a record's signer from that record's time.
          const [rec] = await reg.read.getRecord([id, h]);
          if (rec.kind !== 0) {
            await attempt(async () =>
              reg.write.invalidateSigner([id, rec.signer, rec.recordedAt], {
                account: await adminOf(id),
              }),
            );
          }
        } else if (action === 5) {
          // Re-record an existing record identically: re-attests if void.
          const [rec] = await reg.read.getRecord([id, h]);
          if (rec.kind !== 0) {
            const input = {
              kind: rec.kind,
              purpose: rec.purpose,
              recordHash: h,
              batchRef: rec.batchRef,
              fileHash: rec.fileHash,
              supersedes: rec.supersedes,
            };
            await attempt(() => reg.write.record([id, input], { account: signer }));
          }
        } else if (action === 6) {
          await attempt(async () =>
            reg.write.revoke([id, h, 1 + r.int(5), r.pick(hashes)], {
              account: r.int(2) === 0 ? await adminOf(id) : signer,
            }),
          );
        } else if (action === 7) {
          const t = await now();
          await attempt(async () =>
            reg.write.setSigner(
              [id, signer.address, 0, r.int(2) === 0 ? 0 : t + r.int(4 * 86400)],
              {
                account: await adminOf(id),
              },
            ),
          );
        } else if (action === 8) {
          await attempt(async () =>
            reg.write.setIssuerMetadata([id, r.pick(hashes), `uri-${r.int(3)}`], {
              account: await adminOf(id),
            }),
          );
        } else if (action === 9) {
          await attempt(async () =>
            reg.write.transferIssuerAdmin([id, r.pick(accounts).address], {
              account: await adminOf(id),
            }),
          );
        } else {
          const pending = (await reg.read.getIssuer([id])).pendingAdmin;
          const acct = accounts.find((a) => lower(a.address) === lower(pending));
          if (acct) await attempt(() => reg.write.acceptIssuerAdmin([id], { account: acct }));
        }
      }

      // Every log the registry emitted, with its block's timestamp.
      const raw = await pub.getLogs({ address: reg.address, fromBlock: 0n });
      const times = new Map<bigint, number>();
      const logs: Log[] = [];
      for (const l of raw) {
        if (!times.has(l.blockNumber)) {
          times.set(
            l.blockNumber,
            Number((await pub.getBlock({ blockNumber: l.blockNumber })).timestamp),
          );
        }
        logs.push({
          blockNumber: Number(l.blockNumber),
          blockTimestamp: times.get(l.blockNumber) as number,
          logIndex: l.logIndex,
          topics: l.topics.map((t) => strip(t)),
          data: strip(l.data),
        });
      }

      let records = 0;
      let voids = 0;
      for (const id of ids) {
        const mine = logs.filter((l) => BigInt(`0x${l.topics[1]}`) === id);
        const state: IssuerState = replay(mine, Number(id));

        const issuer = await reg.read.getIssuer([id]);
        assert.deepEqual(state.issuer, {
          admin: lower(issuer.admin),
          pendingAdmin: lower(issuer.pendingAdmin),
          registeredAt: issuer.registeredAt,
          metadataHash: strip(issuer.metadataHash),
          metadataURI: issuer.metadataURI,
        });
        for (const a of accounts) {
          const s = await reg.read.getSigner([id, a.address]);
          assert.deepEqual(state.signer(lower(a.address)), {
            validFrom: s.validFrom,
            validUntil: s.validUntil,
            invalidFrom: s.invalidFrom,
          });
        }
        for (const h of hashes) {
          const [rec, change, re, effective] = await reg.read.getRecord([id, h]);
          const core = state.getRecord(strip(h));
          if (rec.kind === 0) {
            assert.equal(core, undefined, `record ${h} exists only in replay`);
            continue;
          }
          records++;
          if (effective === 4) voids++;
          assert.ok(core, `record ${h} missing from replay`);
          assert.deepEqual(core, {
            record: {
              batchRef: strip(rec.batchRef),
              fileHash: strip(rec.fileHash),
              supersedes: strip(rec.supersedes),
              recordedAt: rec.recordedAt,
              signer: lower(rec.signer),
              kind: rec.kind,
              status: rec.status,
              purpose: rec.purpose,
            },
            change: {
              ref: strip(change.ref),
              at: change.at,
              by: lower(change.by),
              reasonCode: change.reasonCode,
            },
            reattest: { signer: lower(re.signer), at: re.at },
            effective,
          });
        }
        for (const f of files) {
          const onChain = await reg.read.recordHashByFile([id, f]);
          assert.equal(state.recordHashByFile(strip(f)) ?? strip(ZERO), strip(onChain));
        }
        for (const b of batches.slice(1)) {
          const onChain = await reg.read.batchRecords([id, b, 0n, 100n]);
          assert.deepEqual(state.batchRecords(strip(b)), onChain.map(strip));
        }
      }
      assert.ok(records > 0, "the sequence recorded nothing");
      console.log(`    sequence ${seq}: ${logs.length} logs, ${records} records, ${voids} void`);
    });
  }
});
