// A 10,000-leaf evidence batch (spec 6.4, 9.3, 11; plan P9.6): as many runs as a busy lab's
// instruments might leave waiting after a long outage, each a manifest of 20 files. The batcher
// closes them into one tree, stores every leaf's proof, and queues one root, within its budget;
// every stored proof verifies to that root, in the order the leaves were made, with a path no
// longer than the tree is deep. On PGlite, the slowest database the service runs on.
import {
  type EvidenceProof,
  generateNonce,
  recordHash,
  sha256Hex,
  timestampFromSeconds,
  utf8Encode,
  verifyEvidenceProof,
} from "@vcoa/core";
import { chainOps, evidenceBatches, evidenceLeaves } from "@vcoa/db";
import { asc } from "drizzle-orm";
import { expect, test } from "vitest";
import { makeEnv } from "../../api/test/helpers.ts";
import { closeEvidenceBatch } from "../src/evidence.ts";

const LEAVES = 10_000;
const FILES = 20;
/** Closing the batch: its tree, every proof stored, the root queued (spec 11: 30 s, measured 3 s). */
const CLOSE_BUDGET_MS = 30_000;
/** ceil(log2(10,000)): an audit path never has more hashes than the tree has levels. */
const MAX_PATH = Math.ceil(Math.log2(LEAVES));

test(`a batch of ${LEAVES.toLocaleString("en-US")} leaves closes within its budget, and every proof verifies`, async () => {
  const env = await makeEnv();
  const issuer = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };
  const createdAt = timestampFromSeconds(Math.floor(env.clock.t / 1000));
  const made: string[] = [];
  const rows = Array.from({ length: LEAVES }, (_, r) => {
    const leaf = {
      type: "evidence",
      v: 1,
      nonce: generateNonce(),
      issuer,
      kind: "raw-data",
      createdAt,
      source: { instrument: `LC-${r % 12}`, host: "INST-PC-07", software: "coa-agent/test" },
      manifest: Array.from({ length: FILES }, (_, f) => ({
        path: `run-${String(r).padStart(5, "0")}/file-${String(f).padStart(2, "0")}.raw`,
        size: 1_048_576 + f,
        sha256: sha256Hex(utf8Encode(`${r}:${f}`)),
      })),
    };
    const leafHash = recordHash(leaf);
    made.push(leafHash);
    return { orgId: env.orgId, leafHash, leaf, createdAt: env.clock.now() };
  });
  await env.db.withOrg(env.orgId, async (tx) => {
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(evidenceLeaves).values(rows.slice(i, i + 500));
    }
  });

  const started = performance.now();
  const closed = await closeEvidenceBatch(
    env.db,
    { id: env.orgId, chainId: 31337 },
    env.clock.now(),
    600,
  );
  const closeMs = performance.now() - started;
  expect(closed).toMatchObject({ size: LEAVES });
  expect(closeMs).toBeLessThan(CLOSE_BUDGET_MS);

  const stored = await env.db.withOrg(env.orgId, (tx) =>
    tx
      .select({
        leafHash: evidenceLeaves.leafHash,
        index: evidenceLeaves.leafIndex,
        proof: evidenceLeaves.proof,
      })
      .from(evidenceLeaves)
      .orderBy(asc(evidenceLeaves.seq)),
  );
  const checking = performance.now();
  for (const [i, row] of stored.entries()) {
    const proof = row.proof as EvidenceProof;
    // In the order the leaves were made (6.4), each to the batch's root.
    expect(row.leafHash).toBe(made[i]);
    expect(row.index).toBe(i);
    expect(proof.root).toBe(closed?.root);
    expect(proof.path.length).toBeLessThanOrEqual(MAX_PATH);
    if (!verifyEvidenceProof(proof).ok) throw new Error(`leaf ${i}'s proof does not verify`);
  }
  const verifyMs = performance.now() - checking;

  // One batch, one root queued for the chain.
  const [batches, ops] = await env.db.withOrg(env.orgId, async (tx) => [
    await tx.select().from(evidenceBatches),
    await tx.select().from(chainOps),
  ]);
  expect(batches).toHaveLength(1);
  expect(ops).toHaveLength(1);
  console.log(
    `10,000-leaf batch: closed in ${(closeMs / 1000).toFixed(1)} s (budget ${CLOSE_BUDGET_MS / 1000} s); ` +
      `${stored.length} proofs verified in ${(verifyMs / 1000).toFixed(1)} s`,
  );
}, 300_000);
