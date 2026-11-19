// Forced inclusion through Ethereum (spec 8.4, threat T13, rule R4; runbook RB-07). Base, like any
// OP Stack chain, must include within 12 hours a transaction deposited through its portal contract
// on Ethereum, whatever its sequencer does. When the sequencer will not take the service's
// transactions, the operator sends the worker's waiting operations that way: the same registry
// call the worker would send, wrapped in the portal's depositTransaction, signed by the service's
// own key on Ethereum. A deposit from an ordinary address keeps that address on Base, so the
// registry sees its own signer. Once the deposit lands, the worker's pre-check finds the records
// on the chain and confirms them from the chain's own log.
import type { Signer } from "@vcoa/chain";
import { appendAudit, chainOps, type Database } from "@vcoa/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { encodeFunctionData, type Hex, keccak256, parseAbi } from "viem";
import type { ChainPort } from "./chain.ts";
import { callData, intakeCut } from "./worker.ts";

/** OptimismPortal's deposit entry point (OP Stack), on Ethereum. */
export const PORTAL_ABI = parseAbi([
  "function depositTransaction(address _to, uint256 _value, uint64 _gasLimit, bool _isCreation, bytes _data) payable",
]);

/** The portal's floor for a deposit's gas limit: 21,000 plus 40 per byte of call data. */
export const minimumGasLimit = (data: Hex) => 21_000n + 40n * BigInt((data.length - 2) / 2);

export interface ForcePlan {
  ops: { id: number; op: string; recordHash: string }[];
  /** The registry call on Base, as the worker would send it, and the gas it is given there. */
  l2: { chainId: number; to: Hex; data: Hex; gasLimit: bigint };
  /** The deposit on Ethereum: to the portal, value 0. */
  l1: { chainId: number; to: Hex; data: Hex };
}

/**
 * The deposit for an organization's oldest waiting operations on its records chain: a recordBatch
 * of up to `limit` record operations, or its oldest revocation alone, as the worker would batch
 * them, leaving out any already on the chain. The gas on Base is the estimate with half again,
 * and never under the portal's floor. Undefined when nothing waits.
 */
export async function planForcedInclusion(
  db: Database,
  org: { id: string; chainId: number; registry: Hex; issuerId: number },
  l2: ChainPort,
  from: Hex,
  portal: { chainId: number; address: Hex },
  limit = 50,
): Promise<ForcePlan | undefined> {
  const waiting = await db.withOrg(org.id, (tx) =>
    tx
      .select()
      .from(chainOps)
      .where(and(eq(chainOps.chainId, org.chainId), inArray(chainOps.state, ["queued", "sent"])))
      .orderBy(asc(chainOps.id)),
  );
  // Not what is on the chain already, from an earlier deposit or a late transaction: the worker
  // confirms those from the chain's log.
  const open: typeof waiting = [];
  for (const o of waiting) {
    const on = await l2.record(org.registry, org.issuerId, o.recordHash);
    const done =
      o.op === "record"
        ? on !== undefined && on.effective !== 4
        : on?.effective === 3 && on.reasonHash === (o.payload as { reasonHash: string }).reasonHash;
    if (!done) open.push(o);
    if (open.length > limit) break;
  }
  const first = open[0];
  if (first === undefined) return undefined;
  // Record operations up to the first revocation, as one recordBatch; or that revocation alone.
  const end = open.findIndex((o) => o.op !== "record");
  const run =
    first.op === "revoke" ? [first] : open.slice(0, end < 0 ? open.length : end).slice(0, limit);
  // As the worker would: a COA never goes in the same transaction as its own intake.
  const ops = run.slice(0, Math.max(1, await db.withOrg(org.id, (tx) => intakeCut(tx, run))));
  const data = callData(ops, org.issuerId);
  const estimate = await l2.estimate(from, org.registry, data);
  const floor = minimumGasLimit(data);
  const padded = (estimate * 3n) / 2n;
  const gasLimit = padded > floor ? padded : floor;
  return {
    ops: ops.map((o) => ({ id: o.id, op: o.op, recordHash: o.recordHash })),
    l2: { chainId: org.chainId, to: org.registry, data, gasLimit },
    l1: {
      chainId: portal.chainId,
      to: portal.address,
      data: encodeFunctionData({
        abi: PORTAL_ABI,
        functionName: "depositTransaction",
        args: [org.registry, 0n, gasLimit, false, data],
      }),
    },
  };
}

/**
 * Sign the deposit with the service's key and send it on Ethereum. The worker must be stopped
 * while this runs, so that it sends nothing from the same key on Ethereum at the same nonce.
 * Returns the Ethereum transaction's hash; the deposit is audited.
 */
export async function sendForcedInclusion(
  db: Database,
  orgId: string,
  plan: ForcePlan,
  l1: ChainPort,
  signer: Signer,
  maxFeePerGas?: bigint,
  now: Date = new Date(),
): Promise<Hex> {
  const from = signer.address as Hex;
  const [nonce, fees, estimate] = await Promise.all([
    l1.nonce(from, "pending"),
    l1.fees(),
    l1.estimate(from, plan.l1.to, plan.l1.data),
  ]);
  const cap = maxFeePerGas ?? fees.baseFee * 2n + fees.priorityFee;
  const raw = await signer.signTransaction({
    type: "eip1559",
    chainId: plan.l1.chainId,
    nonce,
    to: plan.l1.to,
    data: plan.l1.data,
    value: 0n,
    gas: (estimate * 6n) / 5n,
    maxFeePerGas: cap,
    maxPriorityFeePerGas: fees.priorityFee < cap ? fees.priorityFee : cap,
  });
  const txHash = keccak256(raw);
  await l1.sendRaw(raw);
  await db.withOrg(orgId, (tx) =>
    appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "chain.force",
        subject: `org:${orgId}`,
        data: {
          l1ChainId: plan.l1.chainId,
          l1TxHash: txHash,
          portal: plan.l1.to,
          l2ChainId: plan.l2.chainId,
          gasLimit: plan.l2.gasLimit.toString(),
          ops: plan.ops.map((o) => ({ id: o.id, op: o.op, recordHash: o.recordHash })),
        },
      },
      now,
    ),
  );
  return txHash;
}
