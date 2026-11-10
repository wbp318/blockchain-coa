// Merkle trees exactly as RFC 6962 section 2.1 (spec 6.4): leaf node SHA-256(0x00 ‖ data),
// interior node SHA-256(0x01 ‖ left ‖ right), an unbalanced tree split at the largest power
// of two below the leaf count. In the protocol each leaf's data is a 32-byte leafHash.
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { ProtocolError } from "./errors.ts";
import { recordHash, sha256 } from "./hash.ts";
import type { EvidenceProof } from "./schemas.ts";

const LEAF = new Uint8Array([0]);
const NODE = new Uint8Array([1]);

export function hashLeaf(data: Uint8Array): Uint8Array {
  return sha256(concatBytes(LEAF, data));
}

export function hashChildren(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concatBytes(NODE, left, right));
}

/**
 * A tree held level by level. Building it bottom-up, carrying an unpaired last node up a
 * level unchanged, gives the same tree as RFC 6962's top-down split, and lets every proof
 * be read off in O(log n).
 */
export class MerkleTree {
  readonly size: number;
  private readonly levels: Uint8Array[][];

  constructor(data: readonly Uint8Array[]) {
    if (data.length === 0) throw new ProtocolError("merkle.empty", "a tree has at least one leaf");
    this.size = data.length;
    const levels: Uint8Array[][] = [data.map(hashLeaf)];
    for (let level = levels[0] as Uint8Array[]; level.length > 1; ) {
      const next: Uint8Array[] = [];
      for (let i = 0; i + 1 < level.length; i += 2) {
        next.push(hashChildren(level[i] as Uint8Array, level[i + 1] as Uint8Array));
      }
      if (level.length % 2 === 1) next.push(level[level.length - 1] as Uint8Array);
      levels.push(next);
      level = next;
    }
    this.levels = levels;
  }

  get root(): Uint8Array {
    return (this.levels[this.levels.length - 1] as Uint8Array[])[0] as Uint8Array;
  }

  /** The RFC 6962 audit path for leaf `index`, from the leaf's sibling up. */
  proof(index: number): Uint8Array[] {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.size) {
      throw new ProtocolError("merkle.index", `index ${index} is outside a tree of ${this.size}`);
    }
    const path: Uint8Array[] = [];
    let i = index;
    for (const level of this.levels.slice(0, -1)) {
      const sibling = i % 2 === 1 ? i - 1 : i + 1;
      if (sibling < level.length) path.push(level[sibling] as Uint8Array);
      i = Math.floor(i / 2);
    }
    return path;
  }
}

export function merkleRoot(data: readonly Uint8Array[]): Uint8Array {
  return new MerkleTree(data).root;
}

export function inclusionProof(data: readonly Uint8Array[], index: number): Uint8Array[] {
  return new MerkleTree(data).proof(index);
}

function isHashBytes(b: Uint8Array): boolean {
  return b.length === 32;
}

/**
 * The root implied by a leaf node hash, its index, the tree size, and an audit path
 * (RFC 9162 section 2.1.3.2). Throws a ProtocolError when the inputs cannot be a proof.
 * Arithmetic, not bitwise, so sizes above 2^31 work.
 */
export function rootFromInclusionProof(
  leafNode: Uint8Array,
  index: number,
  size: number,
  path: readonly Uint8Array[],
): Uint8Array {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) {
    throw new ProtocolError("merkle.index", `index ${index} is outside a tree of ${size}`);
  }
  if (!isHashBytes(leafNode) || !path.every(isHashBytes)) {
    throw new ProtocolError("merkle.hash", "hashes are 32 bytes");
  }
  let fn = index;
  let sn = size - 1;
  let r = leafNode;
  for (const p of path) {
    if (sn === 0) throw new ProtocolError("merkle.path", "audit path is too long");
    if (fn % 2 === 1 || fn === sn) {
      r = hashChildren(p, r);
      while (fn % 2 === 0 && fn !== 0) {
        fn /= 2;
        sn = Math.floor(sn / 2);
      }
    } else {
      r = hashChildren(r, p);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  if (sn !== 0) throw new ProtocolError("merkle.path", "audit path is too short");
  return r;
}

/** True when the audit path leads from the leaf node hash at `index` to `root`. */
export function verifyInclusion(
  leafNode: Uint8Array,
  index: number,
  size: number,
  path: readonly Uint8Array[],
  root: Uint8Array,
): boolean {
  try {
    return bytesToHex(rootFromInclusionProof(leafNode, index, size, path)) === bytesToHex(root);
  } catch (e) {
    if (e instanceof ProtocolError) return false;
    throw e;
  }
}

export type EvidenceProofResult = { ok: true } | { ok: false; reason: string };

/**
 * The cryptographic half of an evidence proof (6.4): the leaf hashes to `leafHash`, and the
 * path leads from it to `root`. Whether the root is on-chain, and when, is checked in 6.7.
 */
export function verifyEvidenceProof(proof: EvidenceProof): EvidenceProofResult {
  let leafHash: string;
  try {
    leafHash = recordHash(proof.leaf);
  } catch (e) {
    if (e instanceof ProtocolError) return { ok: false, reason: "leaf is outside the profile" };
    throw e;
  }
  if (leafHash !== proof.leafHash) return { ok: false, reason: "leaf does not match leafHash" };
  const ok = verifyInclusion(
    hashLeaf(hexToBytes(proof.leafHash)),
    proof.index,
    proof.size,
    proof.path.map((h) => hexToBytes(h)),
    hexToBytes(proof.root),
  );
  return ok ? { ok: true } : { ok: false, reason: "path does not lead to root" };
}
