// A local chain for the worker's tests: a Hardhat node with the registry deployed, plus helpers
// to register issuers and to control mining, fees, and reorganizations.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { coaRegistryAbi, LocalKeySigner, RegistryWriter, type Signer } from "@vcoa/chain";
import {
  type Chain,
  createPublicClient,
  createWalletClient,
  type Hex,
  http,
  numberToHex,
  type PublicClient,
  parseEther,
} from "viem";
import { ViemChainPort } from "../src/index.ts";

const contracts = fileURLToPath(new URL("../../../packages/contracts/", import.meta.url));
const hardhat = `${contracts}node_modules/hardhat/dist/src/cli.js`;
const artifactPath = `${contracts}artifacts/contracts/CoaRegistry.sol/CoaRegistry.json`;

/** The worker's view of the chain, with finality and broadcasts under the test's control. */
export class TestPort extends ViemChainPort {
  /** The finalized block; 0 keeps everything "confirmed" until a test moves it. */
  finalized: bigint | undefined = 0n;
  /** Make the next n broadcasts fail, as if the node were unreachable. */
  failSends = 0;

  override async finalizedBlock() {
    return this.finalized ?? super.finalizedBlock();
  }

  override async sendRaw(raw: Hex) {
    if (this.failSends > 0) {
      this.failSends--;
      throw new Error("injected: the node is unreachable");
    }
    return super.sendRaw(raw);
  }
}

export interface LocalChain {
  rpc: string;
  chainId: number;
  chain: Chain;
  pub: PublicClient;
  registry: Hex;
  port: TestPort;
  call(method: string, params?: unknown[]): Promise<unknown>;
  automine(on: boolean): Promise<void>;
  mine(blocks?: number): Promise<void>;
  snapshot(): Promise<string>;
  revert(id: string): Promise<void>;
  fund(address: Hex, eth?: string): Promise<void>;
  setBalance(address: Hex, wei: bigint): Promise<void>;
  /** A new issuer with its own admin; `authorize` also makes `signer` its signer. */
  issuer(
    signer: Signer,
    authorize?: boolean,
  ): Promise<{ issuerId: number; admin: RegistryWriter; adminSigner: LocalKeySigner }>;
  writer(signer: Signer): RegistryWriter;
  stop(): void;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

/** A local chain with the registry deployed; `chainId` for a second one, e.g. a seal chain. */
export async function startChain(opts: { chainId?: number } = {}): Promise<LocalChain> {
  if (!existsSync(artifactPath)) {
    const b = spawnSync(process.execPath, [hardhat, "build", "--quiet"], {
      cwd: contracts,
      encoding: "utf8",
    });
    if (b.status !== 0) throw new Error(`hardhat build failed: ${b.stdout}${b.stderr}`);
  }
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as { bytecode: Hex };
  const portNumber = await freePort();
  const rpc = `http://127.0.0.1:${portNumber}`;
  const node: ChildProcess = spawn(
    process.execPath,
    [
      hardhat,
      "node",
      "--port",
      String(portNumber),
      ...(opts.chainId === undefined ? [] : ["--chain-id", String(opts.chainId)]),
    ],
    {
      cwd: contracts,
      stdio: "ignore",
    },
  );
  const pub = createPublicClient({ transport: http(rpc) }) as PublicClient;
  for (let i = 0; ; i++) {
    try {
      await pub.getBlockNumber();
      break;
    } catch {
      if (i > 240) throw new Error("the local chain did not start");
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const chainId = await pub.getChainId();
  const chain: Chain = {
    id: chainId,
    name: "local",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  };
  const call = (method: string, params: unknown[] = []) =>
    pub.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const [funder] = (await call("eth_accounts")) as Hex[];
  if (funder === undefined) throw new Error("no unlocked account");
  const wallet = createWalletClient({ account: funder, chain, transport: http(rpc) });
  const deployTx = await wallet.deployContract({
    abi: coaRegistryAbi,
    bytecode: artifact.bytecode,
  });
  const deployed = await pub.waitForTransactionReceipt({ hash: deployTx });
  const registry = (deployed.contractAddress as Hex).toLowerCase() as Hex;

  const fund = async (address: Hex, eth = "10") => {
    await pub.waitForTransactionReceipt({
      hash: await wallet.sendTransaction({ to: address, value: parseEther(eth) }),
    });
  };
  const writer = (signer: Signer) =>
    new RegistryWriter({ publicClient: pub, transport: http(rpc), chain, registry, signer });

  return {
    rpc,
    chainId,
    chain,
    pub,
    registry,
    port: new TestPort(chainId, rpc),
    call,
    automine: async (on) => void (await call("evm_setAutomine", [on])),
    mine: async (blocks = 1) => {
      for (let i = 0; i < blocks; i++) await call("evm_mine");
    },
    snapshot: async () => (await call("evm_snapshot")) as string,
    revert: async (id) => void (await call("evm_revert", [id])),
    fund,
    setBalance: async (address, wei) =>
      void (await call("hardhat_setBalance", [address, numberToHex(wei)])),
    writer,
    issuer: async (signer, authorize = true) => {
      const admin = LocalKeySigner.random();
      await fund(admin.address);
      await fund(signer.address);
      const adminWriter = writer(admin);
      await adminWriter.registerIssuer("ab".repeat(32), "https://example.invalid/issuer.json");
      const issuerId = Number(
        await pub.readContract({
          address: registry,
          abi: coaRegistryAbi,
          functionName: "issuerCount",
        }),
      );
      if (authorize) await adminWriter.setSigner(issuerId, signer.address);
      return { issuerId, admin: adminWriter, adminSigner: admin };
    },
    stop: () => {
      node.kill();
    },
  };
}
