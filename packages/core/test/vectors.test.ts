// Core must reproduce every committed test vector. A failure here means core's behaviour
// changed; that is a protocol change (PLAN.md ground rule 4), not a vector to regenerate.
import { readdirSync, readFileSync } from "node:fs";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, test } from "vitest";
import {
  batchRefMessage,
  bytesToId26,
  canonicalBytes,
  canonicalize,
  hashLeaf,
  MerkleTree,
  normalizeId26,
  normalizeTrackingId,
  ProtocolError,
  parseJsonBytes,
  recordHash,
  rootFromInclusionProof,
  type SealDocument,
  sealLeafHash,
  sealRoot,
  sha256Hex,
  signBatchRef,
  type Tracking,
  utf8DecodeStrict,
  verifyBatchProof,
  verifySealLeafList,
  vrfPublicKey,
} from "../src/index.ts";
import { runScenario, type Scenario } from "./scenario.ts";

const dir = new URL("../test-vectors/", import.meta.url);
// biome-ignore lint/suspicious/noExplicitAny: vector files are untyped JSON
const load = (name: string): any => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const text = (h: string) => utf8DecodeStrict(hexToBytes(h));
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ProtocolError) return e.code;
    throw e;
  }
  return undefined;
};

describe("canonical-json.json", () => {
  const v = load("canonical-json.json");
  // biome-ignore lint/suspicious/noExplicitAny: vector files are untyped JSON
  test.each<[string, any]>(v.valid.map((c: { name: string }) => [c.name, c]))("%s", (_, c) => {
    const value = parseJsonBytes(hexToBytes(c.inputHex));
    expect(bytesToHex(canonicalBytes(value))).toBe(c.canonicalHex);
    expect(canonicalize(value)).toBe(c.canonical);
    expect(sha256Hex(hexToBytes(c.canonicalHex))).toBe(c.sha256);
  });
  // biome-ignore lint/suspicious/noExplicitAny: vector files are untyped JSON
  test.each<[string, any]>(v.invalid.map((c: { name: string }) => [c.name, c]))(
    "rejects %s",
    (_, c) => {
      expect(code(() => parseJsonBytes(hexToBytes(c.inputHex)))).toBe(c.error);
    },
  );
});

describe("ids.json", () => {
  const v = load("ids.json");
  test("Id26 encoding", () => {
    for (const c of v.id26) expect(bytesToId26(hexToBytes(c.bytesHex))).toBe(c.id);
  });
  test("normalization", () => {
    for (const c of v.normalize) expect(normalizeId26(text(c.inputHex)) ?? null).toBe(c.output);
  });
});

test("record-hashes.json", () => {
  for (const c of load("record-hashes.json").cases) {
    expect(canonicalize(c.document)).toBe(c.canonical);
    expect(recordHash(c.document)).toBe(c.recordHash);
  }
});

describe("batch-refs.json", () => {
  const v = load("batch-refs.json");
  const sk = hexToBytes(v.secretKeyHex);
  const tracking = (t: { scheme: string; jurisdiction: string; idHex: string }) =>
    ({ scheme: t.scheme, jurisdiction: t.jurisdiction, id: text(t.idHex) }) as Tracking;
  test("public key", () => expect(vrfPublicKey(sk)).toBe(v.publicKey));
  test("cases", () => {
    for (const c of v.cases) {
      const t = tracking(c.tracking);
      expect(normalizeTrackingId(t.scheme, t.id)).toBe(c.normalizedId);
      expect(bytesToHex(batchRefMessage(t))).toBe(c.messageHex);
      expect(signBatchRef(sk, t)).toEqual({ sigma: c.sigma, batchRef: c.batchRef });
      expect(verifyBatchProof(v.publicKey, t, c.sigma)).toEqual({ ok: true, batchRef: c.batchRef });
    }
  });
  test("invalid tracking ids", () => {
    for (const c of v.invalidTrackingIds) {
      expect(code(() => normalizeTrackingId(c.scheme, text(c.idHex)))).toBe("tracking.invalid");
    }
  });
  test("rejected proofs", () => {
    for (const c of v.rejectedProofs)
      expect(verifyBatchProof(c.publicKey, c.tracking, c.sigma).ok).toBe(false);
  });
});

test("merkle.json", () => {
  for (const t of load("merkle.json").trees) {
    const data = t.leaves.map((h: string) => hexToBytes(h));
    expect(bytesToHex(new MerkleTree(data).root)).toBe(t.root);
    for (const p of t.proofs) {
      const root = rootFromInclusionProof(
        hashLeaf(data[p.index]),
        p.index,
        t.size,
        p.path.map((h: string) => hexToBytes(h)),
      );
      expect(bytesToHex(root)).toBe(t.root);
    }
  }
});

test("seal.json", () => {
  const v = load("seal.json");
  const logs = v.logs.map(({ leafHash: _l, ...log }: { leafHash: string }) => log);
  v.logs.forEach((l: { leafHash: string }, i: number) => {
    expect(sealLeafHash(logs[i])).toBe(l.leafHash);
  });
  expect(sealRoot(logs)).toBe(v.seal.root);
  expect(recordHash(v.seal as SealDocument)).toBe(v.sealHash);
  expect(verifySealLeafList(v.seal, logs)).toEqual({ ok: true });
  for (const p of v.proofs) {
    const root = rootFromInclusionProof(
      hashLeaf(hexToBytes(v.logs[p.index].leafHash)),
      p.index,
      v.seal.count,
      p.path.map((h: string) => hexToBytes(h)),
    );
    expect(bytesToHex(root)).toBe(v.seal.root);
  }
});

describe("verdicts/", () => {
  const files = readdirSync(new URL("verdicts/", dir)).filter((f) => f.endsWith(".json"));
  test("one scenario for every verdict", () => {
    const verdicts = new Set(files.map((f) => load(`verdicts/${f}`).expected.verdict));
    expect([...verdicts].sort()).toEqual(
      ["ERROR", "INVALID", "NOT_FOUND", "PENDING", "REVOKED", "VALID", "VALID_SUPERSEDED"].sort(),
    );
  });
  test.each(files)("%s", async (f) => {
    const s = load(`verdicts/${f}`) as Scenario;
    const r = await runScenario(s);
    expect(r.verdict).toBe(s.expected.verdict);
    expect(Object.fromEntries([...r.core, ...r.extended].map((c) => [c.id, c.outcome]))).toEqual(
      s.expected.checks,
    );
    if (s.expected.recordHash) expect(r.recordHash).toBe(s.expected.recordHash);
    if (s.expected.status) expect(r.status).toEqual(s.expected.status);
    if (s.expected.history) expect(r.history).toEqual(s.expected.history);
  });
});
