import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  EvidenceProofSchema,
  hashChildren,
  hashLeaf,
  inclusionProof,
  MerkleTree,
  merkleRoot,
  ProtocolError,
  parseDocument,
  recordHash,
  rootFromInclusionProof,
  sha256,
  verifyEvidenceProof,
  verifyInclusion,
} from "../src/index.ts";
import { evidenceLeaf } from "./fixtures.ts";
import constants from "./vendor/transparency-dev-merkle/constants.json" with { type: "json" };
import probes from "./vendor/transparency-dev-merkle/inclusion-probes.json" with { type: "json" };

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function b64(s: string | null): Uint8Array {
  if (s === null) return new Uint8Array();
  const clean = s.replace(/=+$/, "");
  let bits = 0;
  let acc = 0;
  const out: number[] = [];
  for (const c of clean) {
    acc = (acc << 6) | B64.indexOf(c);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

/** Naive RFC 6962 section 2.1 definitions, as a reference for the tree implementation. */
function largestPowerOfTwoBelow(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}
function refRoot(data: Uint8Array[]): Uint8Array {
  if (data.length === 1) return sha256(concatBytes(new Uint8Array([0]), data[0] as Uint8Array));
  const k = largestPowerOfTwoBelow(data.length);
  return sha256(
    concatBytes(new Uint8Array([1]), refRoot(data.slice(0, k)), refRoot(data.slice(k))),
  );
}
function refPath(m: number, data: Uint8Array[]): Uint8Array[] {
  if (data.length === 1) return [];
  const k = largestPowerOfTwoBelow(data.length);
  return m < k
    ? [...refPath(m, data.slice(0, k)), refRoot(data.slice(k))]
    : [...refPath(m - k, data.slice(k)), refRoot(data.slice(0, k))];
}

const leafInputs = constants.leafInputs.map((h) => hexToBytes(h));

describe("RFC 6962 vectors (transparency-dev/merkle)", () => {
  test("roots for trees of 1 to 8 leaves", () => {
    for (let n = 1; n <= 8; n++) {
      expect(bytesToHex(merkleRoot(leafInputs.slice(0, n)))).toBe(constants.rootHashesBySize[n]);
    }
  });

  test("every leaf's proof in trees of 1 to 8 leaves verifies against the vector root", () => {
    for (let n = 1; n <= 8; n++) {
      const root = hexToBytes(constants.rootHashesBySize[n] as string);
      for (let i = 0; i < n; i++) {
        const path = inclusionProof(leafInputs.slice(0, n), i);
        expect(verifyInclusion(hashLeaf(leafInputs[i] as Uint8Array), i, n, path, root)).toBe(true);
      }
    }
  });

  test(`inclusion probes: ${probes.length} cases, each accepted or rejected as the vector says`, () => {
    const wrong: string[] = [];
    for (const p of probes) {
      const ok = verifyInclusion(
        b64(p.leafHash),
        p.leafIdx,
        p.treeSize,
        (p.proof ?? []).map(b64),
        b64(p.root),
      );
      if (ok === p.wantErr) wrong.push(`${p.file}: ${p.desc}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("tree construction", () => {
  test("hashLeaf and hashChildren use the 0x00 and 0x01 prefixes", () => {
    const d = hexToBytes("00");
    expect(hashLeaf(d)).toEqual(sha256(new Uint8Array([0, 0])));
    const l = new Uint8Array(32).fill(1);
    const r = new Uint8Array(32).fill(2);
    expect(hashChildren(l, r)).toEqual(sha256(concatBytes(new Uint8Array([1]), l, r)));
  });

  test("an empty tree is refused: the protocol never builds one", () => {
    expect(() => merkleRoot([])).toThrow(ProtocolError);
  });

  test("agrees with the naive RFC definition for trees of 1 to 70 leaves", () => {
    for (let n = 1; n <= 70; n++) {
      const data = Array.from({ length: n }, (_, i) => sha256(new Uint8Array([i, n])));
      const tree = new MerkleTree(data);
      expect(bytesToHex(tree.root)).toBe(bytesToHex(refRoot(data)));
      for (let i = 0; i < n; i++) {
        expect(tree.proof(i).map(bytesToHex)).toEqual(refPath(i, data).map(bytesToHex));
      }
    }
  });

  test("proof index out of range is refused", () => {
    const tree = new MerkleTree([new Uint8Array(32)]);
    expect(() => tree.proof(1)).toThrow(ProtocolError);
    expect(() => tree.proof(-1)).toThrow(ProtocolError);
  });
});

describe("property: every leaf of every tree of 1 to 257 leaves", () => {
  test("its proof verifies, and fails when any byte of leaf, path, or root changes", () => {
    const rand = fc.sample(fc.nat(), 300000);
    let r = 0;
    const next = () => rand[r++ % rand.length] as number;
    for (let n = 1; n <= 257; n++) {
      const data = Array.from({ length: n }, (_, i) =>
        sha256(new Uint8Array([i & 0xff, i >> 8, n & 0xff, n >> 8])),
      );
      const tree = new MerkleTree(data);
      for (let i = 0; i < n; i++) {
        const leaf = hashLeaf(data[i] as Uint8Array);
        const path = tree.proof(i);
        if (!verifyInclusion(leaf, i, n, path, tree.root)) throw new Error(`n=${n} i=${i}`);
        // Change one byte in one of: the leaf, a path element, or the root.
        const parts = [leaf, ...path, tree.root].map((x) => x.slice());
        const which = next() % parts.length;
        const part = parts[which] as Uint8Array;
        const byte = next() % part.length;
        part[byte] = (part[byte] as number) ^ (1 + (next() % 255));
        const [l2, ...rest] = parts;
        const root2 = rest.pop() as Uint8Array;
        if (verifyInclusion(l2 as Uint8Array, i, n, rest, root2)) {
          throw new Error(`altered proof verified: n=${n} i=${i} part=${which}`);
        }
        // The same proof does not verify at another index or size.
        if (n > 1 && verifyInclusion(leaf, (i + 1) % n, n, path, tree.root)) {
          throw new Error(`proof verified at the wrong index: n=${n} i=${i}`);
        }
      }
    }
  }, 60_000); // about 33,000 proofs; seconds alone, longer when every package tests at once
});

describe("rootFromInclusionProof", () => {
  test("refuses an index outside the tree and a path of the wrong length", () => {
    const leaf = new Uint8Array(32);
    expect(() => rootFromInclusionProof(leaf, 2, 2, [leaf])).toThrow(ProtocolError);
    expect(() => rootFromInclusionProof(leaf, 0, 2, [])).toThrow(ProtocolError);
    expect(() => rootFromInclusionProof(leaf, 0, 2, [leaf, leaf])).toThrow(ProtocolError);
    expect(() => rootFromInclusionProof(leaf, 0, 0, [])).toThrow(ProtocolError);
  });
});

describe("evidence proof (6.4)", () => {
  function evidenceProofFor(count: number, index: number) {
    const leaves = Array.from({ length: count }, (_, i) => {
      const l = evidenceLeaf();
      l.nonce = i.toString(16).padStart(32, "0");
      return l;
    });
    const data = leaves.map((l) => hexToBytes(recordHash(l)));
    const tree = new MerkleTree(data);
    return parseDocument(EvidenceProofSchema, {
      leaf: leaves[index],
      leafHash: recordHash(leaves[index]),
      root: bytesToHex(tree.root),
      index,
      size: count,
      path: tree.proof(index).map(bytesToHex),
    });
  }

  test("a proof built from a batch verifies to its root", () => {
    for (const [count, index] of [
      [1, 0],
      [5, 3],
      [16, 15],
    ] as const) {
      expect(verifyEvidenceProof(evidenceProofFor(count, index))).toEqual({ ok: true });
    }
  });

  test("a leaf that does not hash to leafHash fails", () => {
    const p = evidenceProofFor(5, 2);
    const first = p.leaf.manifest[0];
    if (first) first.size = 9999;
    expect(verifyEvidenceProof(p)).toEqual({ ok: false, reason: "leaf does not match leafHash" });
  });

  test("a wrong root, index, or size fails", () => {
    const p = evidenceProofFor(5, 2);
    expect(verifyEvidenceProof({ ...p, root: "0".repeat(64) }).ok).toBe(false);
    expect(verifyEvidenceProof({ ...p, index: 3 }).ok).toBe(false);
    expect(verifyEvidenceProof({ ...p, size: 2 }).ok).toBe(false);
  });

  test("the root does not commit to the size: a size with the same path shape still verifies", () => {
    // Leaf 2 has the same audit path in trees of 5 and 6 leaves. RFC 6962 roots do not encode
    // the size, so the proof shows membership in the root, and nothing about the size.
    const p = evidenceProofFor(5, 2);
    expect(verifyEvidenceProof({ ...p, size: 6 }).ok).toBe(true);
  });
});
