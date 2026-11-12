// What the worker needs from a chain, as a narrow interface: tests wrap it to move finality or
// inject failures, and production backs it with several RPC endpoints.
import { coaRegistryAbi, decodeRegistryError } from "@vcoa/chain";
import type { Log } from "@vcoa/core";
import {
  createPublicClient,
  decodeEventLog,
  type Hex,
  http,
  numberToHex,
  type PublicClient,
  pad,
} from "viem";

export interface Receipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  blockHash: Hex;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
}

/** A record's stored fields and its effective status (7.2, 7.3). */
export interface OnChainRecord {
  kind: number;
  purpose: number;
  batchRef: string;
  fileHash: string;
  supersedes: string;
  /** Effective: 1 active, 2 superseded, 3 revoked, 4 void. */
  effective: number;
  reasonCode: number;
  reasonHash: string;
}

export interface RegistryEvent {
  name: string;
  args: Record<string, unknown>;
  txHash: Hex;
  blockNumber: bigint;
  blockHash: Hex;
  logIndex: number;
}

/** A call the registry would revert, with its custom error's name when it has one. */
export class CallReverted extends Error {
  override readonly name = "CallReverted";
  readonly errorName: string | undefined;

  constructor(errorName: string | undefined, message: string) {
    super(message);
    this.errorName = errorName;
  }
}

export interface ChainPort {
  readonly chainId: number;
  latestBlock(): Promise<bigint>;
  /** The newest block the chain considers final (spec 8.6). */
  finalizedBlock(): Promise<bigint>;
  block(n: bigint): Promise<{ hash: Hex; timestamp: number } | undefined>;
  nonce(address: Hex, tag: "latest" | "pending"): Promise<number>;
  balance(address: Hex): Promise<bigint>;
  fees(): Promise<{ baseFee: bigint; priorityFee: bigint }>;
  /** Simulate and estimate gas. Throws CallReverted if the registry would revert. */
  estimate(from: Hex, to: Hex, data: Hex): Promise<bigint>;
  sendRaw(raw: Hex): Promise<void>;
  /** Whether the node has seen this transaction, mined or pending. */
  knows(txHash: Hex): Promise<boolean>;
  receipt(txHash: Hex): Promise<Receipt | undefined>;
  record(registry: Hex, issuerId: number, recordHash: string): Promise<OnChainRecord | undefined>;
  /**
   * Every log the registry emitted for one issuer in a block range, as a seal's leaves (8.5):
   * in block and log order, with each block's timestamp.
   */
  logs(registry: Hex, issuerId: number, fromBlock: bigint, toBlock: bigint): Promise<Log[]>;
  /** The registry's events for one issuer, optionally for one record, in a block range. */
  events(
    registry: Hex,
    issuerId: number,
    fromBlock: bigint,
    toBlock: bigint,
    recordHash?: string,
  ): Promise<RegistryEvent[]>;
}

const strip = (h: Hex) => h.slice(2).toLowerCase();

function isRevert(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 10 && cur !== null && typeof cur === "object"; i++) {
    const x = cur as { name?: string; details?: string; cause?: unknown };
    if (x.name === "ExecutionRevertedError" || x.name === "ContractFunctionRevertedError")
      return true;
    if (typeof x.details === "string" && /revert/i.test(x.details)) return true;
    cur = x.cause;
  }
  return false;
}

export class ViemChainPort implements ChainPort {
  readonly chainId: number;
  readonly client: PublicClient;

  constructor(chainId: number, rpcUrl: string) {
    this.chainId = chainId;
    this.client = createPublicClient({ transport: http(rpcUrl) }) as PublicClient;
  }

  latestBlock() {
    return this.client.getBlockNumber({ cacheTime: 0 });
  }

  async finalizedBlock() {
    return (await this.client.getBlock({ blockTag: "finalized" })).number;
  }

  async block(n: bigint) {
    try {
      const b = await this.client.getBlock({ blockNumber: n });
      return { hash: b.hash, timestamp: Number(b.timestamp) };
    } catch {
      return undefined;
    }
  }

  nonce(address: Hex, tag: "latest" | "pending") {
    return this.client.getTransactionCount({ address, blockTag: tag });
  }

  balance(address: Hex) {
    return this.client.getBalance({ address });
  }

  async fees() {
    const block = await this.client.getBlock({ blockTag: "latest" });
    const priorityFee = await this.client.estimateMaxPriorityFeePerGas();
    return { baseFee: block.baseFeePerGas ?? 0n, priorityFee };
  }

  async estimate(from: Hex, to: Hex, data: Hex) {
    try {
      return await this.client.estimateGas({ account: from, to, data });
    } catch (e) {
      const errorName = decodeRegistryError(e);
      if (errorName !== undefined || isRevert(e)) {
        throw new CallReverted(
          errorName,
          `the registry would revert${errorName ? ` with ${errorName}` : ""}`,
        );
      }
      throw e;
    }
  }

  async sendRaw(raw: Hex) {
    await this.client.sendRawTransaction({ serializedTransaction: raw });
  }

  async knows(txHash: Hex) {
    try {
      await this.client.getTransaction({ hash: txHash });
      return true;
    } catch {
      return false;
    }
  }

  async receipt(txHash: Hex): Promise<Receipt | undefined> {
    try {
      const r = await this.client.getTransactionReceipt({ hash: txHash });
      return {
        status: r.status,
        blockNumber: r.blockNumber,
        blockHash: r.blockHash,
        gasUsed: r.gasUsed,
        effectiveGasPrice: r.effectiveGasPrice,
      };
    } catch {
      return undefined;
    }
  }

  async record(registry: Hex, issuerId: number, recordHash: string) {
    const [rec, change, , effective] = (await this.client.readContract({
      address: registry,
      abi: coaRegistryAbi,
      functionName: "getRecord",
      args: [BigInt(issuerId), `0x${recordHash}`],
    })) as unknown as readonly [
      { batchRef: Hex; fileHash: Hex; supersedes: Hex; kind: number; purpose: number },
      { ref: Hex; reasonCode: number },
      unknown,
      number,
    ];
    if (rec.kind === 0) return undefined;
    return {
      kind: rec.kind,
      purpose: rec.purpose,
      batchRef: strip(rec.batchRef),
      fileHash: strip(rec.fileHash),
      supersedes: strip(rec.supersedes),
      effective,
      reasonCode: change.reasonCode,
      reasonHash: strip(change.ref),
    };
  }

  async logs(registry: Hex, issuerId: number, fromBlock: bigint, toBlock: bigint) {
    const raw = (await this.client.request({
      method: "eth_getLogs",
      params: [
        {
          address: registry,
          fromBlock: numberToHex(fromBlock),
          toBlock: numberToHex(toBlock),
          topics: [null, pad(numberToHex(BigInt(issuerId)))],
        },
      ],
    })) as { data: Hex; topics: Hex[]; blockNumber: Hex; logIndex: Hex }[];
    const times = new Map<bigint, number>();
    const out: Log[] = [];
    for (const l of raw) {
      const n = BigInt(l.blockNumber);
      if (!times.has(n)) {
        const b = await this.block(n);
        if (b === undefined) throw new Error(`block ${n} is not available`);
        times.set(n, b.timestamp);
      }
      out.push({
        blockNumber: Number(n),
        blockTimestamp: times.get(n) as number,
        logIndex: Number(l.logIndex),
        topics: l.topics.map(strip),
        data: strip(l.data),
      });
    }
    return out.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  }

  async events(
    registry: Hex,
    issuerId: number,
    fromBlock: bigint,
    toBlock: bigint,
    recordHash?: string,
  ) {
    const logs = (await this.client.request({
      method: "eth_getLogs",
      params: [
        {
          address: registry,
          fromBlock: numberToHex(fromBlock),
          toBlock: numberToHex(toBlock),
          topics: [
            null,
            pad(numberToHex(BigInt(issuerId))),
            ...(recordHash ? [`0x${recordHash}` as Hex] : []),
          ],
        },
      ],
    })) as {
      data: Hex;
      topics: [Hex, ...Hex[]];
      transactionHash: Hex;
      blockNumber: Hex;
      blockHash: Hex;
      logIndex: Hex;
    }[];
    const out: RegistryEvent[] = [];
    for (const log of logs) {
      try {
        const ev = decodeEventLog({ abi: coaRegistryAbi, data: log.data, topics: log.topics });
        out.push({
          name: ev.eventName,
          args: (ev.args ?? {}) as Record<string, unknown>,
          txHash: log.transactionHash,
          blockNumber: BigInt(log.blockNumber),
          blockHash: log.blockHash,
          logIndex: Number(log.logIndex),
        });
      } catch {
        // Not one of the registry's events; nothing to do with it.
      }
    }
    return out;
  }
}
