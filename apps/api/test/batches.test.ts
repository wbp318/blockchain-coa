// Batch references across VRF key rotation (spec 6.3): the on-chain reference is fixed at first use,
// and a bundle carries a proof under every key that is not lost, plus a lost key's stored proof.
import { generateVrfKey, type Tracking, verifyBatchProof } from "@vcoa/core";
import { batches, vrfKeys } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { batchProofs, resolveBatchRef } from "../src/index.ts";
import { type Env, makeEnv } from "./helpers.ts";

const T1: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-1" };
const T2: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-2" };
const T3: Tracking = { scheme: "metrc", jurisdiction: "US-CA", id: "1A4000000000000000000003" };

const resolve = (env: Env, t: Tracking) =>
  env.db.withOrg(env.orgId, (tx) =>
    resolveBatchRef(tx, env.secrets, env.orgId, t, env.clock.now()),
  );

const issuer = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };

async function proofsFor(env: Env, ref: string) {
  return env.db.withOrg(env.orgId, (tx) => batchProofs(tx, env.secrets, env.orgId, issuer, ref));
}

async function publicKeys(env: Env): Promise<Record<string, string>> {
  const keys = await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys));
  return Object.fromEntries(keys.map((k) => [k.keyId, k.publicKey]));
}

/** Retire the active key and make a new one active, as P7.1's rotation will. */
async function rotate(env: Env, newKeyId: string) {
  const { secretKey, publicKey } = generateVrfKey();
  const secretRef = await env.secrets.put(`vrf-${newKeyId}`, secretKey);
  await env.db.withOrg(env.orgId, async (tx) => {
    await tx.update(vrfKeys).set({ status: "retired" }).where(eq(vrfKeys.status, "active"));
    await tx.insert(vrfKeys).values({
      orgId: env.orgId,
      keyId: newKeyId,
      publicKey,
      secretRef,
      status: "active",
      validFrom: env.clock.now(),
    });
  });
}

describe("batch references across VRF key rotation", () => {
  test("first use fixes the reference; later keys add proofs, never a new reference", async () => {
    const env = await makeEnv();
    const ref1 = await resolve(env, T1);
    expect(await resolve(env, T1)).toBe(ref1);

    await rotate(env, "k2");
    // T1 keeps its k1 reference, and gains a k2 proof for bundles.
    expect(await resolve(env, T1)).toBe(ref1);
    // T2 is new: it uses k2, and is also signed under the retired k1.
    const ref2 = await resolve(env, T2);

    const keys = await publicKeys(env);
    for (const [t, ref] of [
      [T1, ref1],
      [T2, ref2],
    ] as const) {
      const proofs = await proofsFor(env, ref);
      expect(proofs.map((p) => p.keyId)).toEqual(["k1", "k2"]);
      const derived = proofs.map((p) => verifyBatchProof(keys[p.keyId] as string, t, p.sigma));
      expect(derived.every((d) => d.ok)).toBe(true);
      // Exactly one proof derives the on-chain reference: the key that was active at first use.
      const matching = proofs.filter(
        (_, i) => (derived[i] as { batchRef: string }).batchRef === ref,
      );
      expect(matching.map((p) => p.keyId)).toEqual([t === T1 ? "k1" : "k2"]);
      expect(proofs.every((p) => p.authority.issuerId === 1)).toBe(true);
    }
  });

  test("a lost key signs nothing new, but its stored proofs are still served", async () => {
    const env = await makeEnv();
    const ref1 = await resolve(env, T1);
    await rotate(env, "k2");
    await env.db.withOrg(env.orgId, (tx) =>
      tx
        .update(vrfKeys)
        .set({ status: "lost", lostAt: env.clock.now() })
        .where(eq(vrfKeys.keyId, "k1")),
    );
    const ref3 = await resolve(env, T3);
    expect((await proofsFor(env, ref3)).map((p) => p.keyId)).toEqual(["k2"]);
    expect((await proofsFor(env, ref1)).map((p) => p.keyId)).toEqual(["k1", "k2"]);
    expect(await resolve(env, T1)).toBe(ref1);
  });

  test("a secret that does not match its public key is an error, not a wrong reference", async () => {
    const env = await makeEnv();
    const { secretKey } = generateVrfKey();
    const wrong = await env.secrets.put("wrong", secretKey);
    await env.db.withOrg(env.orgId, (tx) => tx.update(vrfKeys).set({ secretRef: wrong }));
    await expect(resolve(env, T1)).rejects.toThrow(/does not match its public key/);
    const stored = await env.db.withOrg(env.orgId, (tx) => tx.select().from(batches));
    expect(stored).toEqual([]);
  });

  test("concurrent first uses of one tracking key agree", async () => {
    const env = await makeEnv();
    const refs = await Promise.all(Array.from({ length: 8 }, () => resolve(env, T1)));
    expect(new Set(refs).size).toBe(1);
    const stored = await env.db.withOrg(env.orgId, (tx) => tx.select().from(batches));
    expect(stored).toHaveLength(1);
  });

  test("reading proofs after a rotation signs the new key but stores nothing", async () => {
    const env = await makeEnv();
    const ref1 = await resolve(env, T1);
    await rotate(env, "k2");
    expect((await proofsFor(env, ref1)).map((p) => p.keyId)).toEqual(["k1", "k2"]);
    const stored = await env.db.withOrg(env.orgId, (tx) => tx.select().from(batches));
    expect(stored.map((b) => b.keyId)).toEqual(["k1"]);
  });

  test("an unknown reference has no proofs", async () => {
    const env = await makeEnv();
    expect(await proofsFor(env, "ab".repeat(32))).toEqual([]);
  });
});
