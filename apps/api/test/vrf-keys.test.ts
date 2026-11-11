// VRF key management (spec 10.2; plan P7.1): an administrator downloads an encrypted backup of a
// key to keep offline, which only their passphrase opens; the operator restores a key from it if
// the secret store loses the secret. Every export and restore is in the audit log.
import { generateVrfKey, type Tracking, vrfPublicKey } from "@vcoa/core";
import { auditLog, vrfKeys } from "@vcoa/db";
import { desc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  BackupError,
  openBackup,
  resolveBatchRef,
  restoreVrfKey,
  sealBackup,
  type VrfKeyBackup,
} from "../src/index.ts";
import { type Env, makeEnv, signedIn } from "./helpers.ts";

const PASSPHRASE = "correct horse battery staple";
const ISSUER = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };
const T1: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-1" };

const lastAudit = async (env: Env) =>
  (
    await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1),
    )
  )[0];

const resolve = (env: Env) =>
  env.db.withOrg(env.orgId, (tx) =>
    resolveBatchRef(tx, env.secrets, env.orgId, T1, env.clock.now()),
  );

describe("the backup format", () => {
  const { secretKey, publicKey } = generateVrfKey();
  const about = { issuer: ISSUER, keyId: "k1", publicKey };
  const now = new Date("2026-11-11T12:00:00Z");

  test("opens with its passphrase to the same secret, and with nothing else", async () => {
    const backup = await sealBackup(secretKey, about, PASSPHRASE, now);
    expect(backup).toMatchObject({
      type: "vrf-key-backup",
      v: 1,
      issuer: ISSUER,
      keyId: "k1",
      publicKey,
      kdf: { alg: "scrypt", cost: 131072, blockSize: 8, parallelism: 1 },
      cipher: { alg: "aes-256-gcm" },
      createdAt: "2026-11-11T12:00:00Z",
    });
    expect(JSON.stringify(backup)).not.toContain(Buffer.from(secretKey).toString("hex"));
    const opened = await openBackup(JSON.parse(JSON.stringify(backup)), PASSPHRASE);
    expect(opened.secret).toEqual(Uint8Array.from(secretKey));
    await expect(openBackup(backup, `${PASSPHRASE}!`)).rejects.toThrow(/wrong passphrase/);
  });

  test("every member is bound in: a relabelled backup does not open", async () => {
    const backup = await sealBackup(secretKey, about, PASSPHRASE, now);
    const relabelled: VrfKeyBackup[] = [
      { ...backup, keyId: "k2" },
      { ...backup, issuer: { ...ISSUER, issuerId: 2 } },
      { ...backup, createdAt: "2026-11-12T12:00:00Z" },
    ];
    for (const b of relabelled) {
      await expect(openBackup(b, PASSPHRASE)).rejects.toBeInstanceOf(BackupError);
    }
  });

  test("refuses a short passphrase, a secret that is not the key's, and what is not a backup", async () => {
    await expect(sealBackup(secretKey, about, "too short", now)).rejects.toThrow(
      /at least 12 characters/,
    );
    const other = generateVrfKey().secretKey;
    await expect(sealBackup(other, about, PASSPHRASE, now)).rejects.toThrow(/does not match/);
    await expect(openBackup({ type: "vrf-key-backup" }, PASSPHRASE)).rejects.toThrow(
      /not a VRF key backup/,
    );
  });
});

describe("backups from the console", () => {
  test("an administrator with a fresh second factor downloads one; it is audited", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const keys = await admin.get("/api/v1/settings/vrf-keys");
    expect(keys.json.keys).toEqual([
      expect.objectContaining({ keyId: "k1", status: "active", lostAt: null }),
    ]);

    const r = await admin.post("/api/v1/settings/vrf-keys/k1/backup", { passphrase: PASSPHRASE });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toMatch(
      /^attachment; filename="vrf-key-demo-lab-k1-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(r.headers.get("cache-control")).toBe("no-store");
    const { secret } = await openBackup(JSON.parse(r.text), PASSPHRASE);
    expect(vrfPublicKey(secret)).toBe(keys.json.keys[0].publicKey);
    expect(await lastAudit(env)).toMatchObject({
      action: "vrf-key.backup",
      subject: "vrf-key:k1",
      actor: expect.stringMatching(/^user:/),
    });
  });

  test("refused: a short passphrase, an unknown key, a stale second factor, another role", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const short = await admin.post("/api/v1/settings/vrf-keys/k1/backup", { passphrase: "short" });
    expect(short.status).toBe(400);
    expect(short.json.detail).toMatch(/at least 12 characters/);
    const unknown = await admin.post("/api/v1/settings/vrf-keys/k9/backup", {
      passphrase: PASSPHRASE,
    });
    expect(unknown.status).toBe(404);
    env.clock.advance(3600);
    const stale = await admin.post("/api/v1/settings/vrf-keys/k1/backup", {
      passphrase: PASSPHRASE,
    });
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
    const publisher = await signedIn(env, "pub@lab.example", ["publisher"]);
    const forbidden = await publisher.post("/api/v1/settings/vrf-keys/k1/backup", {
      passphrase: PASSPHRASE,
    });
    expect(forbidden.status).toBe(403);
  });
});

describe("restoring a key the store has lost", () => {
  test("puts the secret back, so batch references work again; audited", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const ref = await resolve(env);
    const backup = JSON.parse(
      (await admin.post("/api/v1/settings/vrf-keys/k1/backup", { passphrase: PASSPHRASE })).text,
    );
    // The store loses the secret: nothing new can be signed.
    await env.db.withOrg(env.orgId, (tx) =>
      tx.update(vrfKeys).set({ secretRef: "memory:gone" }).where(eq(vrfKeys.keyId, "k1")),
    );
    await expect(
      env.db.withOrg(env.orgId, (tx) =>
        resolveBatchRef(tx, env.secrets, env.orgId, { ...T1, id: "HEMP-9|LOT-2" }, env.clock.now()),
      ),
    ).rejects.toThrow(/no secret/);

    await restoreVrfKey(
      env.db,
      env.secrets,
      env.orgId,
      backup,
      PASSPHRASE,
      "operator",
      env.clock.now(),
    );
    expect(await resolve(env)).toBe(ref);
    const second = await env.db.withOrg(env.orgId, (tx) =>
      resolveBatchRef(tx, env.secrets, env.orgId, { ...T1, id: "HEMP-9|LOT-2" }, env.clock.now()),
    );
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(await lastAudit(env)).toMatchObject({
      action: "vrf-key.restore",
      subject: "vrf-key:k1",
      actor: "operator",
    });
  });

  test("refused: another issuer's backup, another key's, and a key declared lost", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const backup = JSON.parse(
      (await admin.post("/api/v1/settings/vrf-keys/k1/backup", { passphrase: PASSPHRASE })).text,
    );
    const restore = (b: unknown) =>
      restoreVrfKey(env.db, env.secrets, env.orgId, b, PASSPHRASE, "operator", env.clock.now());

    const { secretKey, publicKey } = generateVrfKey();
    const foreign = await sealBackup(
      secretKey,
      { issuer: { ...ISSUER, issuerId: 7 }, keyId: "k1", publicKey },
      PASSPHRASE,
      env.clock.now(),
    );
    await expect(restore(foreign)).rejects.toThrow(/another issuer/);
    const impostor = await sealBackup(
      secretKey,
      { issuer: ISSUER, keyId: "k1", publicKey },
      PASSPHRASE,
      env.clock.now(),
    );
    await expect(restore(impostor)).rejects.toThrow(/no VRF key k1 with that public key/);

    await env.db.withOrg(env.orgId, (tx) =>
      tx
        .update(vrfKeys)
        .set({ status: "lost", lostAt: env.clock.now() })
        .where(eq(vrfKeys.keyId, "k1")),
    );
    await expect(restore(backup)).rejects.toThrow(/declared lost/);
  });
});
