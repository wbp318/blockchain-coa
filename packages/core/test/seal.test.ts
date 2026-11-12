import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, test } from "vitest";
import {
  encodeRegistryLog,
  KIND,
  type Log,
  MerkleTree,
  ProtocolError,
  ReplayChain,
  recordHash,
  type SealDocument,
  type SealProof,
  sealLeafHash,
  sealRoot,
  sha256Hex,
  type VerificationResult,
  verify,
  verifySealLeafList,
  walkSealChain,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { ADMIN, ISSUED, S1, World } from "./world.ts";

const SEAL_REGISTRY = `0x${"22".repeat(20)}`;
const sealer = { chainId: 1, registry: SEAL_REGISTRY, issuerId: 7 };

describe("seal leaf hash (8.5)", () => {
  test("SHA-256 over block number, timestamp, log index, topic count, topics, data", () => {
    const log: Log = {
      blockNumber: 0x0102,
      blockTimestamp: 0x0a0b0c0d,
      logIndex: 3,
      topics: ["11".repeat(32), "22".repeat(32)],
      data: "abcd",
    };
    const bytes = concatBytes(
      hexToBytes("0000000000000102"),
      hexToBytes("000000000a0b0c0d"),
      hexToBytes("00000003"),
      hexToBytes("02"),
      hexToBytes("11".repeat(32)),
      hexToBytes("22".repeat(32)),
      hexToBytes("abcd"),
    );
    expect(sealLeafHash(log)).toBe(sha256Hex(bytes));
  });

  test("every field changes the leaf", () => {
    const log: Log = {
      blockNumber: 1,
      blockTimestamp: 2,
      logIndex: 3,
      topics: ["11".repeat(32)],
      data: "",
    };
    const base = sealLeafHash(log);
    expect(sealLeafHash({ ...log, blockNumber: 9 })).not.toBe(base);
    expect(sealLeafHash({ ...log, blockTimestamp: 9 })).not.toBe(base);
    expect(sealLeafHash({ ...log, logIndex: 9 })).not.toBe(base);
    expect(sealLeafHash({ ...log, topics: ["12".repeat(32)] })).not.toBe(base);
    expect(sealLeafHash({ ...log, data: "00" })).not.toBe(base);
  });
});

/** Seal everything in the world's records log, and record the seal on a seal registry. */
function sealed(w: World, opts: { sealAt?: number } = {}) {
  const logs = w.logs();
  const seal: SealDocument = {
    type: "seal",
    v: 1,
    issuer: { ...issuer },
    fromBlock: logs[0]?.blockNumber as number,
    toBlock: logs.at(-1)?.blockNumber as number,
    count: logs.length,
    root: sealRoot(logs),
  };
  const sealHash = recordHash(seal);
  const at = opts.sealAt ?? ISSUED + 86400;
  const sealLogs = [
    {
      name: "IssuerRegistered",
      issuerId: 7,
      admin: ADMIN,
      metadataHash: "c".repeat(64),
      metadataURI: "",
    },
    { name: "SignerSet", issuerId: 7, signer: S1, validFrom: at - 100, validUntil: 0 },
    {
      name: "Recorded",
      issuerId: 7,
      recordHash: sealHash,
      batchRef: "0".repeat(64),
      kind: KIND.Seal,
      purpose: 0,
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
      signer: S1,
    },
  ].map((e, i) =>
    encodeRegistryLog(e as never, { blockNumber: 10 + i, logIndex: 0, blockTimestamp: at - 2 + i }),
  );
  const tree = new MerkleTree(logs.map((l) => hexToBytes(sealLeafHash(l))));
  const index = logs.findIndex((l) => l.topics[2] === w.coaHash);
  const proof: SealProof = {
    seal,
    log: logs[index] as Log,
    index,
    path: tree.proof(index).map(bytesToHex),
    anchor: { ...sealer, txHash: `0x${"7".repeat(64)}` },
  };
  const deps = w.deps();
  const chain = new ReplayChain(
    { [`${issuer.chainId}:${issuer.registry}`]: w.logs(), [`1:${SEAL_REGISTRY}`]: sealLogs },
    { finalizedTimestamp: w.finalized },
  );
  return { seal, sealHash, proof, logs, deps: { ...deps, chain } };
}

const sealCheck = (r: VerificationResult) => r.extended.find((c) => c.id === "seal.inclusion");

describe("seal.inclusion in verify()", () => {
  test("a valid seal proof passes and reports when the record was made and when sealed", async () => {
    const w = new World();
    w.now = ISSUED + 3 * 86400;
    const { proof, deps } = sealed(w);
    const r = await verify(w.linkInput(w.bundle({ seals: [proof] })), w.trust(), deps);
    expect(r.verdict).toBe("VALID");
    expect(sealCheck(r)).toMatchObject({
      outcome: "pass",
      values: { recordedAt: ISSUED + 60, sealedAt: ISSUED + 86400 },
    });
  });

  test.each<[string, (p: SealProof) => void]>([
    ["a seal for another issuer", (p) => (p.seal.issuer.issuerId = 2)],
    ["a log that is not this record's", (p) => (p.log.topics[2] = "f".repeat(64))],
    [
      "a log whose data differs from the on-chain record",
      (p) => (p.log.data = `${p.log.data.slice(0, -2)}00`),
    ],
    ["a log time that is not the record's", (p) => (p.log.blockTimestamp += 1)],
    ["a wrong path", (p) => (p.path[0] = "0".repeat(64))],
    ["a wrong index", (p) => (p.index = (p.index + 1) % p.seal.count)],
    ["a seal document not recorded on the seal chain", (p) => (p.seal.root = "0".repeat(64))],
  ])("%s fails", async (_, mutate) => {
    const w = new World();
    const { proof, deps } = sealed(w);
    const p = JSON.parse(JSON.stringify(proof)) as SealProof;
    mutate(p);
    const r = await verify(w.linkInput(w.bundle({ seals: [p] })), w.trust(), deps);
    expect(r.verdict).toBe("VALID");
    expect(sealCheck(r)?.outcome).toBe("fail");
  });

  test("a proof from a sealer outside the trust configuration is ignored", async () => {
    const w = new World();
    w.now = ISSUED + 3 * 86400;
    const { proof, deps } = sealed(w);
    const p = { ...proof, anchor: { ...proof.anchor, issuerId: 99 } };
    const r = await verify(w.linkInput(w.bundle({ seals: [p] })), w.trust(), deps);
    expect(sealCheck(r)?.outcome).toBe("warn");
  });

  test("explicit sealers in the trust configuration replace the metadata's", async () => {
    const w = new World();
    const { proof, deps } = sealed(w);
    const r = await verify(
      w.linkInput(w.bundle({ seals: [proof] })),
      w.trust({ sealers: [{ ...sealer, issuerId: 8 }] }),
      deps,
    );
    expect(sealCheck(r)?.outcome).not.toBe("pass");
  });
});

describe("leaf lists and recomputing a seal", () => {
  test("the published leaf list rebuilds the root", () => {
    const w = new World();
    const { seal, logs } = sealed(w);
    expect(verifySealLeafList(seal, logs)).toEqual({ ok: true });
  });

  test("a snapshot gives an issuer's logs in a block range, which rebuild the seal's root", async () => {
    const w = new World();
    const { seal, logs } = sealed(w);
    const chain = new ReplayChain(
      { [`${issuer.chainId}:${issuer.registry}`]: logs },
      { finalizedTimestamp: w.finalized },
    );
    const snap = await chain.snapshot(issuer.chainId, issuer.registry);
    const got = await snap.logs?.(issuer.issuerId, seal.fromBlock, seal.toBlock);
    expect(got).toEqual(logs);
    expect(sealRoot(got ?? [])).toBe(seal.root);
    expect(await snap.logs?.(issuer.issuerId, seal.toBlock + 1, seal.toBlock + 100)).toEqual([]);
    expect(await snap.logs?.(issuer.issuerId + 1, seal.fromBlock, seal.toBlock)).toEqual([]);
  });

  test("altering any stored log breaks the rebuilt root", () => {
    const w = new World();
    const { seal, logs } = sealed(w);
    const altered = logs.map((l) => ({ ...l, topics: [...l.topics] }));
    (altered[2] as Log).data = `${(altered[2] as Log).data.slice(0, -2)}ff`;
    expect(verifySealLeafList(seal, altered)).toEqual({ ok: false, reason: "root does not match" });
  });

  test("a list with a missing log, a log outside the range, or another issuer's log is rejected", () => {
    const w = new World();
    const { seal, logs } = sealed(w);
    expect(verifySealLeafList(seal, logs.slice(1)).ok).toBe(false);
    expect(verifySealLeafList({ ...seal, toBlock: seal.toBlock - 1 }, logs).ok).toBe(false);
    const foreign = logs.map((l, i) =>
      i === 0 ? { ...l, topics: [l.topics[0] as string, `${"0".repeat(63)}2`] } : l,
    );
    expect(verifySealLeafList(seal, foreign).ok).toBe(false);
    expect(verifySealLeafList(seal, [...logs].reverse()).ok).toBe(false);
  });

  test("an empty range has no root", () => {
    expect(() => sealRoot([])).toThrow(ProtocolError);
  });
});

describe("walking a chain of seals", () => {
  const doc = (fromBlock: number, toBlock: number, prev?: SealDocument): SealDocument => ({
    type: "seal",
    v: 1,
    issuer: { ...issuer },
    fromBlock,
    toBlock,
    count: 1,
    root: sha256Hex(new Uint8Array([fromBlock & 0xff])),
    ...(prev ? { prev: recordHash(prev) } : {}),
  });

  test("a linked, contiguous chain from the registration block", () => {
    const a = doc(100, 199);
    const b = doc(200, 350, a);
    const c = doc(351, 400, b);
    const r = walkSealChain([c, a, b], { firstBlock: 100 });
    expect(r.chain).toEqual([a, b, c]);
    expect(r.conflicts).toEqual([]);
    expect(r.breaks).toEqual([]);
  });

  test("overlapping seals are a conflict", () => {
    const a = doc(100, 199);
    const b = doc(200, 350, a);
    const rival = doc(200, 300, a);
    const r = walkSealChain([a, b, rival], { firstBlock: 100 });
    expect(r.conflicts).toHaveLength(1);
  });

  test("a gap, a wrong prev, or a wrong first block is a break", () => {
    const a = doc(100, 199);
    expect(walkSealChain([a, doc(201, 300, a)], { firstBlock: 100 }).breaks).toHaveLength(1);
    expect(
      walkSealChain([a, doc(200, 300, doc(1, 2))], { firstBlock: 100 }).breaks.length,
    ).toBeGreaterThan(0);
    expect(walkSealChain([a], { firstBlock: 90 }).breaks).toHaveLength(1);
  });
});
