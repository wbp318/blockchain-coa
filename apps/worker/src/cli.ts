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
//     The organization's signer on another chain too, the same key (spec 10.2): on the seal chain,
//     the records chain's; after a move (8.7), on the new records chain, the one it left; and on a
//     chain it moved from, the records chain's, so that after a new key the changes to the records
//     there can still be made (runbooks RB-03, RB-04).
//   Each prints the address and the setSigner call the issuer admin sends to authorize it.
//   chain:reconcile --org <slug> [--fix] [--from-block <n>]
//     After a restore (spec 9.8; plan P8.8): compare the database with the registry, report each
//     difference, and with --fix rebuild what the chain shows. CHAINS gives the RPC endpoints, as
//     for the worker, for every chain the lab records on, has moved from, or seals into;
//     --from-block defaults to EVENTS_FROM_BLOCK for the records chain, else 0, and the other
//     chains start at their EVENTS_FROM_BLOCK. Seals on the seal chain the database does not know
//     are found, and with --fix rebuilt. Exits 1 while differences remain.
//   signer:void-report --org <slug> --chain <id> --signer <address> --from <time>
//     After the issuer admin invalidated a signer from <time> (spec 7.3, S8; runbook RB-04):
//     every action it took on that chain's registry since, each marked genuine (a transaction the
//     worker signed, confirmed in the outbox) or not. <time> is ISO 8601, e.g. 2026-11-19T14:00:00Z.
//   signer:reattest --org <slug> --chain <id> --signer <address> --from <time> [--yes]
//     The same list; with --yes, queue the genuine actions again, in their original order, for the
//     current signer to send. Run it once the new signer is authorized on that chain.
//   signer:retire --org <slug> --chain <id> --signer <address> [--from <time>] [--invalidated]
//     Record that the issuer admin has ended (or, with --invalidated, invalidated) a signer on
//     that chain, from <time> (default now), once the chain shows it: the worker stops using it,
//     and a new key can be registered (runbooks RB-03, RB-04). Audited.
//   signer:reactivate --org <slug> --chain <id> --signer <address>
//     Undo signer:retire for an ended key, as when a rotation is abandoned (RB-03, "Back out"):
//     only once that chain's registry authorizes the key with no end (the issuer admin's
//     setSigner(issuer, key, 0, 0)), never an invalidated key, and only while no other key is
//     active there. Audited.
//   issuer:register-call --chain <id> --registry <address> [--metadata-hash <hex>] [--metadata-uri <uri>]
//     Before the organization exists (runbook RB-02, steps 1 and 2), or for a move (RB-08): the
//     registerIssuer call the lab admin sends from the lab's multi-signature wallet, which becomes
//     the issuer's admin. It refuses an address that is not a registry on that chain, where a
//     transaction would succeed and register nothing. The metadata may stay empty; the lab sets
//     it later in the console.
//   issuer:registered --chain <id> --tx <hash> [--registry <address>]
//     After the admin sent it: the issuer id, its admin, and the block, for org:create, org:sealer,
//     and org:move-chain. Exits 1 until the block is final (spec 8.6), since a reorganization
//     could change the id; warns when the admin is a single key rather than a wallet contract.
//   chain:force --org <slug> --l1 <chain id> --portal <address> [--limit <n>] [--send]
//     When the records chain's sequencer will not take the service's transactions (spec 8.4, rule
//     R4; runbook RB-07): the deposit, on Ethereum, of the worker's oldest waiting operations,
//     through the records chain's portal contract. It prints the plan; with --send, and the worker
//     stopped (in staging, the operator job: runbook RB-07), it signs the deposit with the service's key and
//     sends it. CHAINS gives both chains.
import { parseArgs } from "node:util";
import { prepareSetSigner } from "@vcoa/chain";
import {
  openDatabase,
  organizations,
  pastRecordsOf,
  secretStoreFromEnv,
  storageFromEnv,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import type { Hex } from "viem";
import { ViemChainPort } from "./chain.ts";
import { planForcedInclusion, sendForcedInclusion } from "./force.ts";
import { registerCallReport, registeredReport } from "./issuers.ts";
import { keyServiceFromEnv } from "./kms-signer.ts";
import { queueRedo, voidReport } from "./operator.ts";
import { reconcile } from "./reconcile.ts";
import {
  addSignerChain,
  createDevSigner,
  orgSigners,
  planSignerChain,
  reactivateSigner,
  registerKmsSigner,
  retireSigner,
  signerOnChain,
} from "./signers.ts";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    org: { type: "string" },
    "key-id": { type: "string" },
    chain: { type: "string" },
    fix: { type: "boolean" },
    "from-block": { type: "string" },
    signer: { type: "string" },
    from: { type: "string" },
    yes: { type: "boolean" },
    l1: { type: "string" },
    portal: { type: "string" },
    limit: { type: "string" },
    send: { type: "boolean" },
    invalidated: { type: "boolean" },
    registry: { type: "string" },
    tx: { type: "string" },
    "metadata-hash": { type: "string" },
    "metadata-uri": { type: "string" },
  },
});
const known =
  (command === "issuer:register-call" && values.chain && values.registry) ||
  (command === "issuer:registered" && values.chain && values.tx) ||
  (command === "signer:create" && values.org) ||
  (command === "signer:register-kms" && values.org && values["key-id"]) ||
  (command === "signer:add-chain" && values.org && values.chain) ||
  (command === "chain:reconcile" && values.org) ||
  (command === "chain:force" && values.org && values.l1 && values.portal) ||
  ((command === "signer:retire" || command === "signer:reactivate") &&
    values.org &&
    values.chain &&
    values.signer) ||
  ((command === "signer:void-report" || command === "signer:reattest") &&
    values.org &&
    values.chain &&
    values.signer &&
    values.from);
if (!known) {
  process.stderr.write(
    "usage:\n  issuer:register-call --chain <id> --registry <address> [--metadata-hash <hex>] [--metadata-uri <uri>]\n  issuer:registered --chain <id> --tx <hash> [--registry <address>]\n  signer:create --org <slug>\n  signer:register-kms --org <slug> --key-id <key>\n  signer:add-chain --org <slug> --chain <id>\n  chain:reconcile --org <slug> [--fix] [--from-block <n>]\n  signer:void-report --org <slug> --chain <id> --signer <address> --from <time>\n  signer:reattest --org <slug> --chain <id> --signer <address> --from <time> [--yes]\n  chain:force --org <slug> --l1 <chain id> --portal <address> [--limit <n>] [--send]\n  signer:retire --org <slug> --chain <id> --signer <address> [--from <time>] [--invalidated]\n  signer:reactivate --org <slug> --chain <id> --signer <address>\n",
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
/** The issuer commands: before the organization exists, so only the chain, no database. */
async function issuerCommand(): Promise<number> {
  const chainId = Number(values.chain);
  const rpc = rpcFor(chainId);
  if (rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${chainId}`);
  const port = new ViemChainPort(chainId, rpc);
  const registry = values.registry?.toLowerCase() as Hex | undefined;
  if (registry !== undefined && !/^0x[0-9a-f]{40}$/.test(registry))
    throw new Error("--registry: the registry's address");
  const print = (lines: string[]) => process.stdout.write(lines.map((l) => `${l}\n`).join(""));
  if (command === "issuer:register-call") {
    const hash = values["metadata-hash"]?.replace(/^0x/, "").toLowerCase();
    print(
      await registerCallReport(port, {
        registry: registry as Hex,
        ...(hash === undefined ? {} : { metadataHash: hash }),
        ...(values["metadata-uri"] === undefined ? {} : { metadataURI: values["metadata-uri"] }),
      }),
    );
    return 0;
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(values.tx as string))
    throw new Error("--tx: a transaction hash, 0x and 64 hex digits");
  const { lines, final } = await registeredReport(port, values.tx as Hex, registry);
  print(lines);
  return final ? 0 : 1;
}
/** The organization's registry on a chain: its records, its seals, or one it moved from. */
function registryOn(
  org: typeof organizations.$inferSelect,
  chainId: number,
): { registry: string; issuerId: number } {
  const past = pastRecordsOf(org.settings).find((p) => p.chainId === chainId);
  const at =
    chainId === org.chainId
      ? { registry: org.registry, issuerId: org.issuerId }
      : chainId === org.sealChainId && org.sealRegistry !== null && org.sealIssuerId !== null
        ? { registry: org.sealRegistry, issuerId: org.sealIssuerId }
        : past
          ? { registry: past.registry, issuerId: past.issuerId }
          : undefined;
  if (at === undefined) throw new Error(`${org.slug} has no registry on chain ${chainId}`);
  return at;
}

/** The commands on an organization, with its database. */
async function orgCommand(): Promise<void> {
  const db = await openDatabase({
    ...(env["DATABASE_URL"] ? { url: env["DATABASE_URL"] } : {}),
    ...(env["PGLITE_DIR"] ? { dataDir: env["PGLITE_DIR"] } : {}),
    ...(env["DB_MIGRATE"] === "0" ? { migrate: false } : {}),
  });
  try {
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.slug, values.org as string)),
    );
    if (org === undefined) throw new Error(`no organization ${values.org}`);
    if (command === "chain:force") {
      const l1ChainId = Number(values.l1);
      const l2Rpc = rpcFor(org.chainId);
      const l1Rpc = rpcFor(l1ChainId);
      if (l2Rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${org.chainId}`);
      if (l1Rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${l1ChainId}`);
      if (!/^0x[0-9a-fA-F]{40}$/.test(values.portal as string))
        throw new Error("--portal: the portal contract's address on Ethereum");
      const signerFor = orgSigners(
        db,
        secretStoreFromEnv(env, storageFromEnv(env)),
        keyServiceFromEnv(env),
      );
      const workerOrg = {
        id: org.id,
        slug: org.slug,
        chainId: org.chainId,
        registry: org.registry as Hex,
        issuerId: org.issuerId,
        settings: org.settings,
      };
      const l2Signer = await signerFor(workerOrg);
      if (l2Signer === undefined)
        throw new Error(`${org.slug} has no signer on chain ${org.chainId}`);
      const plan = await planForcedInclusion(
        db,
        workerOrg,
        new ViemChainPort(org.chainId, l2Rpc),
        l2Signer.address as Hex,
        { chainId: l1ChainId, address: (values.portal as string).toLowerCase() as Hex },
        Number(values.limit ?? 50),
      );
      if (plan === undefined) {
        process.stdout.write(`${org.slug}: nothing waits to be recorded on chain ${org.chainId}\n`);
        return;
      }
      process.stdout.write(
        [
          `${plan.ops.length} operation(s): ${plan.ops.map((o) => `${o.id} ${o.op} ${o.recordHash}`).join(", ")}`,
          `on chain ${plan.l2.chainId}: to ${plan.l2.to}, gas limit ${plan.l2.gasLimit}`,
          `deposit on chain ${plan.l1.chainId}: from ${l2Signer.address}, to ${plan.l1.to}, value 0`,
          `data ${plan.l1.data}`,
          "",
        ].join("\n"),
      );
      if (values.send !== true) {
        process.stdout.write("Nothing sent: stop the worker, then run again with --send.\n");
        return;
      }
      const l1Signer = await signerFor({ ...workerOrg, chainId: l1ChainId });
      if (l1Signer === undefined || l1Signer.address !== l2Signer.address)
        throw new Error(
          `${org.slug}'s signer is not set up on chain ${l1ChainId}: signer:add-chain`,
        );
      const txHash = await sendForcedInclusion(
        db,
        org.id,
        plan,
        new ViemChainPort(l1ChainId, l1Rpc),
        l1Signer,
      );
      process.stdout.write(
        `Sent ${txHash} on chain ${l1ChainId}. The records chain must include the deposit within 12 hours; start the worker again, and it confirms each record when it sees it.\n`,
      );
      return;
    }
    if (command === "signer:retire") {
      const at = values.from === undefined ? new Date() : new Date(values.from);
      if (Number.isNaN(at.getTime())) throw new Error("--from: a time, e.g. 2026-11-19T14:00:00Z");
      const how = values.invalidated === true ? "invalidated" : "ended";
      await retireSigner(db, org.id, Number(values.chain), values.signer as string, how, at);
      process.stdout.write(
        `${values.signer} recorded as ${how} on chain ${values.chain} from ${at.toISOString()}; a new key can be registered there.\n`,
      );
      return;
    }
    if (command === "signer:reactivate") {
      const chainId = Number(values.chain);
      const rpc = rpcFor(chainId);
      if (rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${chainId}`);
      const at = registryOn(org, chainId);
      const onChain = await signerOnChain(
        new ViemChainPort(chainId, rpc),
        at.registry as Hex,
        at.issuerId,
        values.signer as string,
      );
      await reactivateSigner(db, org.id, chainId, values.signer as string, onChain);
      process.stdout.write(
        `${values.signer} is ${org.slug}'s active signer on chain ${chainId} again; the worker signs with it from its next tick.\n`,
      );
      return;
    }
    if (command === "signer:void-report" || command === "signer:reattest") {
      const chainId = Number(values.chain);
      const rpc = rpcFor(chainId);
      if (rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${chainId}`);
      const at = registryOn(org, chainId);
      const from = Date.parse(values.from as string);
      if (Number.isNaN(from)) throw new Error("--from: a time, e.g. 2026-11-19T14:00:00Z");
      const actions = await voidReport(
        db,
        { id: org.id, registry: at.registry as Hex, issuerId: at.issuerId },
        new ViemChainPort(chainId, rpc),
        values.signer as Hex,
        Math.floor(from / 1000),
        BigInt(values["from-block"] ?? 0),
      );
      for (const a of actions) {
        process.stdout.write(
          `${a.genuine ? "genuine " : "NOT OURS"}  ${new Date(a.at * 1000).toISOString()}  block ${a.blockNumber}  ${a.event.padEnd(10)}  ${a.recordHash}  tx ${a.txHash}\n`,
        );
      }
      const genuine = actions.filter((a) => a.genuine).length;
      process.stdout.write(
        `${actions.length} actions by ${values.signer} on chain ${chainId} since ${values.from}: ${genuine} genuine, ${actions.length - genuine} not the service's\n`,
      );
      if (command === "signer:reattest") {
        if (values.yes !== true) {
          process.stdout.write("Nothing queued: run again with --yes to queue the genuine ones.\n");
        } else {
          const n = await queueRedo(db, org.id, chainId, actions, "operator");
          process.stdout.write(`${n} queued for the current signer, in their original order.\n`);
        }
      }
      return;
    }
    if (command === "chain:reconcile") {
      const rpc = rpcFor(org.chainId);
      if (rpc === undefined) throw new Error(`CHAINS has no endpoint for chain ${org.chainId}`);
      const sealRpc = org.sealChainId === null ? undefined : rpcFor(org.sealChainId);
      // A lab that seals: its seals are checked too, including any the database does not know.
      if (org.sealChainId !== null && sealRpc === undefined)
        throw new Error(`CHAINS has no endpoint for chain ${org.sealChainId}, the seal chain`);
      const startOf = (chainId: number) =>
        (env["EVENTS_FROM_BLOCK"] ?? "")
          .split(",")
          .map((p) => p.trim().split("="))
          .find(([id]) => Number(id) === chainId)?.[1];
      const fromEnv = startOf(org.chainId);
      // Each chain the lab moved from: its records there are checked against that chain.
      const past = new Map(
        pastRecordsOf(org.settings).map((p) => {
          const pastRpc = rpcFor(p.chainId);
          if (pastRpc === undefined)
            throw new Error(
              `CHAINS has no endpoint for chain ${p.chainId}, where ${org.slug} has records from before it moved`,
            );
          return [
            p.chainId,
            {
              port: new ViemChainPort(p.chainId, pastRpc),
              fromBlock: BigInt(startOf(p.chainId) ?? 0),
            },
          ] as const;
        }),
      );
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
          past,
          ...(sealRpc && org.sealChainId !== null
            ? {
                sealPort: new ViemChainPort(org.sealChainId, sealRpc),
                sealFromBlock: BigInt(startOf(org.sealChainId) ?? 0),
              }
            : {}),
        },
      );
      const lines = [
        `${org.slug}: ${report.onChain} records on ${report.chains.length === 1 ? `chain ${report.chains[0]}` : `chains ${report.chains.join(", ")}`}, ${report.inDatabase} in the database`,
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
      // Where the admin authorizes it: the records chain, or for another chain its registry there.
      let target = { chainId: org.chainId, registry: org.registry, issuerId: org.issuerId };
      let address: `0x${string}`;
      if (command === "signer:add-chain") {
        const plan = planSignerChain(org, Number(values.chain));
        target = plan.target;
        ({ address } = await addSignerChain(db, org.id, plan.fromChainId, plan.target.chainId));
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
}

// Exit by setting the code, never process.exit: on Windows, exiting while an RPC connection is
// still closing aborts Node (libuv's UV_HANDLE_CLOSING assertion), and the database must close.
if (command === "issuer:register-call" || command === "issuer:registered") {
  process.exitCode = await issuerCommand();
} else {
  await orgCommand();
}
