// The service's signer through a rotation (spec 7.3, 10.2; runbook RB-03): a new key can be
// registered on a chain only once the old one is recorded as ended or invalidated there, which the
// operator records after the issuer admin has done it on the chain. The worker then signs with the
// new key alone.
import { auditLog, signers } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { makeEnv } from "../../api/test/helpers.ts";
import {
  addSignerChain,
  createDevSigner,
  orgSigners,
  planSignerChain,
  reactivateSigner,
  retireSigner,
} from "../src/signers.ts";

describe("rotating the service's signer", () => {
  test("ended, then a new key registered; the worker signs with the new one", async () => {
    const env = await makeEnv();
    const chainId = 31337;
    const first = await createDevSigner(env.db, env.secrets, env.orgId, chainId);
    // One active signer per chain: a second waits until the first is ended.
    await expect(createDevSigner(env.db, env.secrets, env.orgId, chainId)).rejects.toThrow(
      /already active/,
    );
    const at = new Date("2026-11-20T12:00:00Z");
    await retireSigner(env.db, env.orgId, chainId, first.address, "ended", at);
    const second = await createDevSigner(env.db, env.secrets, env.orgId, chainId);
    const rows = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(signers).where(eq(signers.chainId, chainId)),
    );
    expect(
      rows.map((r) => [r.address, r.status, r.validUntil?.toISOString() ?? null]).sort(),
    ).toEqual(
      [
        [first.address, "ended", at.toISOString()],
        [second.address, "active", null],
      ].sort(),
    );
    const signer = await orgSigners(
      env.db,
      env.secrets,
    )({
      id: env.orgId,
      slug: "lab",
      chainId,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      settings: {},
    });
    expect(signer?.address).toBe(second.address);
    const entries = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "signer.retire")),
    );
    expect(entries.map((e) => e.data)).toEqual([{ chainId, as: "ended", at: at.toISOString() }]);
  });

  test("invalidated: recorded with its time, and never again", async () => {
    const env = await makeEnv();
    const s = await createDevSigner(env.db, env.secrets, env.orgId, 31337);
    const from = new Date("2026-11-19T08:00:00Z");
    await retireSigner(env.db, env.orgId, 31337, s.address, "invalidated", from);
    const [row] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(signers));
    expect([row?.status, row?.invalidFrom?.toISOString()]).toEqual([
      "invalidated",
      from.toISOString(),
    ]);
    await expect(
      retireSigner(env.db, env.orgId, 31337, s.address, "ended", new Date()),
    ).rejects.toThrow(/already invalidated/);
    await expect(
      retireSigner(env.db, env.orgId, 31337, `0x${"0c".repeat(20)}`, "ended", new Date()),
    ).rejects.toThrow(/no signer/);
  });

  test("an abandoned rotation: the ended key made active again, once the chain authorizes it with no end", async () => {
    const env = await makeEnv();
    const chainId = 31337;
    const old = await createDevSigner(env.db, env.secrets, env.orgId, chainId);
    const now = new Date("2026-11-20T12:00:00Z");
    const sec = (d: Date) => Math.floor(d.getTime() / 1000);
    await retireSigner(env.db, env.orgId, chainId, old.address, "ended", now);
    const authorized = { validFrom: sec(now) - 86_400, validUntil: 0, invalidFrom: 0 };

    // The chain must show the key authorized now, with no end and never invalidated.
    const refused = async (onChain: typeof authorized, message: RegExp) =>
      expect(
        reactivateSigner(env.db, env.orgId, chainId, old.address, onChain, now),
      ).rejects.toThrow(message);
    await refused({ ...authorized, validUntil: sec(now) }, /first clears it with setSigner/);
    await refused({ ...authorized, invalidFrom: sec(now) - 60 }, /can never sign again/);
    await refused({ ...authorized, validFrom: 0 }, /does not authorize/);

    await reactivateSigner(
      env.db,
      env.orgId,
      chainId,
      old.address.toUpperCase().replace("0X", "0x"),
      authorized,
      now,
    );
    const [row] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(signers));
    expect([row?.status, row?.validUntil]).toEqual(["active", null]);
    const signer = await orgSigners(
      env.db,
      env.secrets,
    )({
      id: env.orgId,
      slug: "lab",
      chainId,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 1,
      settings: {},
    });
    expect(signer?.address).toBe(old.address);
    await refused(authorized, /already active/);
    const entries = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "signer.reactivate")),
    );
    expect(entries.map((e) => [e.subject, e.data])).toEqual([
      [`signer:${old.address}`, { chainId, endedAt: now.toISOString() }],
    ]);
  });

  test("never while another key is active, never an invalidated key, and a used key is never registered as new", async () => {
    const env = await makeEnv();
    const chainId = 31337;
    const now = new Date("2026-11-20T12:00:00Z");
    const authorized = { validFrom: 1, validUntil: 0, invalidFrom: 0 };
    const first = await createDevSigner(env.db, env.secrets, env.orgId, chainId);
    await retireSigner(env.db, env.orgId, chainId, first.address, "ended", now);
    const second = await createDevSigner(env.db, env.secrets, env.orgId, chainId);
    await expect(
      reactivateSigner(env.db, env.orgId, chainId, first.address, authorized, now),
    ).rejects.toThrow(`signer ${second.address} is active on chain ${chainId}`);

    await retireSigner(env.db, env.orgId, chainId, second.address, "invalidated", now);
    await expect(
      reactivateSigner(env.db, env.orgId, chainId, second.address, authorized, now),
    ).rejects.toThrow(/invalidated on chain 31337 and can never sign again/);
    await expect(
      reactivateSigner(env.db, env.orgId, chainId, `0x${"0c".repeat(20)}`, authorized, now),
    ).rejects.toThrow(/no signer/);

    // The ended key, or the invalidated one, registered again as if new (the same key-service key):
    // refused, so one key has one history on a chain.
    await expect(addSignerChain(env.db, env.orgId, 1, chainId)).rejects.toThrow(/no active signer/);
    const other = 84532;
    await reactivateSigner(env.db, env.orgId, chainId, first.address, authorized, now);
    await addSignerChain(env.db, env.orgId, chainId, other);
    await retireSigner(env.db, env.orgId, other, first.address, "ended", now);
    await expect(addSignerChain(env.db, env.orgId, chainId, other)).rejects.toThrow(
      `signer ${first.address} was ended on chain ${other}: signer:reactivate brings it back`,
    );
    await retireSigner(env.db, env.orgId, other, first.address, "invalidated", now);
    await expect(addSignerChain(env.db, env.orgId, chainId, other)).rejects.toThrow(
      /was invalidated on chain 84532 and can never sign again/,
    );
  });

  test("signer:add-chain: the seal chain, a records chain moved to, and one moved from, each with its registry", () => {
    const org = {
      slug: "lab",
      chainId: 8453,
      registry: `0x${"11".repeat(20)}`,
      issuerId: 4,
      sealChainId: 1,
      sealRegistry: `0x${"22".repeat(20)}`,
      sealIssuerId: 9,
      settings: {},
    };
    expect(planSignerChain(org, 1)).toEqual({
      fromChainId: 8453,
      target: { chainId: 1, registry: org.sealRegistry, issuerId: 9 },
    });
    expect(() => planSignerChain(org, 8453)).toThrow(/signer:register-kms/);
    expect(() => planSignerChain(org, 10)).toThrow(/is not one of lab's/);

    // After a move from chain 10 to 8453: the new records chain takes the old chain's key, and
    // after a new key on 8453 the old chain takes it, under its own registry and issuer there.
    const moved = {
      ...org,
      settings: {
        pastRecords: [{ chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 2, toBlock: 500 }],
      },
    };
    expect(planSignerChain(moved, 8453)).toEqual({
      fromChainId: 10,
      target: { chainId: 8453, registry: org.registry, issuerId: 4 },
    });
    expect(planSignerChain(moved, 10)).toEqual({
      fromChainId: 8453,
      target: { chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 2 },
    });
    // The seal chain is still the seal chain.
    expect(planSignerChain(moved, 1).target.issuerId).toBe(9);
  });

  test("after a move and a new key, the new key goes onto the chain moved from once the old one is retired there", async () => {
    const env = await makeEnv();
    const [oldChain, newChain] = [10, 8453];
    const first = await createDevSigner(env.db, env.secrets, env.orgId, oldChain);
    await addSignerChain(env.db, env.orgId, oldChain, newChain);
    const now = new Date("2026-11-20T12:00:00Z");
    // A rotation on the new records chain.
    await retireSigner(env.db, env.orgId, newChain, first.address, "ended", now);
    const second = await createDevSigner(env.db, env.secrets, env.orgId, newChain);
    // The old key still holds the chain moved from until it is retired there too.
    await expect(addSignerChain(env.db, env.orgId, newChain, oldChain)).rejects.toThrow(
      `signer ${first.address} is already active on chain ${oldChain}`,
    );
    await retireSigner(env.db, env.orgId, oldChain, first.address, "ended", now);
    expect(await addSignerChain(env.db, env.orgId, newChain, oldChain)).toEqual({
      address: second.address,
    });
    const signer = await orgSigners(
      env.db,
      env.secrets,
    )({
      id: env.orgId,
      slug: "lab",
      chainId: oldChain,
      registry: `0x${"33".repeat(20)}`,
      issuerId: 2,
      settings: {},
      role: "past",
    });
    expect(signer?.address).toBe(second.address);
  });
});
