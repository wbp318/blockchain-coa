// Transactions for the issuer admin (spec 9.1, 10.2). The service never holds the admin key: it
// prepares the call, and the admin sends it from their own wallet.
import type { Address, Hash } from "@vcoa/core";
import { decodeEventLog, encodeFunctionData, type Hex } from "viem";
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

/** `setSigner(issuerId, signer, validFrom, validUntil)`: authorize a signing key (7.3). */
export function prepareSetSigner(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
  signer: Address;
  validFrom?: number;
  validUntil?: number;
}): PreparedCall {
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "setSigner",
      args: [BigInt(p.issuerId), p.signer as Hex, p.validFrom ?? 0, p.validUntil ?? 0],
    }),
  };
}

/**
 * `setSigner(issuerId, signer, 0, validUntil)`: end a signer normally, as in a rotation (7.3).
 * What it recorded stays valid; it may not write from `validUntil` on.
 */
export function prepareEndSigner(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
  signer: Address;
  validUntil: number;
}): PreparedCall {
  if (!Number.isSafeInteger(p.validUntil) || p.validUntil < 1)
    throw new Error("validUntil: a time");
  return prepareSetSigner({ ...p, validFrom: 0 });
}

/**
 * `invalidateSigner(issuerId, signer, invalidFrom)`: the key was not the lab's from this time on
 * (7.3). Everything it did from then is void until a current signer re-attests the genuine
 * records. An invalidated key can never be authorized again.
 */
export function prepareInvalidateSigner(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
  signer: Address;
  invalidFrom: number;
}): PreparedCall {
  if (!Number.isSafeInteger(p.invalidFrom) || p.invalidFrom < 1)
    throw new Error("invalidFrom: a time");
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "invalidateSigner",
      args: [BigInt(p.issuerId), p.signer as Hex, p.invalidFrom],
    }),
  };
}

/** `transferIssuerAdmin(issuerId, newAdmin)`: the first of two steps; the zero address cancels. */
export function prepareTransferIssuerAdmin(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
  newAdmin: Address;
}): PreparedCall {
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "transferIssuerAdmin",
      args: [BigInt(p.issuerId), p.newAdmin as Hex],
    }),
  };
}

/** `acceptIssuerAdmin(issuerId)`: the second step, sent from the new admin's wallet. */
export function prepareAcceptIssuerAdmin(p: {
  chainId: number;
  registry: Address;
  issuerId: number;
}): PreparedCall {
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "acceptIssuerAdmin",
      args: [BigInt(p.issuerId)],
    }),
  };
}

/**
 * `registerIssuer(metadataHash, metadataURI)`: a new issuer, the sender its admin (7.4). For a
 * new lab, or a lab moving to another chain (8.7); the document can be set later.
 */
export function prepareRegisterIssuer(p: {
  chainId: number;
  registry: Address;
  metadataHash?: Hash;
  metadataURI?: string;
}): PreparedCall {
  const hash = p.metadataHash ?? "0".repeat(64);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("metadataHash is 64 lowercase hex");
  return {
    chainId: p.chainId,
    to: p.registry,
    data: encodeFunctionData({
      abi: coaRegistryAbi,
      functionName: "registerIssuer",
      args: [`0x${hash}`, p.metadataURI ?? ""],
    }),
  };
}

/** An issuer as its `IssuerRegistered` event announced it (7.4). */
export interface RegisteredIssuer {
  /** The registry that emitted the event, lowercase. */
  registry: Address;
  issuerId: number;
  /** The sender of `registerIssuer`, lowercase: the issuer's admin. */
  admin: Address;
  metadataHash: Hash;
  metadataURI: string;
}

/**
 * The issuers a transaction registered, read from its receipt's logs: the issuer id, the admin,
 * and which registry. Logs of other events or other contracts are skipped; `registry`, if given,
 * keeps only that registry's.
 */
export function issuersRegistered(
  logs: readonly { address: string; data: Hex; topics: readonly Hex[] }[],
  registry?: Address,
): RegisteredIssuer[] {
  const out: RegisteredIssuer[] = [];
  for (const log of logs) {
    const from = log.address.toLowerCase();
    if (registry !== undefined && from !== registry.toLowerCase()) continue;
    const [topic0, ...rest] = log.topics;
    if (topic0 === undefined) continue;
    const ev = (() => {
      try {
        return decodeEventLog({ abi: coaRegistryAbi, data: log.data, topics: [topic0, ...rest] });
      } catch {
        return undefined; // not one of the registry's events
      }
    })();
    if (ev?.eventName !== "IssuerRegistered") continue;
    out.push({
      registry: from as Address,
      issuerId: Number(ev.args.issuerId),
      admin: ev.args.admin.toLowerCase() as Address,
      metadataHash: ev.args.metadataHash.slice(2) as Hash,
      metadataURI: ev.args.metadataURI,
    });
  }
  return out;
}
