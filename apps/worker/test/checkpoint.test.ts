// The hourly audit-log checkpoint (spec 9.3, 6.4, 9.7; plan P9.2), against the database alone: what
// a checkpoint commits, once an hour from the hour after the first look, each starting where the
// last ended, none for the worker's
// own entries alone, and a rewritten log that no longer ends at the committed hash. On a chain, the
// checkpoint's leaf in a batch whose root is recorded: test/evidence.test.ts.
import { EvidenceLeafSchema, recordHash, validateDocument } from "@vcoa/core";
import {
  type AuditEntry,
  appendAudit,
  auditLog,
  entryHash,
  evidenceLeaves,
  GENESIS,
  verifyAuditChain,
} from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { type Env, makeEnv, signedIn } from "../../api/test/helpers.ts";
import { checkpointAuditLog } from "../src/checkpoint.ts";

const HOUR = 3600;

function orgOf(env: Env) {
  return { id: env.orgId, chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };
}

const checkpoint = (env: Env) => checkpointAuditLog(env.db, orgOf(env), env.clock.now(), HOUR);

/** The first look only starts the hourly clock; the first checkpoint comes an hour later. */
async function firstCheckpoint(env: Env) {
  expect(await checkpoint(env)).toBeUndefined();
  env.clock.advance(HOUR);
  const made = await checkpoint(env);
  expect(made).toBeDefined();
  return made;
}

async function entries(env: Env): Promise<AuditEntry[]> {
  const rows = await env.db.withOrg(env.orgId, (tx) =>
    tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
  );
  return rows.map(({ orgId: _, ...e }) => e as AuditEntry);
}

async function leafOf(env: Env, leafHash: string) {
  const [row] = await env.db.withOrg(env.orgId, (tx) =>
    tx.select().from(evidenceLeaves).where(eq(evidenceLeaves.leafHash, leafHash)),
  );
  return row;
}

test("a checkpoint commits the log from where the last ended to its head, once an hour", async () => {
  const env = await makeEnv();
  await signedIn(env, "admin@lab.example", ["admin"]);
  const before = await entries(env);
  expect(before.length).toBeGreaterThan(1);

  const first = await firstCheckpoint(env);
  const last = before.length;
  expect(first).toMatchObject({ first: 1, last, head: before[last - 1]?.hash });

  // The leaf: an evidence leaf of kind audit-log, one entry naming the range and the head's hash.
  const row = await leafOf(env, first?.leafHash as string);
  expect(row?.batchId).toBeNull();
  const leaf = validateDocument(EvidenceLeafSchema, row?.leaf);
  expect(leaf.ok).toBe(true);
  expect(recordHash(row?.leaf as never)).toBe(first?.leafHash);
  expect(row?.leaf).toMatchObject({
    type: "evidence",
    kind: "audit-log",
    createdAt: "2026-11-10T16:00:30Z",
    issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 },
    manifest: [{ path: `audit-log/1-${last}`, size: last, sha256: before[last - 1]?.hash }],
  });
  // The chain up to the head is whole, and the checkpoint is itself in the log, just after it.
  const after = await entries(env);
  expect(verifyAuditChain(after)).toEqual({ ok: true });
  expect(after[last]).toMatchObject({
    seq: last + 1,
    actor: "worker",
    action: "audit.checkpoint",
    subject: `evidence:${first?.leafHash}`,
    data: { first: 1, last },
  });

  // More happens within the hour: no second checkpoint until the next hour.
  await signedIn(env, "lab@lab.example", ["receiver"]);
  env.clock.advance(60);
  expect(await checkpoint(env)).toBeUndefined();

  env.clock.advance(HOUR);
  const head = (await entries(env)).at(-1) as AuditEntry;
  const second = await checkpoint(env);
  // It starts where the first ended, so the worker's own entry in between is covered too.
  expect(second).toMatchObject({ first: last + 1, last: head.seq, head: head.hash });
  expect((await leafOf(env, second?.leafHash as string))?.leaf).toMatchObject({
    manifest: [
      { path: `audit-log/${last + 1}-${head.seq}`, size: head.seq - last, sha256: head.hash },
    ],
  });
});

test("the worker's own entries alone call for no checkpoint; they wait for the next one", async () => {
  const env = await makeEnv();
  await signedIn(env, "admin@lab.example", ["admin"]);
  const first = await firstCheckpoint(env);

  // A batch closed, a transaction sent: what follows from a checkpoint, logged by the worker.
  const worker = async (action: string) =>
    env.db.withOrg(env.orgId, (tx) =>
      appendAudit(tx, env.orgId, { actor: "worker", action, subject: "x" }, env.clock.now()),
    );
  await worker("evidence.batch");
  await worker("chain.send");
  for (let h = 0; h < 3; h++) {
    env.clock.advance(HOUR);
    expect(await checkpoint(env)).toBeUndefined();
  }

  // Someone acts: the next hour's checkpoint covers everything since the first, worker's included.
  await signedIn(env, "qa@lab.example", ["approver"]);
  env.clock.advance(HOUR);
  const log = await entries(env);
  const next = await checkpoint(env);
  expect(next).toMatchObject({
    first: (first?.last as number) + 1,
    last: log.length,
    head: log.at(-1)?.hash,
  });
});

test("a rewritten entry breaks the chain, and a rebuilt chain no longer ends at the checkpoint", async () => {
  const env = await makeEnv();
  await signedIn(env, "admin@lab.example", ["admin"]);
  const made = await firstCheckpoint(env);
  const log = (await entries(env)).slice(0, made?.last);

  // Change what entry 2 says: its hash no longer matches.
  const forged = log.map((e) => ({ ...e }));
  (forged[1] as AuditEntry).actor = "someone-else";
  expect(verifyAuditChain(forged)).toMatchObject({ ok: false, seq: 2 });

  // Recompute every hash from there on: the chain is whole again, but its head is not the one
  // committed on-chain.
  let prev = GENESIS;
  for (const e of forged) {
    e.prevHash = prev;
    e.hash = entryHash(e);
    prev = e.hash;
  }
  expect(verifyAuditChain(forged)).toEqual({ ok: true });
  expect(forged.at(-1)?.hash).not.toBe(made?.head);
  expect(log.at(-1)?.hash).toBe(made?.head);
});
