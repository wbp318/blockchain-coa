// Replacing the secret store's master key (spec 10.2; runbook RB-09): every sealed secret the
// database refers to is written again under the new key, and then the old key can go.
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditLog, FileStorage, SealedSecretStore, users, vrfKeys } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { storeTotpSecret } from "../src/auth/totp-secret.ts";
import { resealSecrets } from "../src/secrets-reseal.ts";
import { createUser } from "../src/users.ts";
import { createVrfKey, vrfSecret } from "../src/vrf-keys.ts";
import { makeEnv } from "./helpers.ts";

describe("a new master key", () => {
  test("every sealed secret is resealed under it, audited, and the old key can then go", async () => {
    const env = await makeEnv({ vrfKey: false });
    const storage = new FileStorage(mkdtempSync(join(tmpdir(), "vcoa-reseal-")));
    const [oldKey, newKey] = [randomBytes(32), randomBytes(32)];
    const before = new SealedSecretStore(storage, oldKey);
    // A VRF key and a user's second factor, sealed under the old key.
    await createVrfKey(env.db, before, env.orgId, "k1", env.clock.now());
    const userId = await createUser(
      env.db,
      env.orgId,
      { email: "sam@lab.example", name: "Sam", password: "a long password 1", roles: ["admin"] },
      "operator",
    );
    const totp = randomBytes(20);
    const totpRef = await storeTotpSecret(before, userId, totp);
    await env.db.withOrg(env.orgId, (tx) =>
      tx.update(users).set({ totpSecret: totpRef }).where(eq(users.id, userId)),
    );

    const changing = new SealedSecretStore(storage, newKey, [oldKey]);
    const check = await resealSecrets(env.db, changing, { check: true, now: env.clock.now() });
    expect(check.orgs.get(env.orgId)).toEqual({ resealed: 0, current: 0, previous: 2 });
    expect(check.failed).toEqual([]);

    const fixed = await resealSecrets(env.db, changing, { check: false, now: env.clock.now() });
    expect(fixed.orgs.get(env.orgId)).toEqual({ resealed: 2, current: 0, previous: 0 });
    const again = await resealSecrets(env.db, changing, { check: true, now: env.clock.now() });
    expect(again.orgs.get(env.orgId)).toEqual({ resealed: 0, current: 2, previous: 0 });
    const entries = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "secrets.reseal")),
    );
    expect(entries.map((e) => [e.actor, e.data])).toEqual([
      ["operator", { resealed: 2, current: 0 }],
    ]);

    // The new key alone opens both; the old key alone opens neither.
    const after = new SealedSecretStore(storage, newKey);
    expect(await after.get(totpRef)).toEqual(Uint8Array.from(totp));
    const [key] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys));
    await expect(vrfSecret(after, key as NonNullable<typeof key>)).resolves.toHaveLength(32);
    await expect(new SealedSecretStore(storage, oldKey).get(totpRef)).rejects.toThrow(/neither/);
  });

  test("a secret no key opens is reported, and the others are still resealed", async () => {
    const env = await makeEnv({ vrfKey: false });
    const storage = new FileStorage(mkdtempSync(join(tmpdir(), "vcoa-reseal-")));
    const lost = randomBytes(32);
    await createVrfKey(env.db, new SealedSecretStore(storage, lost), env.orgId, "k1");
    const userId = await createUser(
      env.db,
      env.orgId,
      { email: "jo@lab.example", name: "Jo", password: "a long password 2", roles: ["admin"] },
      "operator",
    );
    const [oldKey, newKey] = [randomBytes(32), randomBytes(32)];
    const ref = await storeTotpSecret(
      new SealedSecretStore(storage, oldKey),
      userId,
      randomBytes(20),
    );
    await env.db.withOrg(env.orgId, (tx) =>
      tx.update(users).set({ totpSecret: ref }).where(eq(users.id, userId)),
    );
    const r = await resealSecrets(env.db, new SealedSecretStore(storage, newKey, [oldKey]), {
      check: false,
      now: env.clock.now(),
    });
    expect(r.orgs.get(env.orgId)).toMatchObject({ resealed: 1 });
    const [vrf] = await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys));
    expect(r.failed.map((f) => f.ref)).toEqual([vrf?.secretRef]);
    expect(r.failed[0]?.error).toMatch(/neither SECRETS_MASTER_KEY nor one of/);
  });
});
