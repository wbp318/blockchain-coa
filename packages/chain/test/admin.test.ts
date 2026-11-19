import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  type Hex,
} from "viem";
import { describe, expect, test } from "vitest";
import {
  coaRegistryAbi,
  issuersRegistered,
  prepareAcceptIssuerAdmin,
  prepareEndSigner,
  prepareInvalidateSigner,
  prepareRegisterIssuer,
  prepareSetIssuerMetadata,
  prepareTransferIssuerAdmin,
} from "../src/index.ts";

const at = { chainId: 8453, registry: `0x${"11".repeat(20)}` as const, issuerId: 7 };
const signer = `0x${"0a".repeat(20)}` as const;
const decode = (data: `0x${string}`) => decodeFunctionData({ abi: coaRegistryAbi, data });

describe("admin calls", () => {
  test("setIssuerMetadata is encoded for the registry, to be sent from the admin's wallet", () => {
    const call = prepareSetIssuerMetadata({
      chainId: 8453,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 7,
      metadataHash: "ab".repeat(32),
      metadataURI: "https://verify.lab.example/.well-known/coa-issuer.json",
    });
    expect(call).toMatchObject({ chainId: 8453, to: `0x${"11".repeat(20)}` });
    expect(decodeFunctionData({ abi: coaRegistryAbi, data: call.data })).toEqual({
      functionName: "setIssuerMetadata",
      args: [7n, `0x${"ab".repeat(32)}`, "https://verify.lab.example/.well-known/coa-issuer.json"],
    });
    expect(() =>
      prepareSetIssuerMetadata({
        ...call,
        registry: call.to,
        issuerId: 7,
        metadataHash: "x",
        metadataURI: "",
      }),
    ).toThrow();
  });

  test("the signer: ended normally, or invalidated from a time (7.3)", () => {
    expect(decode(prepareEndSigner({ ...at, signer, validUntil: 1_800_000_000 }).data)).toEqual({
      functionName: "setSigner",
      args: [7n, getAddress(signer), 0, 1_800_000_000],
    });
    expect(
      decode(prepareInvalidateSigner({ ...at, signer, invalidFrom: 1_700_000_000 }).data),
    ).toEqual({ functionName: "invalidateSigner", args: [7n, getAddress(signer), 1_700_000_000] });
    expect(() => prepareInvalidateSigner({ ...at, signer, invalidFrom: 0 })).toThrow();
    expect(() => prepareEndSigner({ ...at, signer, validUntil: 0 })).toThrow();
  });

  test("the admin role, in two steps; and a new issuer, its sender the admin", () => {
    const next = `0x${"0b".repeat(20)}` as const;
    expect(decode(prepareTransferIssuerAdmin({ ...at, newAdmin: next }).data)).toEqual({
      functionName: "transferIssuerAdmin",
      args: [7n, getAddress(next)],
    });
    expect(decode(prepareAcceptIssuerAdmin(at).data)).toEqual({
      functionName: "acceptIssuerAdmin",
      args: [7n],
    });
    const reg = prepareRegisterIssuer({ chainId: 10, registry: at.registry });
    expect(reg.chainId).toBe(10);
    expect(decode(reg.data)).toEqual({
      functionName: "registerIssuer",
      args: [`0x${"0".repeat(64)}`, ""],
    });
  });

  test("a registration's issuer id and admin are read from the transaction's logs", () => {
    const admin = getAddress(`0x${"aa".repeat(20)}`); // checksummed, as a node returns it
    const registered = {
      address: getAddress(at.registry),
      topics: encodeEventTopics({
        abi: coaRegistryAbi,
        eventName: "IssuerRegistered",
        args: { issuerId: 12n, admin },
      }) as Hex[],
      data: encodeAbiParameters(
        [{ type: "bytes32" }, { type: "string" }],
        [`0x${"cd".repeat(32)}`, "https://verify.lab.example/.well-known/coa-issuer.json"],
      ),
    };
    // Another event of the registry, and a log of another contract, are skipped.
    const other = {
      address: at.registry,
      topics: encodeEventTopics({
        abi: coaRegistryAbi,
        eventName: "IssuerAdminTransferStarted",
        args: { issuerId: 12n, newAdmin: admin },
      }) as Hex[],
      data: "0x" as const,
    };
    const elsewhere = {
      address: `0x${"22".repeat(20)}`,
      topics: [`0x${"ee".repeat(32)}`] as const,
      data: "0x" as const,
    };
    const expected = {
      registry: at.registry,
      issuerId: 12,
      admin: admin.toLowerCase(),
      metadataHash: "cd".repeat(32),
      metadataURI: "https://verify.lab.example/.well-known/coa-issuer.json",
    };
    expect(issuersRegistered([elsewhere, other, registered])).toEqual([expected]);
    expect(issuersRegistered([registered], at.registry)).toEqual([expected]);
    expect(issuersRegistered([registered], `0x${"33".repeat(20)}`)).toEqual([]);
  });
});
