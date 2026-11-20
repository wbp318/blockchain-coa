// Secrets the service holds itself (spec 10.2): VRF keys, and development signing keys. A secret
// is stored once under a name and read back by the reference `put` returns, which is what the
// database keeps. In production the sealed store holds them (plan P7.1); plain files are for
// development only.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Storage } from "./storage.ts";

export interface SecretStore {
  /** Store a new secret; refuses a name already used. Returns the reference to keep. */
  put(name: string, secret: Uint8Array): Promise<string>;
  get(ref: string): Promise<Uint8Array>;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

function checkName(name: string): void {
  if (!NAME_RE.test(name)) throw new Error(`invalid secret name: ${name}`);
}

/** For tests. */
export class MemorySecretStore implements SecretStore {
  readonly #secrets = new Map<string, Uint8Array>();

  async put(name: string, secret: Uint8Array): Promise<string> {
    checkName(name);
    const ref = `memory:${name}`;
    if (this.#secrets.has(ref)) throw new Error(`secret ${name} exists`);
    this.#secrets.set(ref, Uint8Array.from(secret));
    return ref;
  }

  async get(ref: string): Promise<Uint8Array> {
    const s = this.#secrets.get(ref);
    if (s === undefined) throw new Error(`no secret ${ref}`);
    return Uint8Array.from(s);
  }
}

/**
 * For local development only: each secret is a file of hex under `root`, which must be outside
 * the repository or git-ignored (`.data/` is). Never for production.
 */
export class FileSecretStore implements SecretStore {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  async put(name: string, secret: Uint8Array): Promise<string> {
    checkName(name);
    await mkdir(this.#root, { recursive: true });
    await writeFile(join(this.#root, name), Buffer.from(secret).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
    return `file:${name}`;
  }

  async get(ref: string): Promise<Uint8Array> {
    const name = ref.startsWith("file:") ? ref.slice(5) : "";
    checkName(name);
    const hex = (await readFile(join(this.#root, name), "utf8")).trim();
    if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new Error(`secret ${ref} is not hex`);
    return Uint8Array.from(Buffer.from(hex, "hex"));
  }
}

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_BYTES = 8;

/** Which master key sealed a secret: a hash of the key, safe to store beside what it sealed. */
function masterKeyId(key: Uint8Array): Buffer {
  return createHash("sha256")
    .update("vcoa-secret-master-key-id:")
    .update(key)
    .digest()
    .subarray(0, KEY_ID_BYTES);
}

/** The outcome of `reseal`: already under the current master key, or written again under it. */
export type Reseal = "current" | "resealed";

/**
 * The production store (spec 10.2): each secret encrypted with AES-256-GCM under a master key
 * kept outside the storage, and written to the object storage under `secrets/<name>`. The name is
 * the additional authenticated data, so the bytes of one secret do not decrypt under another's
 * name. Two layouts:
 * - version 2, written now: version (1 byte) ‖ master key id (8) ‖ IV (12) ‖ ciphertext ‖ tag (16);
 * - version 1, before key rotation existed: version (1) ‖ IV (12) ‖ ciphertext ‖ tag (16).
 *
 * The master key can be replaced (runbook RB-09): the new one seals, and the previous ones, given
 * for the change only, still open what they sealed until `reseal` has written each secret again
 * under the new one. The storage keeps every earlier version for its retention period, so a
 * leaked key still opens those: rotate the secrets themselves too.
 */
export class SealedSecretStore implements SecretStore {
  readonly #storage: Storage;
  readonly #key: Buffer;
  readonly #id: Buffer;
  readonly #previous: { key: Buffer; id: Buffer }[];

  constructor(storage: Storage, masterKey: Uint8Array, previousKeys: readonly Uint8Array[] = []) {
    for (const k of [masterKey, ...previousKeys])
      if (k.length !== 32) throw new Error("the master key must be 32 bytes");
    this.#storage = storage;
    this.#key = Buffer.from(masterKey);
    this.#id = masterKeyId(masterKey);
    this.#previous = previousKeys.map((k) => ({ key: Buffer.from(k), id: masterKeyId(k) }));
  }

  #aad(version: number, name: string): Buffer {
    return Buffer.from(`vcoa-secret-v${version}:${name}`, "utf8");
  }

  #seal(name: string, secret: Uint8Array): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(this.#aad(2, name));
    return Buffer.concat([
      Buffer.of(2),
      this.#id,
      iv,
      cipher.update(secret),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }

  async put(name: string, secret: Uint8Array): Promise<string> {
    checkName(name);
    const key = `secrets/${name}`;
    if (await this.#storage.exists(key)) throw new Error(`secret ${name} exists`);
    await this.#storage.put(key, this.#seal(name, secret), "application/octet-stream");
    return `sealed:${name}`;
  }

  async #read(ref: string): Promise<{ name: string; blob: Buffer }> {
    if (!ref.startsWith("sealed:")) throw new Error(`${ref} is not a sealed secret`);
    const name = ref.slice(7);
    checkName(name);
    const blob = await this.#storage.get(`secrets/${name}`);
    if (blob === undefined) throw new Error(`no secret ${ref}`);
    return { name, blob: Buffer.from(blob) };
  }

  #open(ref: string, name: string, b: Buffer): Uint8Array {
    const fail = () => new Error(`secret ${ref} could not be decrypted`);
    const attempt = (version: number, key: Buffer, at: number): Uint8Array | undefined => {
      if (b.length < at + IV_BYTES + TAG_BYTES) return undefined;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, b.subarray(at, at + IV_BYTES));
        decipher.setAAD(this.#aad(version, name));
        decipher.setAuthTag(b.subarray(b.length - TAG_BYTES));
        const body = b.subarray(at + IV_BYTES, b.length - TAG_BYTES);
        return Uint8Array.from(Buffer.concat([decipher.update(body), decipher.final()]));
      } catch {
        return undefined;
      }
    };
    if (b[0] === 2) {
      const id = b.subarray(1, 1 + KEY_ID_BYTES);
      const key = this.#id.equals(id)
        ? this.#key
        : this.#previous.find((p) => p.id.equals(id))?.key;
      if (key === undefined)
        throw new Error(
          `secret ${ref} is sealed under a master key that is neither SECRETS_MASTER_KEY nor one of SECRETS_PREVIOUS_MASTER_KEYS`,
        );
      const secret = attempt(2, key, 1 + KEY_ID_BYTES);
      if (secret === undefined) throw fail();
      return secret;
    }
    if (b[0] === 1) {
      // Before key ids: try the current key, then each previous one.
      for (const key of [this.#key, ...this.#previous.map((p) => p.key)]) {
        const secret = attempt(1, key, 1);
        if (secret !== undefined) return secret;
      }
    }
    throw fail();
  }

  async get(ref: string): Promise<Uint8Array> {
    const { name, blob } = await this.#read(ref);
    return this.#open(ref, name, blob);
  }

  /** Which key sealed a secret, once it is known to open: the current master key or a previous one. */
  async sealedUnder(ref: string): Promise<"current" | "previous"> {
    const { name, blob } = await this.#read(ref);
    this.#open(ref, name, blob);
    return blob[0] === 2 && this.#id.equals(blob.subarray(1, 1 + KEY_ID_BYTES))
      ? "current"
      : "previous";
  }

  /**
   * Write a secret again under the current master key, if another sealed it: a new version of the
   * same object, so its reference does not change. Run for every secret after the master key is
   * replaced, before the previous key is removed.
   */
  async reseal(ref: string): Promise<Reseal> {
    const { name, blob } = await this.#read(ref);
    const secret = this.#open(ref, name, blob);
    if (blob[0] === 2 && this.#id.equals(blob.subarray(1, 1 + KEY_ID_BYTES))) return "current";
    await this.#storage.put(
      `secrets/${name}`,
      this.#seal(name, secret),
      "application/octet-stream",
    );
    return "resealed";
  }
}

/**
 * The store the configuration names: with `SECRETS_MASTER_KEY` (64 hexadecimal characters) the
 * sealed store over `storage`, also opening what the keys in `SECRETS_PREVIOUS_MASTER_KEYS`
 * (comma-separated, while the master key is replaced) sealed; otherwise plain files in
 * `SECRETS_DIR`, for development.
 */
export function secretStoreFromEnv(
  env: Record<string, string | undefined>,
  storage: Storage,
): SecretStore {
  const hexKey = (v: string, what: string) => {
    if (!/^[0-9a-fA-F]{64}$/.test(v))
      throw new Error(`${what} must be 64 hexadecimal characters (32 bytes)`);
    return Buffer.from(v, "hex");
  };
  const master = env["SECRETS_MASTER_KEY"];
  if (master !== undefined && master !== "") {
    const previous = (env["SECRETS_PREVIOUS_MASTER_KEYS"] ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter((k) => k !== "")
      .map((k) => hexKey(k, "each of SECRETS_PREVIOUS_MASTER_KEYS"));
    return new SealedSecretStore(storage, hexKey(master, "SECRETS_MASTER_KEY"), previous);
  }
  return new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets");
}
