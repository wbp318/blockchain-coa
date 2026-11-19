// Operator actions on the outbox.
import {
  appendAudit,
  chainOps,
  chainTxs,
  type Database,
  enqueueChainOp,
  type RecordPayload,
  type RevokePayload,
} from "@vcoa/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Hex } from "viem";
import type { ChainPort } from "./chain.ts";

/**
 * After a signer is invalidated (spec 7.3, scenario S8), queue the genuine records again so the
 * current signer re-attests them; each keeps its original recordedAt. Which records are genuine
 * is decided from the service's own database and audit log, not from the chain (10.2). Returns
 * how many were queued; a hash the service never recorded is refused.
 */
export async function queueReattestation(
  db: Database,
  orgId: string,
  recordHashes: string[],
  actor: string,
  now: Date = new Date(),
): Promise<number> {
  return db.withOrg(orgId, async (tx) => {
    const done = await tx
      .select()
      .from(chainOps)
      .where(
        and(
          eq(chainOps.op, "record"),
          inArray(chainOps.recordHash, recordHashes),
          inArray(chainOps.state, ["confirmed", "finalized"]),
        ),
      )
      .orderBy(desc(chainOps.id));
    for (const h of recordHashes) {
      const original = done.find((o) => o.recordHash === h);
      if (original === undefined) throw new Error(`the service has no recorded operation for ${h}`);
      await enqueueChainOp(
        tx,
        orgId,
        { op: "record", recordHash: h, payload: original.payload as RecordPayload },
        now,
      );
    }
    await appendAudit(
      tx,
      orgId,
      {
        actor,
        action: "chain.reattest.queue",
        subject: `org:${orgId}`,
        data: { records: recordHashes },
      },
      now,
    );
    return recordHashes.length;
  });
}

/** One action a signer took on a registry: a record made, re-attested, or a status changed. */
export interface SignerAction {
  event: "Recorded" | "Reattested" | "Revoked";
  op: "record" | "revoke";
  recordHash: string;
  blockNumber: number;
  logIndex: number;
  /** The block's time, Unix seconds. */
  at: number;
  txHash: string;
  /**
   * The service's own: the transaction is one the worker signed and sent, and the operation is
   * confirmed in its outbox. Anything else the signer did is not the lab's.
   */
  genuine: boolean;
}

/**
 * After a signer is invalidated from `from` (spec 7.3, S8; runbook RB-04): every action it took on
 * this registry from then on, all void now, each marked genuine or not. Which are genuine is
 * decided from the service's own database, not from the chain (10.2): a transaction the worker
 * signed, carrying an operation its outbox has confirmed. The operator reviews the list against
 * the audit log before re-attesting.
 */
export async function voidReport(
  db: Database,
  org: { id: string; registry: Hex; issuerId: number },
  port: ChainPort,
  signer: Hex,
  from: number,
  fromBlock = 0n,
): Promise<SignerAction[]> {
  const who = signer.toLowerCase();
  const events = await port.events(org.registry, org.issuerId, fromBlock, await port.latestBlock());
  const times = new Map<bigint, number>();
  const at = async (n: bigint) => {
    if (!times.has(n)) times.set(n, (await port.block(n))?.timestamp ?? 0);
    return times.get(n) as number;
  };
  const mine: Omit<SignerAction, "genuine">[] = [];
  for (const e of events) {
    const by = String(e.name === "Revoked" ? e.args["by"] : e.args["signer"]).toLowerCase();
    if (!["Recorded", "Reattested", "Revoked"].includes(e.name) || by !== who) continue;
    const t = await at(e.blockNumber);
    if (t < from) continue;
    mine.push({
      event: e.name as SignerAction["event"],
      op: e.name === "Revoked" ? "revoke" : "record",
      recordHash: String(e.args["recordHash"]).replace(/^0x/, "").toLowerCase(),
      blockNumber: Number(e.blockNumber),
      logIndex: e.logIndex,
      at: t,
      txHash: e.txHash.toLowerCase(),
    });
  }
  if (mine.length === 0) return [];
  const { sent, confirmed } = await db.withOrg(org.id, async (tx) => ({
    sent: await tx
      .select({ txHash: chainTxs.txHash })
      .from(chainTxs)
      .where(
        and(
          eq(chainTxs.chainId, port.chainId),
          inArray(chainTxs.txHash, [...new Set(mine.map((m) => m.txHash))]),
        ),
      ),
    confirmed: await tx
      .select({ op: chainOps.op, recordHash: chainOps.recordHash })
      .from(chainOps)
      .where(
        and(
          eq(chainOps.chainId, port.chainId),
          inArray(chainOps.recordHash, [...new Set(mine.map((m) => m.recordHash))]),
          inArray(chainOps.state, ["confirmed", "finalized"]),
        ),
      ),
  }));
  const ours = new Set(sent.map((s) => s.txHash.toLowerCase()));
  return mine.map((m) => ({
    ...m,
    genuine:
      ours.has(m.txHash) && confirmed.some((c) => c.op === m.op && c.recordHash === m.recordHash),
  }));
}

/**
 * Queue the genuine actions of a void report again, in their original order, for the current
 * signer to send (7.3: a record is re-attested by recording it again with the identical input,
 * which keeps its original time; a status change is redone as it was first made). Returns how many
 * were queued. Nothing that is not genuine is ever queued.
 */
export async function queueRedo(
  db: Database,
  orgId: string,
  chainId: number,
  actions: SignerAction[],
  actor: string,
  now: Date = new Date(),
): Promise<number> {
  const redo = actions
    .filter((a) => a.genuine)
    .sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  if (redo.length === 0) return 0;
  return db.withOrg(orgId, async (tx) => {
    const done = await tx
      .select()
      .from(chainOps)
      .where(
        and(
          eq(chainOps.chainId, chainId),
          inArray(
            chainOps.recordHash,
            redo.map((a) => a.recordHash),
          ),
          inArray(chainOps.state, ["confirmed", "finalized"]),
        ),
      )
      .orderBy(desc(chainOps.id));
    for (const a of redo) {
      const original = done.find((o) => o.op === a.op && o.recordHash === a.recordHash);
      if (original === undefined)
        throw new Error(`the service has no confirmed ${a.op} for ${a.recordHash}`);
      await enqueueChainOp(
        tx,
        orgId,
        a.op === "record"
          ? { op: "record", recordHash: a.recordHash, payload: original.payload as RecordPayload }
          : { op: "revoke", recordHash: a.recordHash, payload: original.payload as RevokePayload },
        now,
        chainId,
      );
    }
    await appendAudit(
      tx,
      orgId,
      {
        actor,
        action: "chain.reattest.queue",
        subject: `org:${orgId}`,
        data: {
          chainId,
          actions: redo.map((a) => ({ op: a.op, recordHash: a.recordHash, txHash: a.txHash })),
        },
      },
      now,
    );
    return redo.length;
  });
}
