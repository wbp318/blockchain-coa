// The service's signer through a rotation (spec 7.3, 10.2; runbook RB-03): a new key can be
// registered on a chain only once the old one is recorded as ended or invalidated there, which the
// operator records after the issuer admin has done it on the chain. The worker then signs with the
// new key alone.
import { auditLog, signers } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { makeEnv } from "../../api/test/helpers.ts";
import { createDevSigner, orgSigners, retireSigner } from "../src/signers.ts";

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
});
