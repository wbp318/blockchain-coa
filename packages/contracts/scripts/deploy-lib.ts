// Deterministic deployment of CoaRegistry (plan P2.6, spec 7.6): CREATE2 through the standard
// deterministic deployment proxy, so the registry has the same address on every chain.
//
// The proxy (github.com/Arachnid/deterministic-deployment-proxy, Unlicense) is at the same
// address on every chain where it is deployed, because it is deployed by a presigned
// transaction from a one-time account. It is present on Ethereum and Base. On a local network
// this script sends that presigned transaction itself.
//
// The registry has no constructor arguments and no owner, so anyone deploying the same
// bytecode with the same salt gets the same, identical contract: front-running a deployment
// changes nothing.
import {
  type Address,
  getContractAddress,
  type Hex,
  keccak256,
  type PublicClient,
  type WalletClient,
} from "viem";

export const DEPLOYER: Address = "0x4e59b44847b379578588920ca78fbf26c0b4956c";
export const DEPLOYER_SIGNER: Address = "0x3fab184622dc19b6109349b94811493bf2a45362";
/** The proxy's presigned deployment transaction (pre-EIP-155, gas price 100 gwei, gas 100,000). */
export const DEPLOYER_TX: Hex =
  "0xf8a58085174876e800830186a08080b853604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf31ba02222222222222222222222222222222222222222222222222222222222222222a02222222222222222222222222222222222222222222222222222222222222222";
/** Version 1 of the registry is deployed with a zero salt. */
export const SALT: Hex = `0x${"0".repeat(64)}`;

/** Chains the deployment records are kept for (spec 8, plan P2.6). */
export const CHAINS: Record<number, { name: string; production: boolean }> = {
  31337: { name: "Hardhat local network", production: false },
  84532: { name: "Base Sepolia", production: false },
  11155111: { name: "Ethereum Sepolia", production: false },
  8453: { name: "Base", production: true },
  1: { name: "Ethereum", production: true },
};

export function registryAddress(initCode: Hex): Address {
  return getContractAddress({ opcode: "CREATE2", from: DEPLOYER, salt: SALT, bytecode: initCode });
}

export interface DeploymentRecord {
  chainId: number;
  chain: string;
  contract: "CoaRegistry";
  address: Address;
  deployer: Address;
  salt: Hex;
  txHash: Hex | null;
  blockNumber: number | null;
  initCodeHash: Hex;
  runtimeBytecodeHash: Hex;
  compiler: { version: string; evmVersion: string; optimizer: { enabled: boolean; runs: number } };
}

export interface DeployOptions {
  publicClient: PublicClient;
  walletClient: WalletClient;
  initCode: Hex;
  compiler: DeploymentRecord["compiler"];
  /** Local networks only: install the proxy with its presigned transaction if it is missing. */
  installProxy?: (rawTx: Hex, fundSigner: () => Promise<void>) => Promise<void>;
}

/**
 * Deploy the registry if it is not deployed yet, and return the deployment record. Idempotent:
 * on a chain where the registry already exists, nothing is sent and txHash is null.
 */
export async function deployRegistry(opts: DeployOptions): Promise<DeploymentRecord> {
  const { publicClient, walletClient, initCode } = opts;
  const chainId = await publicClient.getChainId();
  const chain = CHAINS[chainId];
  if (chain === undefined) throw new Error(`chain ${chainId} is not a deployment target`);

  if ((await publicClient.getCode({ address: DEPLOYER })) === undefined) {
    if (opts.installProxy === undefined) {
      throw new Error(`the deterministic deployment proxy is not on chain ${chainId}`);
    }
    await opts.installProxy(DEPLOYER_TX, async () => {
      const account = walletClient.account;
      if (account === undefined) throw new Error("wallet has no account");
      const hash = await walletClient.sendTransaction({
        account,
        chain: walletClient.chain,
        to: DEPLOYER_SIGNER,
        value: 10_000_000_000_000_000n, // 100,000 gas at 100 gwei
      });
      await publicClient.waitForTransactionReceipt({ hash });
    });
    if ((await publicClient.getCode({ address: DEPLOYER })) === undefined) {
      throw new Error("installing the deterministic deployment proxy failed");
    }
  }

  const address = registryAddress(initCode);
  let txHash: Hex | null = null;
  let blockNumber: number | null = null;
  if ((await publicClient.getCode({ address })) === undefined) {
    const account = walletClient.account;
    if (account === undefined) throw new Error("wallet has no account");
    txHash = await walletClient.sendTransaction({
      account,
      chain: walletClient.chain,
      to: DEPLOYER,
      data: `${SALT}${initCode.slice(2)}` as Hex,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (receipt.status !== "success") throw new Error(`deployment transaction ${txHash} reverted`);
    blockNumber = Number(receipt.blockNumber);
  }
  const runtime = await publicClient.getCode({ address });
  if (runtime === undefined) throw new Error(`no code at ${address} after deployment`);

  return {
    chainId,
    chain: chain.name,
    contract: "CoaRegistry",
    address,
    deployer: DEPLOYER,
    salt: SALT,
    txHash,
    blockNumber,
    initCodeHash: keccak256(initCode),
    runtimeBytecodeHash: keccak256(runtime),
    compiler: opts.compiler,
  };
}
