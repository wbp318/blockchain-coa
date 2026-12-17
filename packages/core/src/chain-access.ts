// What verify() needs from a chain (spec 6.7, "Chain reads"), and an implementation that
// answers from replayed event logs instead of a live chain (8.5, replay; also used in tests).
//
// A snapshot is pinned to one block: every read in one verification goes through one snapshot
// per registry, so no answer mixes two blocks. Reading from two or more endpoints and
// requiring them to agree is the chain package's job; a snapshot that cannot answer, or whose
// endpoints disagree, throws, and verify() reports ERROR.
import { ProtocolError } from "./errors.ts";
import {
  type IssuerInfo,
  type IssuerState,
  type RecordView,
  replay,
  type SignerState,
} from "./registry.ts";
import type { Address, Hash } from "./scalars.ts";
import type { Log } from "./schemas.ts";

export interface RegistrySnapshot {
  readonly chainId: number;
  readonly registry: Address;
  readonly blockNumber: number;
  /** The record and its effective status as the contract reports it; undefined if none. */
  getRecord(issuerId: number, recordHash: Hash): Promise<RecordView | undefined>;
  getSigner(issuerId: number, signer: Address): Promise<SignerState>;
  getIssuer(issuerId: number): Promise<IssuerInfo | undefined>;
  recordHashByFile(issuerId: number, fileHash: Hash): Promise<Hash | undefined>;
  batchRecords(issuerId: number, batchRef: Hash): Promise<Hash[]>;
  /**
   * Every issuer that has recorded under a batch reference (7.2 batchIssuers): in state mode,
   * every lab that has tested the batch (14.1). Optional: verify() reads it only when asked to.
   */
  batchIssuers?(batchRef: Hash): Promise<number[]>;
  /** Timestamp of the latest finalized block. */
  finalizedTimestamp(): Promise<number>;
  /**
   * Every log the registry emitted for one issuer in a block range, with block timestamps, in
   * order: a seal's leaves (8.5). For checking seals; verify() does not need it.
   */
  logs?(issuerId: number, fromBlock: number, toBlock: number): Promise<Log[]>;
}

export interface ChainAccess {
  /** A snapshot of one registry, pinned to one block. Throws if the chain cannot be read. */
  snapshot(chainId: number, registry: Address): Promise<RegistrySnapshot>;
}

/**
 * Chain access backed by replayed logs. `logs` maps `${chainId}:${registry}` to every log the
 * registry emitted, in order; each issuer's logs are replayed separately.
 */
export class ReplayChain implements ChainAccess {
  private readonly registries = new Map<string, Map<number, IssuerState>>();
  private readonly raw = new Map<string, Map<number, Log[]>>();
  private readonly finalized: number;

  constructor(logs: Record<string, readonly Log[]>, options: { finalizedTimestamp: number }) {
    this.finalized = options.finalizedTimestamp;
    for (const [key, all] of Object.entries(logs)) {
      const byIssuer = new Map<number, Log[]>();
      for (const log of all) {
        const issuerId = Number(BigInt(`0x${log.topics[1] ?? "0"}`));
        byIssuer.set(issuerId, [...(byIssuer.get(issuerId) ?? []), log]);
      }
      const states = new Map<number, IssuerState>();
      for (const [issuerId, issuerLogs] of byIssuer)
        states.set(issuerId, replay(issuerLogs, issuerId));
      this.registries.set(key, states);
      this.raw.set(key, byIssuer);
    }
  }

  async snapshot(chainId: number, registry: Address): Promise<RegistrySnapshot> {
    const states = this.registries.get(`${chainId}:${registry}`);
    if (states === undefined) {
      throw new ProtocolError("chain.unknown", `no registry ${registry} on chain ${chainId}`);
    }
    const finalized = this.finalized;
    const get = (id: number) => states.get(id);
    const raw = this.raw.get(`${chainId}:${registry}`);
    // The latest block any replayed log is in: what a reader of the real chain would report as the
    // block it pinned, so a read of every log up to it sees them all.
    let latest = 0;
    for (const logs of raw?.values() ?? [])
      for (const l of logs) latest = Math.max(latest, l.blockNumber);
    return {
      chainId,
      registry,
      blockNumber: latest,
      getRecord: async (id, h) => get(id)?.getRecord(h),
      getSigner: async (id, s) =>
        get(id)?.signer(s) ?? { validFrom: 0, validUntil: 0, invalidFrom: 0 },
      getIssuer: async (id) => get(id)?.issuer,
      recordHashByFile: async (id, f) => get(id)?.recordHashByFile(f),
      batchRecords: async (id, b) => get(id)?.batchRecords(b) ?? [],
      batchIssuers: async (b) =>
        [...states.entries()]
          .filter(([, s]) => s.batchRecords(b).length > 0)
          .map(([id]) => id)
          .sort((x, y) => x - y),
      finalizedTimestamp: async () => finalized,
      logs: async (id, from, to) =>
        (raw?.get(id) ?? []).filter((l) => l.blockNumber >= from && l.blockNumber <= to),
    };
  }
}
