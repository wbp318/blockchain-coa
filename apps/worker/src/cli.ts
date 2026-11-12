#!/usr/bin/env node
// Operator commands for the worker.
//   signer:create --org <slug>
//     Development only: a new signing key in the secret store, registered as the organization's
//     active signer.
//   signer:register-kms --org <slug> --key-id <key>
//     Production (plans P8.1, P8.2): a key already made in the key service, registered as the
//     organization's active signer; its address comes from the key. Azure Key Vault: the key's
//     name (an EC-HSM key on P-256K); AWS KMS (KEY_SERVICE=aws): its id or ARN.
//   signer:add-chain --org <slug> --chain <id>
//     The organization's signer on another chain too, e.g. the seal chain (spec 10.2): the same key.
//   Each prints the address and the setSigner call the issuer admin sends to authorize it.
//   chain:reconcile --org <slug> [--fix] [--from-block <n>]
//     After a restore (spec 9.8; plan P8.8): compare the database with the registry, report each
//     difference, and with --fix rebuild what the chain shows. CHAINS gives the RPC endpoints, as
//     for the worker; --from-block defaults to EVENTS_FROM_BLOCK for the chain, else 0. Exits 1
//     while differences remain.
import { parseArgs } from "node:util";
import { prepareSetSigner } from "@vcoa/chain";
import { openDatabase, organizations, secretStoreFromEnv, storageFromEnv } from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Hex } from "viem";
import { ViemChainPort } from "./chain.ts";
import { keyServiceFromEnv } from "./kms-signer.ts";
import { reconcile } from "./reconcile.ts";
import { addSignerChain, createDevSigner, registerKmsSigner } from "./signers.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    org: { type: "string" },
    "key-id": { type: "string" },
    chain: { type: "string" },
    fix: { type: "boolean" },
    "from-block": { type: "string" },
  },
});
const known =
  (command === "signer:create" && values.org) ||
  (command === "signer:register-kms" && values.org && values["key-id"]) ||
  (command === "signer:add-chain" && values.org && values.chain) ||
  (command === "chain:reconcile" && values.org);
if (!known) {
  process.stderr.write(
    "usage:\n  signer:create --org <slug>\n  signer:register-kms --org <slug> --key-id <key>\n  signer:add-chain --org <slug> --chain <id>\n  chain:reconcile --org <slug> [--fix] [--from-block <n>]\n",
  );
  process.exit(2);
}
/** CHAINS as the worker reads it: chain id = primary|witness..., comma-separated. */
const rpcFor = (chainId: number): string | undefined =>
  (process.env["CHAINS"] ?? "")
    .split(",")
    .map((p) => p.trim().split("="))
    .find(([id]) => Number(id) === chainId)?.[1]
    ?.split("|")[0];
const env = process.env;
const db = await openDatabase({
  ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
  ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
});
try {
  const [org] = await db.asSystem((tx) =>
    tx
      .select()
      .from(organizations)
      .where(eq(organizations.slug, values.org as string)),
  );
  if (org === undefined) throw new Error(`no organization ${values.org}`);
  if (command === "chain:reconcile") {
    const rpc = rpcFor(org.chainId);
    if (rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${org.chainId}`);
    const sealRpc = org.sealChainId === null ? undefined : rpcFor(org.sealChainId);
    const fromEnv = (env["EVENTS_FROM_BLOCK"] ?? "")
      .split(",")
      .map((p) => p.trim().split("="))
      .find(([id]) => Number(id) === org.chainId)?.[1];
    const report = await reconcile(
      db,
      {
        id: org.id,
        slug: org.slug,
        chainId: org.chainId,
        registry: org.registry as Hex,
        issuerId: org.issuerId,
        settings: org.settings,
        ...(org.sealChainId === null
          ? {}
          : {
              seal: {
                chainId: org.sealChainId,
                registry: org.sealRegistry as Hex,
                issuerId: org.sealIssuerId as number,
                fromBlock: org.sealFromBlock as number,
              },
            }),
      },
      new ViemChainPort(org.chainId, rpc),
      {
        fromBlock: BigInt(values["from-block"] ?? fromEnv ?? 0),
        fix: values.fix === true,
        now: new Date(),
        ...(sealRpc && org.sealChainId !== null
          ? { sealPort: new ViemChainPort(org.sealChainId, sealRpc) }
          : {}),
      },
    );
    const lines = [
      `${org.slug}: ${report.onChain} records on the chain, ${report.inDatabase} in the database`,
      ...report.differences.map(
        (d) => `  ${d.fixed ? "fixed" : "found"} ${d.kind} ${d.recordHash}: ${d.detail}`,
      ),
      report.differences.length === 0
        ? "The database agrees with the chain."
        : `${report.differences.length} differences, ${report.differences.filter((d) => d.fixed).length} fixed${values.fix ? "" : " (run again with --fix to repair what the chain shows)"}`,
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
    process.exitCode = report.differences.some((d) => !d.fixed) ? 1 : 0;
  } else {
    // Where the admin authorizes it: the records chain, or for another chain the seal registry.
    let target = { chainId: org.chainId, registry: org.registry, issuerId: org.issuerId };
    let address: `0x${string}`;
    if (command === "signer:add-chain") {
      const chainId = Number(values.chain);
      if (org.sealChainId !== chainId || org.sealRegistry === null || org.sealIssuerId === null) {
        throw new Error(
          `chain ${chainId} is not ${org.slug}'s seal chain (set it with org:sealer)`,
        );
      }
      target = { chainId, registry: org.sealRegistry, issuerId: org.sealIssuerId };
      ({ address } = await addSignerChain(db, org.id, org.chainId, chainId));
    } else if (command === "signer:create") {
      ({ address } = await createDevSigner(
        db,
        secretStoreFromEnv(env, storageFromEnv(env)),
        org.id,
        org.chainId,
      ));
    } else {
      ({ address } = await registerKmsSigner(
        db,
        keyServiceFromEnv(env),
        org.id,
        org.chainId,
        values["key-id"] as string,
      ));
    }
    const call = prepareSetSigner({
      chainId: target.chainId,
      registry: target.registry as `0x${string}`,
      issuerId: target.issuerId,
      signer: address,
    });
    process.stdout.write(
      `${address}\nauthorize it from the issuer admin's wallet:\n${JSON.stringify(call, null, 2)}\n`,
    );
  }
} finally {
  await db.close();
}
