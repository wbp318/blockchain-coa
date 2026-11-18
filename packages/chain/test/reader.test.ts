import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  type Hex,
  type PublicClient,
  parseTransaction,
} from "viem";
import { describe, expect, test } from "vitest";
import {
  ChainReadError,
  coaRegistryAbi,
  decodeRegistryError,
  LocalKeySigner,
  MultiEndpointReader,
  signerAccount,
} from "../src/index.ts";

const REGISTRY = `0x${"11".repeat(20)}`;
const h = (c: string) => c.repeat(64);
const ZERO_ADDR = `0x${"00".repeat(20)}`;

type Answers = Record<string, unknown>;

/** A fake endpoint: answers eth_call from canned results and records the block each call used. */
function endpoint(opts: {
  block: bigint;
  answers: Answers;
  lagFor?: number;
  fail?: boolean;
  finalizedTs?: bigint;
}) {
  const blocks: string[] = [];
  let lag = opts.lagFor ?? 0;
  const client = createPublicClient({
    transport: custom({
      async request({ method, params }) {
        if (opts.fail) throw new Error("connection refused");
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_blockNumber") return `0x${opts.block.toString(16)}`;
        if (method === "eth_getBlockByNumber") {
          return {
            number: "0x1",
            timestamp: `0x${(opts.finalizedTs ?? 1000n).toString(16)}`,
            hash: `0x${h("a")}`,
            transactions: [],
          };
        }
        if (method === "eth_call") {
          const [call, tag] = params as [{ data: Hex }, string];
          if (lag > 0) {
            lag--;
            throw new Error("header not found");
          }
          blocks.push(tag);
          const { functionName } = decodeFunctionData({ abi: coaRegistryAbi, data: call.data });
          const result = opts.answers[functionName];
          return encodeFunctionResult({ abi: coaRegistryAbi, functionName, result } as never);
        }
        throw new Error(`unexpected ${method}`);
      },
    }),
  }) as unknown as PublicClient;
  return { client, blocks };
}

const record = {
  batchRef: `0x${h("b")}`,
  fileHash: `0x${h("f")}`,
  supersedes: `0x${h("0")}`,
  recordedAt: 1_800_000_060,
  signer: `0x${"ab".repeat(20)}`,
  kind: 2,
  status: 1,
  purpose: 1,
};
const answers: Answers = {
  getRecord: [
    record,
    { ref: `0x${h("0")}`, at: 0, by: ZERO_ADDR, reasonCode: 0 },
    { signer: ZERO_ADDR, at: 0 },
    1,
  ],
  getSigner: { validFrom: 10, validUntil: 0, invalidFrom: 0 },
  getIssuer: {
    admin: `0x${"cd".repeat(20)}`,
    pendingAdmin: ZERO_ADDR,
    registeredAt: 5,
    metadataHash: `0x${h("c")}`,
    metadataURI: "u",
  },
  recordHashByFile: `0x${h("0")}`,
  batchRecordCount: 3n,
  batchRecords: [`0x${h("1")}`, `0x${h("2")}`],
  batchIssuerCount: 3n,
  batchIssuers: [2n, 7n],
};

const reader = (
  clients: PublicClient[],
  more: { laggingTimeoutMs?: number; pageSize?: number } = {},
) => new MultiEndpointReader({ endpoints: { 8453: clients }, ...more });

describe("MultiEndpointReader", () => {
  // T12: at least two endpoints, unless one is explicitly allowed.
  test("requires two endpoints unless a single one is allowed", () => {
    const one = endpoint({ block: 5n, answers }).client;
    expect(() => new MultiEndpointReader({ endpoints: { 8453: [one] } })).toThrow(ChainReadError);
    expect(
      () => new MultiEndpointReader({ endpoints: { 8453: [one] }, allowSingleEndpoint: true }),
    ).not.toThrow();
  });

  test("agreeing endpoints: values converted to core's types", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 101n, answers });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    expect(snap.blockNumber).toBe(100);
    expect(await snap.getRecord(1, h("9"))).toEqual({
      record: {
        batchRef: h("b"),
        fileHash: h("f"),
        supersedes: h("0"),
        recordedAt: 1_800_000_060,
        signer: `0x${"ab".repeat(20)}`,
        kind: 2,
        status: 1,
        purpose: 1,
      },
      change: { ref: h("0"), at: 0, by: ZERO_ADDR, reasonCode: 0 },
      reattest: { signer: ZERO_ADDR, at: 0 },
      effective: 1,
    });
    expect(await snap.getIssuer(1)).toEqual({
      admin: `0x${"cd".repeat(20)}`,
      pendingAdmin: ZERO_ADDR,
      registeredAt: 5,
      metadataHash: h("c"),
      metadataURI: "u",
    });
    expect(await snap.recordHashByFile(1, h("f"))).toBeUndefined();
    expect(await snap.getSigner(1, `0x${"ab".repeat(20)}`)).toEqual({
      validFrom: 10,
      validUntil: 0,
      invalidFrom: 0,
    });
  });

  test("every read on every endpoint is made at the first endpoint's block", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 250n, answers });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    await snap.getRecord(1, h("9"));
    await snap.getSigner(1, `0x${"ab".repeat(20)}`);
    expect(new Set([...a.blocks, ...b.blocks])).toEqual(new Set(["0x64"]));
  });

  // T12: endpoints that disagree give an error, never an answer.
  test("disagreement is an error, never an answer", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({
      block: 100n,
      answers: { ...answers, getSigner: { validFrom: 10, validUntil: 0, invalidFrom: 11 } },
    });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    await expect(snap.getSigner(1, `0x${"ab".repeat(20)}`)).rejects.toThrow(/disagree/);
    await expect(snap.getRecord(1, h("9"))).resolves.toBeDefined();
  });

  test("a lagging endpoint is retried until it reaches the block", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 99n, answers, lagFor: 2 });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    await expect(snap.getIssuer(1)).resolves.toBeDefined();
  });

  test("an endpoint that stays behind past the timeout is an error", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 99n, answers, lagFor: 1000 });
    const snap = await reader([a.client, b.client], { laggingTimeoutMs: 600 }).snapshot(
      8453,
      REGISTRY,
    );
    await expect(snap.getIssuer(1)).rejects.toThrow(ChainReadError);
  });

  test("an endpoint that does not answer is an error", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 100n, answers, fail: true });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    await expect(snap.getIssuer(1)).rejects.toThrow(ChainReadError);
    const r = reader([b.client, a.client]);
    await expect(r.snapshot(8453, REGISTRY)).rejects.toThrow(ChainReadError);
    await expect(r.snapshot(1, REGISTRY)).rejects.toThrow(/no endpoints/);
  });

  test("batch history pages through the whole list", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 100n, answers });
    const snap = await reader([a.client, b.client], { pageSize: 2 }).snapshot(8453, REGISTRY);
    // A count of 3 at page size 2 is two pages; the fake returns the same two each time.
    expect(await snap.batchRecords(1, h("b"))).toEqual([h("1"), h("2"), h("1"), h("2")]);
  });

  test("every issuer under a batch reference, paged, as numbers (state mode, 14.1)", async () => {
    const a = endpoint({ block: 100n, answers });
    const b = endpoint({ block: 100n, answers });
    const snap = await reader([a.client, b.client], { pageSize: 2 }).snapshot(8453, REGISTRY);
    expect(await snap.batchIssuers?.(h("b"))).toEqual([2, 7, 2, 7]);
  });

  test("finalized time is the most conservative of the endpoints", async () => {
    const a = endpoint({ block: 100n, answers, finalizedTs: 2000n });
    const b = endpoint({ block: 100n, answers, finalizedTs: 1990n });
    const snap = await reader([a.client, b.client]).snapshot(8453, REGISTRY);
    expect(await snap.finalizedTimestamp()).toBe(1990);
  });
});

describe("Signer", () => {
  test("a local key signs transactions; its account refuses anything else", async () => {
    const s = LocalKeySigner.random();
    expect(s.address).toMatch(/^0x[0-9a-f]{40}$/);
    const raw = await s.signTransaction({
      chainId: 8453,
      nonce: 0,
      to: REGISTRY as Hex,
      gas: 21000n,
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 1n,
    });
    expect(parseTransaction(raw).chainId).toBe(8453);
    await expect(signerAccount(s).signMessage({ message: "hi" })).rejects.toThrow(
      /registry transactions only/,
    );
  });
});

describe("decodeRegistryError", () => {
  test("names the contract's custom error", async () => {
    const data = encodeErrorResult({ abi: coaRegistryAbi, errorName: "FileAlreadyRecorded" });
    const client = createPublicClient({
      transport: custom({
        async request({ method }) {
          if (method === "eth_chainId") return "0x2105";
          if (method === "eth_call") {
            const e = new Error("execution reverted") as Error & { data: Hex; code: number };
            e.data = data;
            e.code = 3;
            throw e;
          }
          throw new Error(method);
        },
      }),
    });
    try {
      await client.simulateContract({
        address: REGISTRY as Hex,
        abi: coaRegistryAbi,
        functionName: "revoke",
        args: [1n, `0x${h("1")}`, 1, `0x${h("2")}`],
        account: `0x${"ab".repeat(20)}`,
      });
      expect.unreachable();
    } catch (e) {
      expect(decodeRegistryError(e)).toBe("FileAlreadyRecorded");
    }
    expect(decodeRegistryError(new Error("x"))).toBeUndefined();
  });
});
