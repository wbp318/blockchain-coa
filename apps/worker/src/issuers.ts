// A lab admin's first transaction on a chain: registering its issuer (spec 7.4; runbooks RB-02
// steps 1 and 2, RB-08 step 4). The service never holds the admin key. It prepares the call,
// after checking that the address is a registry on that chain, since a transaction to an address
// with no contract succeeds and registers nothing. Once the admin has sent it, it reads the issuer
// id and the block from the transaction, which the operator's next commands need.
import {
  coaRegistryAbi,
  issuersRegistered,
  type PreparedCall,
  prepareRegisterIssuer,
  type RegisteredIssuer,
} from "@vcoa/chain";
import type { Hex } from "viem";
import type { ViemChainPort } from "./chain.ts";

/** The registry's protocol version, or undefined when the address holds no registry. */
async function registryVersion(port: ViemChainPort, registry: Hex): Promise<number | undefined> {
  try {
    return Number(
      await port.client.readContract({
        address: registry,
        abi: coaRegistryAbi,
        functionName: "VERSION",
      }),
    );
  } catch {
    return undefined;
  }
}

async function sameChain(port: ViemChainPort): Promise<void> {
  const actual = await port.client.getChainId();
  if (actual !== port.chainId)
    throw new Error(`the endpoint given for chain ${port.chainId} is chain ${actual}`);
}

/** `registerIssuer` for the admin's wallet, once the registry is known to be there. */
export async function registrationCall(
  port: ViemChainPort,
  p: { registry: Hex; metadataHash?: string; metadataURI?: string },
): Promise<{ call: PreparedCall; version: number }> {
  await sameChain(port);
  const version = await registryVersion(port, p.registry);
  if (version === undefined)
    throw new Error(
      `${p.registry} is not a registry on chain ${port.chainId}: a transaction to it would succeed and register nothing`,
    );
  return { call: prepareRegisterIssuer({ chainId: port.chainId, ...p }), version };
}

export interface Registration {
  blockNumber: bigint;
  /** Whether the block is final (spec 8.6); before then a reorganization could change the id. */
  final: boolean;
  /**
   * Each issuer, and whether its admin is a contract. A multi-signature wallet is one, as spec
   * 10.2 recommends; an address with no code is a single key.
   */
  issuers: (RegisteredIssuer & { adminIsContract: boolean })[];
}

/** The issuers the admin's transaction registered, on `registry` if given. */
export async function findRegistration(
  port: ViemChainPort,
  txHash: Hex,
  registry?: Hex,
): Promise<Registration> {
  await sameChain(port);
  const receipt = await port.client.getTransactionReceipt({ hash: txHash }).catch(() => undefined);
  if (receipt === undefined)
    throw new Error(
      `no transaction ${txHash} on chain ${port.chainId}: not yet in a block, or sent on another chain`,
    );
  if (receipt.status !== "success")
    throw new Error(
      `transaction ${txHash} failed in block ${receipt.blockNumber}: it registered nothing`,
    );
  const issuers = issuersRegistered(receipt.logs, registry);
  if (issuers.length === 0)
    throw new Error(
      `transaction ${txHash} registered no issuer${registry === undefined ? "" : ` on ${registry}`}`,
    );
  return {
    blockNumber: receipt.blockNumber,
    final: (await port.finalizedBlock()) >= receipt.blockNumber,
    issuers: await Promise.all(
      issuers.map(async (i) => {
        const code = await port.client.getCode({ address: i.admin as Hex });
        return { ...i, adminIsContract: code !== undefined && code !== "0x" };
      }),
    ),
  };
}

/** What `issuer:register-call` prints. */
export async function registerCallReport(
  port: ViemChainPort,
  p: { registry: Hex; metadataHash?: string; metadataURI?: string },
): Promise<string[]> {
  const { call, version } = await registrationCall(port, p);
  return [
    `The registry (version ${version}) at ${call.to} on chain ${port.chainId}.`,
    "Send this from the lab's multi-signature wallet, with no value. The sender becomes the issuer's admin, so never send it from one key holder's own address:",
    JSON.stringify(call, null, 2),
    `Then: issuer:registered --chain ${port.chainId} --tx <its transaction hash> --registry ${call.to}`,
  ];
}

/** What `issuer:registered` prints; the command fails until the block is final. */
export async function registeredReport(
  port: ViemChainPort,
  txHash: Hex,
  registry?: Hex,
): Promise<{ lines: string[]; final: boolean }> {
  const found = await findRegistration(port, txHash, registry);
  const lines: string[] = [];
  for (const i of found.issuers) {
    lines.push(
      `issuer ${i.issuerId} on the registry at ${i.registry}, chain ${port.chainId}: admin ${i.admin}, block ${found.blockNumber}`,
    );
    if (!i.adminIsContract)
      lines.push(
        `  Warning: the admin ${i.admin} is a single key, not a wallet contract. Spec 10.2 recommends a 2-of-3 multi-signature wallet; the admin can hand the issuer to one with transferIssuerAdmin.`,
      );
  }
  lines.push(
    found.final
      ? `Final. Use --issuer ${found.issuers[0]?.issuerId} with org:create, org:sealer, or org:move-chain for this chain; where the runbook asks for the block of the registration, it is ${found.blockNumber}.`
      : `Block ${found.blockNumber} is not yet final on chain ${port.chainId}, and until it is a reorganization could change the issuer id. Run this again before org:create, org:sealer, or org:move-chain.`,
  );
  return { lines, final: found.final };
}
