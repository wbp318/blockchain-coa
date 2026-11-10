// Transactions for the issuer admin (spec 9.1, 10.2). The service never holds the admin key: it
// prepares the call, and the admin sends it from their own wallet.
import type { Address, Hash } from "@vcoa/core";
import { encodeFunctionData, type Hex } from "viem";
import { coaRegistryAbi } from "./abi.ts";

export interface PreparedCall {
  chainId: number;
  to: Address;
  data: Hex;
}

/** `setIssuerMetadata(issuerId, metadataHash, metadataURI)`, for a new issuer metadata document. */
export function prepareSetIssuerMetadata(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
  metadataHash: Hash;
  metadataURI: string;
}): PreparedCall {
  if (!/^[0-9a-f]{64}$/.test(p.metadataHash)) throw new Error("metadataHash is 64 lowercase hex");
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "setIssuerMetadata",
      args: [BigInt(p.issuerId), `0x${p.metadataHash}`, p.metadataURI],
    }),
  };
}
