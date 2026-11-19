// The issuer admin's calls the console prepares (spec 9.1, 10.2; plan P10.7): ending the service's
// signer, invalidating it from a time, and handing over the admin role, on every registry each
// applies to. The service never holds the admin key: it prepares the call, audited, and the
// admin sends it from the lab's own wallet.
import { coaRegistryAbi } from "@vcoa/chain";
import { timestampFromSeconds } from "@vcoa/core";
import { auditLog, setSealer, signerBalances } from "@vcoa/db";
import { desc } from "drizzle-orm";
import { decodeFunctionData, getAddress } from "viem";
import { describe, expect, test } from "vitest";
import { makeEnv, signedIn } from "./helpers.ts";

const SIGNER = `0x${"aa".repeat(20)}`;
const decode = (data: `0x${string}`) => decodeFunctionData({ abi: coaRegistryAbi, data });

async function lab() {
  const env = await makeEnv();
  await setSealer(env.db, env.orgId, {
    chainId: 1,
    registry: `0x${"55".repeat(20)}`,
    issuerId: 9,
    fromBlock: 0,
  });
  const admin = await signedIn(env, "admin@lab.example", ["admin"]);
  const seen = () =>
    env.db.withOrg(env.orgId, (tx) =>
      tx.insert(signerBalances).values({
        orgId: env.orgId,
        chainId: 31337,
        address: SIGNER,
        balanceWei: "1",
        weekSpendWei: "0",
        checkedAt: env.clock.now(),
      }),
    );
  const nowSeconds = () => Math.floor(env.clock.now().getTime() / 1000);
  return { env, admin, seen, nowSeconds };
}

describe("the issuer admin's calls, prepared", () => {
  test("invalidating the signer from a time: one call on the records chain and one on the seal chain", async () => {
    const { env, admin, seen, nowSeconds } = await lab();
    const from = timestampFromSeconds(nowSeconds() - 3600);
    const body = { action: "invalidate-signer", from };
    // Before the worker has reported the signer there is nothing to invalidate.
    expect((await admin.post("/api/v1/settings/admin-calls", body)).status).toBe(409);
    await seen();
    const r = await admin.post("/api/v1/settings/admin-calls", body);
    expect(r.status).toBe(200);
    expect(r.json.calls.map((c: { role: string; chainId: number }) => [c.role, c.chainId])).toEqual(
      [
        ["records", 31337],
        ["seal", 1],
      ],
    );
    for (const c of r.json.calls) {
      expect(decode(c.data)).toEqual({
        functionName: "invalidateSigner",
        args: [BigInt(c.role === "seal" ? 9 : 1), getAddress(SIGNER), nowSeconds() - 3600],
      });
    }
    const [entry] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1),
    );
    expect(entry?.action).toBe("settings.admin-call.prepare");
    expect(entry?.data).toMatchObject({ call: "invalidate-signer", from, signer: SIGNER });
  });

  test("ending the signer normally, and handing over the admin role", async () => {
    const { admin, seen, nowSeconds } = await lab();
    await seen();
    const at = timestampFromSeconds(nowSeconds() + 86_400);
    const end = await admin.post("/api/v1/settings/admin-calls", { action: "end-signer", at });
    expect(decode(end.json.calls[0].data)).toEqual({
      functionName: "setSigner",
      args: [1n, getAddress(SIGNER), 0, nowSeconds() + 86_400],
    });
    const to = `0x${"0b".repeat(20)}`;
    const t = await admin.post("/api/v1/settings/admin-calls", { action: "transfer-admin", to });
    expect(t.json.calls).toHaveLength(2);
    expect(decode(t.json.calls[0].data)).toEqual({
      functionName: "transferIssuerAdmin",
      args: [1n, getAddress(to)],
    });
  });

  test("refused: an invalidation from the future, an end in the past, a non-admin, a stale second factor", async () => {
    const { env, admin, seen, nowSeconds } = await lab();
    await seen();
    const post = (body: unknown) => admin.post("/api/v1/settings/admin-calls", body);
    expect(
      (await post({ action: "invalidate-signer", from: timestampFromSeconds(nowSeconds() + 600) }))
        .status,
    ).toBe(400);
    expect(
      (await post({ action: "end-signer", at: timestampFromSeconds(nowSeconds() - 600) })).status,
    ).toBe(400);
    expect((await post({ action: "transfer-admin", to: "not an address" })).status).toBe(400);
    const approver = await signedIn(env, "approver@lab.example", ["approver"]);
    expect(
      (
        await approver.post("/api/v1/settings/admin-calls", {
          action: "transfer-admin",
          to: `0x${"0b".repeat(20)}`,
        })
      ).status,
    ).toBe(403);
    env.clock.advance(600);
    const stale = await post({ action: "transfer-admin", to: `0x${"0b".repeat(20)}` });
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
  });
});

test("after a rotation, the old key named: the call is for it, not the one the worker reports", async () => {
  const env = await makeEnv();
  const admin = await signedIn(env, "admin@lab.example", ["admin"]);
  const old = `0x${"0d".repeat(20)}`;
  const from = timestampFromSeconds(Math.floor(env.clock.now().getTime() / 1000) - 60);
  const r = await admin.post("/api/v1/settings/admin-calls", {
    action: "invalidate-signer",
    from,
    signer: old,
  });
  expect(r.status).toBe(200);
  expect(decodeFunctionData({ abi: coaRegistryAbi, data: r.json.calls[0].data }).args?.[1]).toBe(
    getAddress(old),
  );
});
