// A registry reader over two or more independently operated endpoints (spec 6.7, "Chain
// reads"; spec 8.4, rule R2). A snapshot takes the latest block number from the first endpoint
// and performs every read at that block on every endpoint; the answers must agree. If an
// endpoint has not reached the block yet, the read is retried until a timeout. Disagreement, or
// no agreement in time, throws ChainReadError, which core's verify() reports as ERROR.
import type {
  Address,
  ChainAccess,
  Hash,
  IssuerInfo,
  RecordView,
  RegistrySnapshot,
  SignerState,
} from "@vcoa/core";
import type { Hex, PublicClient } from "viem";
import { coaRegistryAbi } from "./abi.ts";

export class ChainReadError extends Error {
  override readonly name = "ChainReadError";
}

export interface ReaderOptions {
  /** Endpoints per chain id. Each must be operated by a different party in production. */
  endpoints: Record<number, readonly PublicClient[]>;
  /** Allow a single endpoint. For local development and tests only. */
  allowSingleEndpoint?: boolean;
  /** How long to wait for a lagging endpoint to reach the pinned block. Default 5 s. */
  laggingTimeoutMs?: number;
  /** Batch history pages. Default 500. */
  pageSize?: number;
}

const ZERO32 = `0x${"0".repeat(64)}`;
const strip = (h: Hex): Hash => h.slice(2).toLowerCase();
const lower = (a: string): Address => a.toLowerCase();

/** Stable text for comparing answers, including bigints. */
function same(a: unknown, b: unknown): boolean {
  const s = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
  return s(a) === s(b);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function looksLikeLag(e: unknown): boolean {
  const text =
    e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e);
  return /header not found|unknown block|block not found|cannot query unfinalized|missing trie node|not yet/i.test(
    text,
  );
}

export class MultiEndpointReader implements ChainAccess {
  private readonly opts: Required<Omit<ReaderOptions, "endpoints">> &
    Pick<ReaderOptions, "endpoints">;

  constructor(options: ReaderOptions) {
    this.opts = {
      allowSingleEndpoint: false,
      laggingTimeoutMs: 5000,
      pageSize: 500,
      ...options,
    };
    for (const [chainId, clients] of Object.entries(options.endpoints)) {
      const min = this.opts.allowSingleEndpoint ? 1 : 2;
      if (clients.length < min) {
        throw new ChainReadError(`chain ${chainId} needs at least ${min} independent endpoints`);
      }
    }
  }

  async snapshot(chainId: number, registry: Address): Promise<RegistrySnapshot> {
    const clients = this.opts.endpoints[chainId];
    if (clients === undefined || clients.length === 0) {
      throw new ChainReadError(`no endpoints configured for chain ${chainId}`);
    }
    const first = clients[0] as PublicClient;
    let blockNumber: bigint;
    try {
      blockNumber = await first.getBlockNumber();
    } catch (e) {
      throw new ChainReadError(
        `endpoint 1 for chain ${chainId} did not answer: ${(e as Error).message}`,
      );
    }
    const address = registry as Hex;
    const { laggingTimeoutMs, pageSize } = this.opts;

    /** One call on every endpoint at the pinned block; all answers must agree. */
    const agree = async <T>(what: string, call: (c: PublicClient) => Promise<T>): Promise<T> => {
      const answers: T[] = [];
      for (const [i, client] of clients.entries()) {
        const deadline = Date.now() + laggingTimeoutMs;
        for (;;) {
          try {
            answers.push(await call(client));
            break;
          } catch (e) {
            if (looksLikeLag(e) && Date.now() < deadline) {
              await sleep(250);
              continue;
            }
            throw new ChainReadError(`${what}: endpoint ${i + 1} failed: ${(e as Error).message}`);
          }
        }
      }
      for (const [i, a] of answers.entries()) {
        if (!same(a, answers[0])) {
          throw new ChainReadError(
            `${what}: endpoints 1 and ${i + 1} disagree at block ${blockNumber}`,
          );
        }
      }
      return answers[0] as T;
    };

    const read = <F extends Parameters<PublicClient["readContract"]>[0]["functionName"]>(
      functionName: F,
      args: readonly unknown[],
    ) =>
      agree(`${functionName}`, (c) =>
        c.readContract({
          address,
          abi: coaRegistryAbi,
          functionName: functionName as never,
          args: args as never,
          blockNumber,
        }),
      );

    const snap: RegistrySnapshot = {
      chainId,
      registry,
      blockNumber: Number(blockNumber),

      async getRecord(issuerId, recordHash): Promise<RecordView | undefined> {
        const [rec, change, reattest, effective] = (await read("getRecord", [
          BigInt(issuerId),
          `0x${recordHash}`,
        ])) as readonly [
          {
            batchRef: Hex;
            fileHash: Hex;
            supersedes: Hex;
            recordedAt: number;
            signer: Hex;
            kind: number;
            status: number;
            purpose: number;
          },
          { ref: Hex; at: number; by: Hex; reasonCode: number },
          { signer: Hex; at: number },
          number,
        ];
        if (rec.kind === 0) return undefined;
        return {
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
          reattest: { signer: lower(reattest.signer), at: reattest.at },
          effective: effective as RecordView["effective"],
        };
      },

      async getSigner(issuerId, signer): Promise<SignerState> {
        const s = (await read("getSigner", [BigInt(issuerId), signer])) as {
          validFrom: number;
          validUntil: number;
          invalidFrom: number;
        };
        return { validFrom: s.validFrom, validUntil: s.validUntil, invalidFrom: s.invalidFrom };
      },

      async getIssuer(issuerId): Promise<IssuerInfo | undefined> {
        const i = (await read("getIssuer", [BigInt(issuerId)])) as {
          admin: Hex;
          pendingAdmin: Hex;
          registeredAt: number;
          metadataHash: Hex;
          metadataURI: string;
        };
        if (/^0x0{40}$/.test(i.admin)) return undefined;
        return {
          admin: lower(i.admin),
          pendingAdmin: lower(i.pendingAdmin),
          registeredAt: i.registeredAt,
          metadataHash: strip(i.metadataHash),
          metadataURI: i.metadataURI,
        };
      },

      async recordHashByFile(issuerId, fileHash): Promise<Hash | undefined> {
        const h = (await read("recordHashByFile", [BigInt(issuerId), `0x${fileHash}`])) as Hex;
        return h === ZERO32 ? undefined : strip(h);
      },

      async batchRecords(issuerId, batchRef): Promise<Hash[]> {
        const count = (await read("batchRecordCount", [
          BigInt(issuerId),
          `0x${batchRef}`,
        ])) as bigint;
        const out: Hash[] = [];
        for (let offset = 0n; offset < count; offset += BigInt(pageSize)) {
          const page = (await read("batchRecords", [
            BigInt(issuerId),
            `0x${batchRef}`,
            offset,
            BigInt(pageSize),
          ])) as readonly Hex[];
          out.push(...page.map(strip));
        }
        return out;
      },

      async finalizedTimestamp(): Promise<number> {
        // Endpoints may be a block apart on what is finalized; take the most conservative.
        let min = Number.POSITIVE_INFINITY;
        for (const [i, c] of clients.entries()) {
          try {
            const b = await c.getBlock({ blockTag: "finalized" });
            min = Math.min(min, Number(b.timestamp));
          } catch (e) {
            throw new ChainReadError(
              `finalized block: endpoint ${i + 1} failed: ${(e as Error).message}`,
            );
          }
        }
        return min;
      },
    };
    return snap;
  }
}
