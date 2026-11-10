import { decodeFunctionData } from "viem";
import { describe, expect, test } from "vitest";
import { coaRegistryAbi, prepareSetIssuerMetadata } from "../src/index.ts";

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
});
