// What the chain says (plan P8.9): every transaction that recorded the issuer's records, read from
// finalized blocks only, so a reorganization can never put a transaction in the report that the
// chain later dropped. Its block time gives each record's time to the chain, its receipt what it
// cost, and the signer's balance, read now and then, checks that the receipts account for every
// wei spent.
import { EVENT_TOPICS } from "@vcoa/core";
import { createPublicClient, http, numberToHex, type PublicClient, pad, toHex } from "viem";
import type { Clock, Sink } from "./driver.ts";
import { realClock } from "./driver.ts";
import type { ChainRef } from "./events.ts";
import { percentile } from "./stats.ts";

const RECORDED = `0x${EVENT_TOPICS.Recorded}`;
const iso = (ms: number) => new Date(ms).toISOString();

interface RawLog {
  address: string;
  topics: string[];
  /** The event's unindexed members; Recorded's first is the record's kind. */
  data: string;
  transactionHash: string;
  blockNumber: string;
}

interface RawReceipt {
  from: string;
  blockNumber: string;
  gasUsed: string;
  effectiveGasPrice: string;
  logs: RawLog[];
  status: string;
  /** OP Stack: the layer-1 data fee. */
  l1Fee?: string | null;
  /** OP Stack after Isthmus: the operator fee's parameters. */
  operatorFeeScalar?: string | null;
  operatorFeeConstant?: string | null;
}

export function rpcClient(url: string): PublicClient {
  return createPublicClient({ transport: http(url, { retryCount: 4, timeout: 30_000 }) });
}

async function call<T>(client: PublicClient, method: string, params: unknown[]): Promise<T> {
  return (await client.request({ method: method as never, params: params as never })) as T;
}

/** Everything the sender of a transaction paid for it, in wei, from its receipt. */
export function receiptFee(r: RawReceipt): { fee: bigint; l1Fee: bigint } {
  const gas = BigInt(r.gasUsed);
  const l2 = gas * BigInt(r.effectiveGasPrice);
  const l1Fee = r.l1Fee ? BigInt(r.l1Fee) : 0n;
  const operator =
    r.operatorFeeScalar && r.operatorFeeConstant
      ? (gas * BigInt(r.operatorFeeScalar)) / 1_000_000n + BigInt(r.operatorFeeConstant)
      : 0n;
  return { fee: l2 + l1Fee + operator, l1Fee };
}

export interface WatchOptions {
  client: PublicClient;
  chain: ChainRef;
  /** The scan starts after this block. */
  fromBlock: number;
  log: Sink;
  /** Blocks per eth_getLogs request (default 2000, which public endpoints accept). */
  chunk?: number;
  /** "finalized" (default), or "latest" for a chain that has no finality tag. */
  blockTag?: "finalized" | "latest";
  clock?: Clock;
}

export class ChainWatch {
  readonly #o: WatchOptions;
  readonly #clock: Clock;
  readonly #seen = new Set<string>();
  readonly #blockTimes = new Map<number, number>();
  #scanned: number;
  #scannedLoggedAt = 0;
  #signer: string | undefined;
  readonly #offsets: number[] = [];
  #clockLoggedAt = 0;

  constructor(o: WatchOptions) {
    this.#o = o;
    this.#clock = o.clock ?? realClock;
    this.#scanned = o.fromBlock;
    for (const e of o.log.events) {
      if (e.type === "tx") {
        this.#seen.add(e.txHash);
        this.#signer ??= e.from;
      }
      if (e.type === "scanned") this.#scanned = Math.max(this.#scanned, e.toBlock);
    }
  }

  get scannedTo(): number {
    return this.#scanned;
  }

  get signer(): string | undefined {
    return this.#signer;
  }

  async head(): Promise<number> {
    const b = await call<{ number: string } | null>(this.#o.client, "eth_getBlockByNumber", [
      this.#o.blockTag ?? "finalized",
      false,
    ]);
    if (b === null) throw new Error(`the endpoint has no ${this.#o.blockTag ?? "finalized"} block`);
    return Number(b.number);
  }

  /**
   * Compare the chain's clock with this computer's: block times are the chain's, request times
   * this computer's, and either can be off by seconds (a Windows clock often is).
   */
  async #sampleClock(): Promise<void> {
    const before = this.#clock.now();
    const b = await call<{ timestamp: string }>(this.#o.client, "eth_getBlockByNumber", [
      "latest",
      false,
    ]);
    const after = this.#clock.now();
    this.#offsets.push(Number(b.timestamp) * 1000 - (before + after) / 2);
    if (after - this.#clockLoggedAt >= 600_000) this.flushClock();
  }

  /** Log the clock readings taken since the last time. */
  flushClock(): void {
    if (this.#offsets.length === 0) return;
    const now = this.#clock.now();
    this.#o.log.emit({
      type: "clock",
      at: iso(now),
      samples: this.#offsets.length,
      offsetMs: Math.round(percentile(this.#offsets, 90) as number),
    });
    this.#offsets.length = 0;
    this.#clockLoggedAt = now;
  }

  /** Scan the blocks that became final since the last poll; returns the transactions found. */
  async poll(): Promise<number> {
    await this.#sampleClock();
    const head = await this.head();
    const chunk = this.#o.chunk ?? 2000;
    const issuerTopic = pad(toHex(this.#o.chain.issuerId), { size: 32 });
    let found = 0;
    while (this.#scanned < head) {
      const from = this.#scanned + 1;
      const to = Math.min(from + chunk - 1, head);
      const logs = await call<RawLog[]>(this.#o.client, "eth_getLogs", [
        {
          address: this.#o.chain.registry,
          fromBlock: numberToHex(from),
          toBlock: numberToHex(to),
          topics: [RECORDED, issuerTopic],
        },
      ]);
      const txs = [...new Set(logs.map((l) => l.transactionHash.toLowerCase()))];
      for (const txHash of txs) {
        if (this.#seen.has(txHash)) continue;
        await this.#tx(txHash, issuerTopic);
        found++;
      }
      this.#scanned = to;
      const now = this.#clock.now();
      if (txs.length > 0 || now - this.#scannedLoggedAt >= 60_000 || to === head) {
        this.#o.log.emit({ type: "scanned", at: iso(now), toBlock: to });
        this.#scannedLoggedAt = now;
      }
    }
    return found;
  }

  async #tx(txHash: string, issuerTopic: string): Promise<void> {
    const r = await call<RawReceipt | null>(this.#o.client, "eth_getTransactionReceipt", [txHash]);
    if (r === null) throw new Error(`no receipt for ${txHash} in a final block`);
    const block = Number(r.blockNumber);
    const logs = r.logs.filter(
      (l) =>
        l.address.toLowerCase() === this.#o.chain.registry.toLowerCase() &&
        l.topics[0] === RECORDED &&
        l.topics[1]?.toLowerCase() === issuerTopic.toLowerCase(),
    );
    const records = logs.map((l) => (l.topics[2] as string).slice(2).toLowerCase());
    const kinds = logs.map((l) => Number(BigInt(`0x${l.data.slice(2, 66) || "0"}`)));
    const { fee, l1Fee } = receiptFee(r);
    this.#seen.add(txHash);
    this.#signer ??= r.from.toLowerCase();
    this.#o.log.emit({
      type: "tx",
      at: iso(this.#clock.now()),
      txHash,
      block,
      blockTime: iso(await this.blockTime(block)),
      from: r.from.toLowerCase(),
      gasUsed: BigInt(r.gasUsed).toString(),
      effectiveGasPrice: BigInt(r.effectiveGasPrice).toString(),
      l1Fee: l1Fee.toString(),
      fee: fee.toString(),
      records,
      kinds,
    });
  }

  async blockTime(block: number): Promise<number> {
    const known = this.#blockTimes.get(block);
    if (known !== undefined) return known;
    const b = await call<{ timestamp: string }>(this.#o.client, "eth_getBlockByNumber", [
      numberToHex(block),
      false,
    ]);
    const ms = Number(b.timestamp) * 1000;
    this.#blockTimes.set(block, ms);
    if (this.#blockTimes.size > 10_000) this.#blockTimes.clear();
    return ms;
  }

  /** The signer's balance at the chain's head, once a transaction has shown who the signer is. */
  async balance(): Promise<void> {
    if (this.#signer === undefined) return;
    const block = Number(await call<string>(this.#o.client, "eth_blockNumber", []));
    const wei = await call<string>(this.#o.client, "eth_getBalance", [
      this.#signer,
      numberToHex(block),
    ]);
    this.#o.log.emit({
      type: "balance",
      at: iso(this.#clock.now()),
      address: this.#signer,
      block,
      wei: BigInt(wei).toString(),
    });
  }
}

/**
 * The lab's seals recorded since `sinceMs` (spec 8.5), from its public seal list, each with its
 * cost on the seal chain. Seals already in the log are skipped.
 */
export async function pollSeals(o: {
  verify: string;
  client: PublicClient;
  sinceMs: number;
  log: Sink;
  clock?: Clock;
  fetch?: typeof fetch;
}): Promise<number> {
  const clock = o.clock ?? realClock;
  const r = await (o.fetch ?? fetch)(`${o.verify.replace(/\/+$/, "")}/public/v1/seals`);
  if (!r.ok) throw new Error(`GET /public/v1/seals: HTTP ${r.status}`);
  const body = (await r.json()) as {
    sealer?: { chainId: number };
    seals: { sealHash: string; txHash: string | null; recordedAt: string | null }[];
  };
  const known = new Set(o.log.events.flatMap((e) => (e.type === "seal" ? [e.sealHash] : [])));
  let found = 0;
  for (const s of body.seals) {
    if (known.has(s.sealHash) || s.txHash === null || s.recordedAt === null) continue;
    if (Date.parse(s.recordedAt) < o.sinceMs) continue;
    const receipt = await call<RawReceipt | null>(o.client, "eth_getTransactionReceipt", [
      s.txHash,
    ]);
    if (receipt === null) continue;
    const block = Number(receipt.blockNumber);
    const b = await call<{ timestamp: string }>(o.client, "eth_getBlockByNumber", [
      numberToHex(block),
      false,
    ]);
    const { fee, l1Fee } = receiptFee(receipt);
    o.log.emit({
      type: "seal",
      at: iso(clock.now()),
      sealHash: s.sealHash,
      chainId: body.sealer?.chainId ?? 0,
      txHash: s.txHash,
      block,
      blockTime: iso(Number(b.timestamp) * 1000),
      gasUsed: BigInt(receipt.gasUsed).toString(),
      l1Fee: l1Fee.toString(),
      fee: fee.toString(),
    });
    found++;
  }
  return found;
}
