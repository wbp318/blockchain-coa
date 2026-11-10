// The Ethereum seal, spec section 8.5: leaf hashing, roots, leaf-list and seal-proof checks,
// and walking a chain of seals.
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { ProtocolError } from "./errors.ts";
import { recordHash, sha256Hex } from "./hash.ts";
import { hashLeaf, MerkleTree, verifyInclusion } from "./merkle.ts";
import { decodeRegistryLog, EVENT_TOPICS, type RecordFields } from "./registry.ts";
import type { Hash } from "./scalars.ts";
import type { IssuerRef, Log, SealDocument, SealProof } from "./schemas.ts";

function uintBE(n: number, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  let v = BigInt(n);
  for (let i = bytes - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/**
 * `SHA-256(uint64be(blockNumber) ‖ uint64be(blockTimestamp) ‖ uint32be(logIndex)
 *  ‖ uint8(topicCount) ‖ topics… ‖ data)`.
 */
export function sealLeafHash(log: Log): Hash {
  return sha256Hex(
    concatBytes(
      uintBE(log.blockNumber, 8),
      uintBE(log.blockTimestamp, 8),
      uintBE(log.logIndex, 4),
      uintBE(log.topics.length, 1),
      ...log.topics.map((t) => hexToBytes(t)),
      hexToBytes(log.data),
    ),
  );
}

/** The root over logs in (blockNumber, logIndex) order, built as in 6.4. */
export function sealRoot(logs: readonly Log[]): Hash {
  if (logs.length === 0)
    throw new ProtocolError("seal.empty", "a range with no events has no seal");
  const tree = new MerkleTree(logs.map((l) => hexToBytes(sealLeafHash(l))));
  return bytesToHex(tree.root);
}

export type SealCheck = { ok: true } | { ok: false; reason: string };

/**
 * Check a published leaf list against its seal: every log is this issuer's, in order, inside
 * the seal's block range, there are `count` of them, and they rebuild `root`.
 */
export function verifySealLeafList(seal: SealDocument, logs: readonly Log[]): SealCheck {
  if (logs.length !== seal.count)
    return { ok: false, reason: `expected ${seal.count} logs, got ${logs.length}` };
  const issuerTopic = seal.issuer.issuerId.toString(16).padStart(64, "0");
  for (let i = 0; i < logs.length; i++) {
    const l = logs[i] as Log;
    const prev = logs[i - 1];
    if (l.blockNumber < seal.fromBlock || l.blockNumber > seal.toBlock) {
      return { ok: false, reason: `log ${i} is outside the seal's block range` };
    }
    if (l.topics[1] !== issuerTopic) return { ok: false, reason: `log ${i} is not this issuer's` };
    if (
      prev !== undefined &&
      (l.blockNumber < prev.blockNumber ||
        (l.blockNumber === prev.blockNumber && l.logIndex <= prev.logIndex))
    ) {
      return { ok: false, reason: `log ${i} is out of order` };
    }
  }
  return sealRoot(logs) === seal.root ? { ok: true } : { ok: false, reason: "root does not match" };
}

/**
 * Steps 1 to 4 of verifying a seal proof (8.5), which need no chain read: the seal is for the
 * record's issuer; the log is this record's Recorded event, its data matching the on-chain
 * record and its block time the record's recordedAt; and the path leads to the seal's root.
 * Step 5, that the seal document is recorded under an accepted sealer, needs a chain read.
 */
export function checkSealProof(
  proof: SealProof,
  record: { issuer: IssuerRef; recordHash: Hash; onChain: RecordFields },
): SealCheck {
  const { seal, log } = proof;
  if (
    seal.issuer.chainId !== record.issuer.chainId ||
    seal.issuer.registry !== record.issuer.registry ||
    seal.issuer.issuerId !== record.issuer.issuerId
  ) {
    return { ok: false, reason: "the seal is for another issuer" };
  }
  if (log.topics[0] !== EVENT_TOPICS.Recorded)
    return { ok: false, reason: "the log is not a Recorded event" };
  let e: ReturnType<typeof decodeRegistryLog>;
  try {
    e = decodeRegistryLog(log);
  } catch (err) {
    if (err instanceof ProtocolError)
      return { ok: false, reason: `the log does not decode: ${err.message}` };
    throw err;
  }
  if (
    e.name !== "Recorded" ||
    e.issuerId !== record.issuer.issuerId ||
    e.recordHash !== record.recordHash
  ) {
    return { ok: false, reason: "the log is not this record's Recorded event" };
  }
  const r = record.onChain;
  if (
    e.batchRef !== r.batchRef ||
    e.kind !== r.kind ||
    e.purpose !== r.purpose ||
    e.fileHash !== r.fileHash ||
    e.supersedes !== r.supersedes ||
    e.signer !== r.signer
  ) {
    return { ok: false, reason: "the log's fields differ from the on-chain record" };
  }
  if (log.blockTimestamp !== r.recordedAt) {
    return { ok: false, reason: "the log's block time is not the record's recordedAt" };
  }
  const ok = verifyInclusion(
    hashLeaf(hexToBytes(sealLeafHash(log))),
    proof.index,
    seal.count,
    proof.path.map((h) => hexToBytes(h)),
    hexToBytes(seal.root),
  );
  return ok ? { ok: true } : { ok: false, reason: "the path does not lead to the seal's root" };
}

export interface SealChainWalk {
  /** The seals in chain order, as far as the chain links up. */
  chain: SealDocument[];
  /** Pairs of seals whose block ranges overlap. */
  conflicts: [SealDocument, SealDocument][];
  /** Where the chain does not start at firstBlock, skips blocks, or names the wrong prev. */
  breaks: string[];
}

/**
 * Walk one sealer's seals for one issuer (8.5, "Chain of seals"). Pass only seals that are
 * recorded and not void. `firstBlock` is the block in which the issuer was registered.
 */
export function walkSealChain(
  seals: readonly SealDocument[],
  opts: { firstBlock: number },
): SealChainWalk {
  const sorted = [...seals].sort((a, b) => a.fromBlock - b.fromBlock || a.toBlock - b.toBlock);
  const conflicts: [SealDocument, SealDocument][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i] as SealDocument;
      const b = sorted[j] as SealDocument;
      if (b.fromBlock <= a.toBlock) conflicts.push([a, b]);
    }
  }
  const breaks: string[] = [];
  const chain: SealDocument[] = [];
  const first = sorted[0];
  if (first === undefined) return { chain, conflicts, breaks };
  if (first.fromBlock !== opts.firstBlock)
    breaks.push(`first seal starts at ${first.fromBlock}, not ${opts.firstBlock}`);
  if (first.prev !== undefined) breaks.push("first seal names a previous seal");
  chain.push(first);
  for (const s of sorted.slice(1)) {
    const prev = chain[chain.length - 1] as SealDocument;
    if (s.fromBlock <= prev.toBlock) continue; // reported as a conflict
    if (s.fromBlock !== prev.toBlock + 1)
      breaks.push(`blocks ${prev.toBlock + 1} to ${s.fromBlock - 1} are not sealed`);
    if (s.prev !== recordHash(prev))
      breaks.push(`seal from block ${s.fromBlock} does not name the seal before it`);
    chain.push(s);
  }
  return { chain, conflicts, breaks };
}
