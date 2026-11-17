// Threat T8, at the proofs (spec 6.4, 10; plan P9.6): raw data altered after it was fingerprinted.
// In a batch of leaves, each with a manifest of several files, changing any field of any entry
// (its path, its size, or its hash), or adding or dropping an entry, breaks that leaf's proof and
// no other. The re-hash of the lab's actual files is the CLI's (packages/cli/test/rehash.test.ts).
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, test } from "vitest";
import {
  type EvidenceProof,
  MerkleTree,
  recordHash,
  sha256Hex,
  utf8Encode,
  verifyEvidenceProof,
} from "../src/index.ts";
import { evidenceLeaf } from "./fixtures.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A batch of `runs` leaves, each a run of `files` files, and every leaf's proof. */
function batch(runs: number, files: number): EvidenceProof[] {
  const leaves = Array.from({ length: runs }, (_, r) => ({
    ...evidenceLeaf(),
    nonce: r.toString(16).padStart(32, "0"),
    manifest: Array.from({ length: files }, (_, f) => ({
      path: `run-${r}/file-${f}.raw`,
      size: 1000 * r + f,
      sha256: sha256Hex(utf8Encode(`run ${r} file ${f}`)),
    })),
  }));
  const hashes = leaves.map((l) => recordHash(l));
  const tree = new MerkleTree(hashes.map((h) => hexToBytes(h)));
  const root = bytesToHex(tree.root);
  return leaves.map((leaf, index) => ({
    leaf,
    leafHash: hashes[index] as string,
    root,
    index,
    size: leaves.length,
    path: tree.proof(index).map(bytesToHex),
  })) as EvidenceProof[];
}

/** Which proofs still verify. */
const verifying = (proofs: EvidenceProof[]) => proofs.map((p) => verifyEvidenceProof(p).ok);

describe("T8: a changed manifest breaks its own leaf's proof, and only that one", () => {
  const RUNS = 5;
  const FILES = 4;

  test("every proof verifies as made", () => {
    expect(verifying(batch(RUNS, FILES))).toEqual(Array(RUNS).fill(true));
  });

  for (const field of ["path", "size", "sha256"] as const) {
    test(`any entry's ${field}, in any leaf`, () => {
      const base = batch(RUNS, FILES);
      for (let r = 0; r < RUNS; r++) {
        for (let f = 0; f < FILES; f++) {
          const proofs = clone(base);
          const entry = (proofs[r] as EvidenceProof).leaf.manifest[f] as {
            path: string;
            size: number;
            sha256: string;
          };
          if (field === "path") entry.path = `${entry.path}.renamed`;
          if (field === "size") entry.size += 1;
          if (field === "sha256") entry.sha256 = sha256Hex(utf8Encode(`altered ${r} ${f}`));
          const expected = Array(RUNS).fill(true);
          expected[r] = false;
          expect(verifying(proofs), `run ${r}, file ${f}`).toEqual(expected);
        }
      }
    });
  }

  test("an entry added to or dropped from any leaf", () => {
    const base = batch(RUNS, FILES);
    for (let r = 0; r < RUNS; r++) {
      const added = clone(base);
      (added[r] as EvidenceProof).leaf.manifest.push({
        path: `run-${r}/zz-late.raw`,
        size: 1,
        sha256: sha256Hex(utf8Encode("late")),
      });
      const dropped = clone(base);
      (dropped[r] as EvidenceProof).leaf.manifest.splice(1, 1);
      const expected = Array(RUNS).fill(true);
      expected[r] = false;
      expect(verifying(added), `added to run ${r}`).toEqual(expected);
      expect(verifying(dropped), `dropped from run ${r}`).toEqual(expected);
    }
  });

  test("a leaf's own hash changed to match its altered manifest no longer leads to the root", () => {
    const proofs = batch(RUNS, FILES);
    const p = proofs[2] as EvidenceProof;
    (p.leaf.manifest[0] as { size: number }).size += 1;
    p.leafHash = recordHash(p.leaf);
    expect(verifyEvidenceProof(p).ok).toBe(false);
  });
});
