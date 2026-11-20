// A lab admin registers its issuer (spec 7.4; runbook RB-02 steps 1 and 2): the operator prints the
// call after checking the registry is there, the admin sends it from their own wallet, and the
// operator reads the issuer id and block back from the transaction. And the registry's view of a
// signer, which signer:reactivate checks before bringing an ended key back (runbook RB-03).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { coaRegistryAbi, prepareEndSigner, prepareSetSigner } from "@vcoa/chain";
import { decodeFunctionData, type Hex } from "viem";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findRegistration, registeredReport, registrationCall } from "../src/issuers.ts";
import { signerOnChain } from "../src/signers.ts";
import { type LocalChain, startChain } from "./chain.ts";

let chain: LocalChain;
let admin: Hex;
beforeAll(async () => {
  chain = await startChain();
  // An unlocked account of the local node stands in for the lab's multi-signature wallet.
  [admin] = (await chain.call("eth_accounts")) as [Hex];
});
afterAll(() => chain.stop());

const send = async (to: Hex, data: Hex) => {
  const hash = (await chain.call("eth_sendTransaction", [{ from: admin, to, data }])) as Hex;
  await chain.pub.waitForTransactionReceipt({ hash });
  return hash;
};

describe("registering a lab's issuer", () => {
  test("the call is printed for the registry; the issuer id, admin, and block are read back", async () => {
    const { call, version } = await registrationCall(chain.port, { registry: chain.registry });
    expect(version).toBe(1);
    expect(call).toMatchObject({ chainId: chain.chainId, to: chain.registry });
    expect(decodeFunctionData({ abi: coaRegistryAbi, data: call.data })).toEqual({
      functionName: "registerIssuer",
      args: [`0x${"0".repeat(64)}`, ""],
    });
    const tx = await send(call.to as Hex, call.data);
    const before = Number(
      await chain.pub.readContract({
        address: chain.registry,
        abi: coaRegistryAbi,
        functionName: "issuerCount",
      }),
    );

    chain.port.finalized = 0n;
    const pending = await findRegistration(chain.port, tx, chain.registry);
    expect(pending.final).toBe(false);
    const receipt = await chain.pub.getTransactionReceipt({ hash: tx });
    expect(pending).toMatchObject({
      blockNumber: receipt.blockNumber,
      issuers: [
        {
          registry: chain.registry,
          issuerId: before,
          admin: admin.toLowerCase(),
          // The local node's account is a single key, not a multi-signature wallet.
          adminIsContract: false,
        },
      ],
    });

    chain.port.finalized = receipt.blockNumber;
    expect((await findRegistration(chain.port, tx)).final).toBe(true);
  });

  test("refused: an address with no registry, the wrong chain's endpoint, a transaction that registered nothing", async () => {
    // A transaction to an address with no contract would succeed and register nothing.
    await expect(registrationCall(chain.port, { registry: admin })).rejects.toThrow(
      /is not a registry on chain/,
    );
    const elsewhere = Object.assign(Object.create(Object.getPrototypeOf(chain.port)), chain.port, {
      chainId: 84532,
    });
    await expect(registrationCall(elsewhere, { registry: chain.registry })).rejects.toThrow(
      `the endpoint given for chain 84532 is chain ${chain.chainId}`,
    );
    const nothing = await send(admin, "0x");
    await expect(findRegistration(chain.port, nothing)).rejects.toThrow(/registered no issuer/);
    await expect(findRegistration(chain.port, `0x${"ab".repeat(32)}`)).rejects.toThrow(
      /not yet in a block, or sent on another chain/,
    );
    // Another registry's event is not this one's.
    const { call } = await registrationCall(chain.port, { registry: chain.registry });
    const tx = await send(call.to as Hex, call.data);
    await expect(findRegistration(chain.port, tx, `0x${"11".repeat(20)}`)).rejects.toThrow(
      /registered no issuer on 0x1111/,
    );
  });

  test("the operator's commands: the call to send, then the issuer id once its block is final", async () => {
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["--conditions=source", cli, ...args], {
        encoding: "utf8",
        env: { ...process.env, CHAINS: `${chain.chainId}=${chain.rpc}`, DATABASE_URL: "" },
      });
    const printed = run(
      "issuer:register-call",
      "--chain",
      String(chain.chainId),
      "--registry",
      chain.registry,
    );
    expect(printed.stderr).toBe("");
    expect(printed.status).toBe(0);
    const call = JSON.parse(/\{[\s\S]*\}/.exec(printed.stdout)?.[0] ?? "") as {
      chainId: number;
      to: Hex;
      data: Hex;
    };
    expect(call).toMatchObject({ chainId: chain.chainId, to: chain.registry });
    expect(printed.stdout).toContain("never send it from one key holder's own address");
    const refused = run(
      "issuer:register-call",
      "--chain",
      String(chain.chainId),
      "--registry",
      admin,
    );
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("is not a registry on chain");

    const tx = await send(call.to, call.data);
    chain.port.finalized = 0n;
    const waiting = await registeredReport(chain.port, tx, chain.registry);
    expect(waiting.final).toBe(false);
    expect(waiting.lines.at(-1)).toMatch(/is not yet final .* Run this again before org:create/);
    expect(waiting.lines[1]).toMatch(/Warning: the admin 0x[0-9a-f]{40} is a single key/);

    chain.port.finalized = await chain.port.latestBlock();
    const { lines, final } = await registeredReport(chain.port, tx);
    const id = Number(/^issuer (\d+) on the registry/.exec(lines[0] ?? "")?.[1]);
    expect(final).toBe(true);
    expect(id).toBeGreaterThan(0);
    expect(lines.at(-1)).toMatch(new RegExp(`^Final\\. Use --issuer ${id} with org:create`));
  });

  test("a signer as the registry holds it: authorized with no end, then ended", async () => {
    const { call } = await registrationCall(chain.port, { registry: chain.registry });
    const tx = await send(call.to as Hex, call.data);
    const [{ issuerId } = { issuerId: 0 }] = (await findRegistration(chain.port, tx)).issuers;
    const key = `0x${"5e".repeat(20)}` as const;
    const at = { chainId: chain.chainId, registry: chain.registry, issuerId, signer: key };
    expect(await signerOnChain(chain.port, chain.registry, issuerId, key)).toEqual({
      validFrom: 0,
      validUntil: 0,
      invalidFrom: 0,
    });
    await send(chain.registry, prepareSetSigner(at).data);
    const authorized = await signerOnChain(chain.port, chain.registry, issuerId, key);
    expect(authorized.validFrom).toBeGreaterThan(0);
    expect([authorized.validUntil, authorized.invalidFrom]).toEqual([0, 0]);
    const end = authorized.validFrom + 3600;
    await send(chain.registry, prepareEndSigner({ ...at, validUntil: end }).data);
    expect(await signerOnChain(chain.port, chain.registry, issuerId, key)).toMatchObject({
      validUntil: end,
    });
    // The admin takes the end back (RB-03, "Back out"), as signer:reactivate requires.
    await send(chain.registry, prepareSetSigner(at).data);
    expect((await signerOnChain(chain.port, chain.registry, issuerId, key)).validUntil).toBe(0);
  });
});
