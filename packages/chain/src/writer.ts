// Registry writes through a Signer (plan P2.7), with the contract's custom errors decoded.
import type { Address, Hash } from "@vcoa/core";
import {
  type Chain,
  createWalletClient,
  decodeErrorResult,
  type Hex,
  type PublicClient,
  type Transport,
} from "viem";
import { coaRegistryAbi } from "./abi.ts";
import { type Signer, signerAccount } from "./signer.ts";

export const KIND_CODES = { Intake: 1, Coa: 2, EvidenceRoot: 3, Statement: 4, Seal: 5 } as const;

export interface RecordInput {
  kind: number;
  purpose: number;
  recordHash: Hash;
  batchRef?: Hash | undefined;
  fileHash?: Hash | undefined;
  supersedes?: Hash | undefined;
}

/** A registry call that reverted, with the contract's error name when it is one of its own. */
export class RegistryRevert extends Error {
  override readonly name = "RegistryRevert";
  readonly errorName: string | undefined;

  constructor(errorName: string | undefined, message: string) {
    super(message);
    this.errorName = errorName;
  }
}

const ZERO = "0".repeat(64);
const hex32 = (h: Hash | undefined): Hex => `0x${h ?? ZERO}`;

/**
 * The registry's custom error name inside an error, if there is one. Walks the cause chain by
 * shape rather than by class, because the error may come from another copy of viem (for
 * example a client created by a test framework).
 */
export function decodeRegistryError(e: unknown): string | undefined {
  const seen = new Set<unknown>();
  for (let cur: unknown = e; cur !== null && typeof cur === "object" && !seen.has(cur); ) {
    seen.add(cur);
    const x = cur as { data?: unknown; raw?: unknown; cause?: unknown };
    const named = (x.data as { errorName?: unknown } | undefined)?.errorName;
    if (typeof named === "string") return named;
    for (const candidate of [x.raw, x.data]) {
      if (typeof candidate === "string" && /^0x[0-9a-fA-F]{8,}$/.test(candidate)) {
        try {
          return decodeErrorResult({ abi: coaRegistryAbi, data: candidate as Hex }).errorName;
        } catch {
          // Not one of the registry's errors.
        }
      }
    }
    cur = x.cause;
  }
  return undefined;
}

export interface WriterOptions {
  publicClient: PublicClient;
  transport: Transport;
  chain: Chain;
  registry: Address;
  signer: Signer;
}

export class RegistryWriter {
  private readonly o: WriterOptions;
  private readonly wallet;

  constructor(options: WriterOptions) {
    this.o = options;
    this.wallet = createWalletClient({
      account: signerAccount(options.signer),
      chain: options.chain,
      transport: options.transport,
    });
  }

  /** Simulate, send, and wait for the receipt. Throws RegistryRevert on a revert. */
  private async send(
    functionName: string,
    args: readonly unknown[],
  ): Promise<{ txHash: Hex; blockNumber: bigint }> {
    const call = {
      address: this.o.registry as Hex,
      abi: coaRegistryAbi,
      functionName: functionName as never,
      args: args as never,
      account: this.wallet.account,
    };
    try {
      const { request } = await this.o.publicClient.simulateContract(call);
      const txHash = await this.wallet.writeContract(request as never);
      const receipt = await this.o.publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success")
        throw new RegistryRevert(undefined, `${functionName} reverted in ${txHash}`);
      return { txHash, blockNumber: receipt.blockNumber };
    } catch (e) {
      if (e instanceof RegistryRevert) throw e;
      const errorName = decodeRegistryError(e);
      if (errorName !== undefined)
        throw new RegistryRevert(errorName, `${functionName} reverted with ${errorName}`);
      throw e;
    }
  }

  registerIssuer(metadataHash: Hash, metadataURI: string) {
    return this.send("registerIssuer", [hex32(metadataHash), metadataURI]);
  }

  setIssuerMetadata(issuerId: number, metadataHash: Hash, metadataURI: string) {
    return this.send("setIssuerMetadata", [BigInt(issuerId), hex32(metadataHash), metadataURI]);
  }

  setSigner(issuerId: number, signer: Address, validFrom = 0, validUntil = 0) {
    return this.send("setSigner", [BigInt(issuerId), signer, validFrom, validUntil]);
  }

  invalidateSigner(issuerId: number, signer: Address, invalidFrom: number) {
    return this.send("invalidateSigner", [BigInt(issuerId), signer, invalidFrom]);
  }

  /** The first of the two steps that move the issuer's admin (7.3); the new admin accepts. */
  transferIssuerAdmin(issuerId: number, newAdmin: Address) {
    return this.send("transferIssuerAdmin", [BigInt(issuerId), newAdmin]);
  }

  record(issuerId: number, input: RecordInput) {
    return this.send("record", [BigInt(issuerId), toAbiInput(input)]);
  }

  recordBatch(issuerId: number, inputs: readonly RecordInput[]) {
    return this.send("recordBatch", [BigInt(issuerId), inputs.map(toAbiInput)]);
  }

  revoke(issuerId: number, recordHash: Hash, reasonCode: number, reasonHash?: Hash) {
    return this.send("revoke", [
      BigInt(issuerId),
      hex32(recordHash),
      reasonCode,
      hex32(reasonHash),
    ]);
  }
}

function toAbiInput(i: RecordInput) {
  return {
    kind: i.kind,
    purpose: i.purpose,
    recordHash: hex32(i.recordHash),
    batchRef: hex32(i.batchRef),
    fileHash: hex32(i.fileHash),
    supersedes: hex32(i.supersedes),
  };
}
