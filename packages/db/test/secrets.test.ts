// The secret stores (spec 10.2; plan P7.1). The sealed store is the production one: each secret
// encrypted under a master key kept outside the storage, with its name bound in, so a stored
// secret can be neither read without the key, altered, nor swapped for another.
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  FileSecretStore,
  FileStorage,
  MemorySecretStore,
  SealedSecretStore,
  type Storage,
  secretStoreFromEnv,
} from "../src/index.ts";

const root = () => mkdtempSync(join(tmpdir(), "vcoa-secrets-"));

/** A secret as the store wrote it before master key ids: version 1 ‖ IV ‖ ciphertext ‖ tag. */
function sealV1(key: Uint8Array, name: string, secret: Uint8Array): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`vcoa-secret-v1:${name}`, "utf8"));
  return Buffer.concat([
    Buffer.of(1),
    iv,
    cipher.update(secret),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

describe("SealedSecretStore", () => {
  test("stores a secret encrypted and reads it back by its reference", async () => {
    const storage = new FileStorage(root());
    const store = new SealedSecretStore(storage, randomBytes(32));
    const secret = randomBytes(32);
    const ref = await store.put("vrf-org-k1", secret);
    expect(ref).toBe("sealed:vrf-org-k1");
    expect(await store.get(ref)).toEqual(Uint8Array.from(secret));
    // What the storage holds is not the secret.
    const stored = (await storage.get("secrets/vrf-org-k1")) as Uint8Array;
    expect(Buffer.from(stored).includes(secret)).toBe(false);
    expect(stored.length).toBe(1 + 8 + 12 + 32 + 16);
  });

  test("a new master key: the previous one still opens its secrets until each is resealed", async () => {
    const storage: Storage = new FileStorage(root());
    const [k1, k2] = [randomBytes(32), randomBytes(32)];
    const secret = randomBytes(32);
    const ref = await new SealedSecretStore(storage, k1).put("vrf-org-k1", secret);
    // A secret stored before key ids (version 1) is still read.
    const v1 = sealV1(k1, "totp-old", Uint8Array.from(Buffer.from("old secret")));
    await storage.put("secrets/totp-old", v1, "application/octet-stream");

    // Only the new key: neither opens, and the message says which setting is missing.
    const newOnly = new SealedSecretStore(storage, k2);
    await expect(newOnly.get(ref)).rejects.toThrow(/neither SECRETS_MASTER_KEY nor one of/);
    await expect(newOnly.get("sealed:totp-old")).rejects.toThrow(/could not be decrypted/);

    // The new key with the previous one: both open; resealing writes each under the new key.
    const changing = new SealedSecretStore(storage, k2, [k1]);
    expect(await changing.get(ref)).toEqual(Uint8Array.from(secret));
    expect(Buffer.from(await changing.get("sealed:totp-old")).toString()).toBe("old secret");
    expect(await changing.reseal(ref)).toBe("resealed");
    expect(await changing.reseal("sealed:totp-old")).toBe("resealed");
    expect(await changing.reseal(ref)).toBe("current");
    // New secrets are sealed under the new key.
    const fresh = await changing.put("vrf-org-k2", randomBytes(32));
    expect(await changing.reseal(fresh)).toBe("current");

    // Then the previous key can go.
    expect(await newOnly.get(ref)).toEqual(Uint8Array.from(secret));
    expect(Buffer.from(await newOnly.get("sealed:totp-old")).toString()).toBe("old secret");
    await expect(new SealedSecretStore(storage, k1).get(ref)).rejects.toThrow(/neither/);
    expect(() => new SealedSecretStore(storage, k2, [randomBytes(16)])).toThrow(/32 bytes/);
  });

  test("refuses a name already used, and an invalid name", async () => {
    const store = new SealedSecretStore(new FileStorage(root()), randomBytes(32));
    await store.put("vrf-a", randomBytes(32));
    await expect(store.put("vrf-a", randomBytes(32))).rejects.toThrow(/exists/);
    await expect(store.put("../escape", randomBytes(32))).rejects.toThrow(/invalid secret name/);
  });

  test("a different master key cannot read it", async () => {
    const storage = new FileStorage(root());
    const ref = await new SealedSecretStore(storage, randomBytes(32)).put("s1", randomBytes(32));
    await expect(new SealedSecretStore(storage, randomBytes(32)).get(ref)).rejects.toThrow(
      /is sealed under a master key that is neither/,
    );
  });

  test("an altered secret, or one copied under another name, is refused", async () => {
    const storage: Storage = new FileStorage(root());
    const store = new SealedSecretStore(storage, randomBytes(32));
    await store.put("s1", randomBytes(32));
    const blob = (await storage.get("secrets/s1")) as Uint8Array;
    const altered = Uint8Array.from(blob);
    altered[20] = (altered[20] as number) ^ 1;
    await storage.put("secrets/s2", altered, "application/octet-stream");
    await expect(store.get("sealed:s2")).rejects.toThrow(/could not be decrypted/);
    // The name is bound in: the genuine bytes under another name do not decrypt.
    await storage.put("secrets/s3", blob, "application/octet-stream");
    await expect(store.get("sealed:s3")).rejects.toThrow(/could not be decrypted/);
  });

  test("refuses a master key that is not 32 bytes, a missing secret, and another store's reference", async () => {
    const storage = new FileStorage(root());
    expect(() => new SealedSecretStore(storage, randomBytes(16))).toThrow(/32 bytes/);
    const store = new SealedSecretStore(storage, randomBytes(32));
    await expect(store.get("sealed:missing")).rejects.toThrow(/no secret/);
    await expect(store.get("file:s1")).rejects.toThrow(/not a sealed secret/);
  });
});

describe("secretStoreFromEnv", () => {
  test("a master key selects the sealed store over the given storage; otherwise plain files", () => {
    const storage = new FileStorage(root());
    const key = randomBytes(32).toString("hex");
    expect(secretStoreFromEnv({ SECRETS_MASTER_KEY: key }, storage)).toBeInstanceOf(
      SealedSecretStore,
    );
    expect(secretStoreFromEnv({ SECRETS_DIR: root() }, storage)).toBeInstanceOf(FileSecretStore);
    expect(() => secretStoreFromEnv({ SECRETS_MASTER_KEY: "abc" }, storage)).toThrow(
      /64 hexadecimal/,
    );
  });

  test("previous master keys, comma-separated, open what they sealed", async () => {
    const storage = new FileStorage(root());
    const [k1, k2, k3] = [randomBytes(32), randomBytes(32), randomBytes(32)];
    const ref = await new SealedSecretStore(storage, k1).put("s1", randomBytes(32));
    const hex = (k: Uint8Array) => Buffer.from(k).toString("hex");
    const store = secretStoreFromEnv(
      {
        SECRETS_MASTER_KEY: hex(k3),
        SECRETS_PREVIOUS_MASTER_KEYS: ` ${hex(k2)}, ${hex(k1)} `,
      },
      storage,
    );
    await expect(store.get(ref)).resolves.toHaveLength(32);
    expect(() =>
      secretStoreFromEnv(
        { SECRETS_MASTER_KEY: hex(k3), SECRETS_PREVIOUS_MASTER_KEYS: "abc" },
        storage,
      ),
    ).toThrow(/each of SECRETS_PREVIOUS_MASTER_KEYS must be 64 hexadecimal/);
  });

  test("the memory store still refuses a reused name", async () => {
    const store = new MemorySecretStore();
    await store.put("a", randomBytes(4));
    await expect(store.put("a", randomBytes(4))).rejects.toThrow(/exists/);
  });
});
