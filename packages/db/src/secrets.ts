// Secrets the service holds itself (spec 10.2): VRF keys, and development signing keys. A secret
// is stored once under a name and read back by the reference `put` returns, which is what the
// database keeps. In production the sealed store holds them (plan P7.1); plain files are for
// development only.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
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

const SEALED_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * The production store (spec 10.2): each secret encrypted with AES-256-GCM under a master key
 * kept outside the storage, and written to the object storage under `secrets/<name>` as
 * version (1 byte) ‖ IV (12) ‖ ciphertext ‖ tag (16). The name is the additional authenticated
 * data, so the bytes of one secret do not decrypt under another's name.
 */
export class SealedSecretStore implements SecretStore {
  readonly #storage: Storage;
  readonly #key: Buffer;

  constructor(storage: Storage, masterKey: Uint8Array) {
    if (masterKey.length !== 32) throw new Error("the master key must be 32 bytes");
    this.#storage = storage;
    this.#key = Buffer.from(masterKey);
  }

  #aad(name: string): Buffer {
    return Buffer.from(`vcoa-secret-v1:${name}`, "utf8");
  }

  async put(name: string, secret: Uint8Array): Promise<string> {
    checkName(name);
    const key = `secrets/${name}`;
    if (await this.#storage.exists(key)) throw new Error(`secret ${name} exists`);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(this.#aad(name));
    const blob = Buffer.concat([
      Buffer.of(SEALED_VERSION),
      iv,
      cipher.update(secret),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    await this.#storage.put(key, blob, "application/octet-stream");
    return `sealed:${name}`;
  }

  async get(ref: string): Promise<Uint8Array> {
    if (!ref.startsWith("sealed:")) throw new Error(`${ref} is not a sealed secret`);
    const name = ref.slice(7);
    checkName(name);
    const blob = await this.#storage.get(`secrets/${name}`);
    if (blob === undefined) throw new Error(`no secret ${ref}`);
    const b = Buffer.from(blob);
    if (b.length < 1 + IV_BYTES + TAG_BYTES || b[0] !== SEALED_VERSION) {
      throw new Error(`secret ${ref} could not be decrypted`);
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#key, b.subarray(1, 1 + IV_BYTES));
      decipher.setAAD(this.#aad(name));
      decipher.setAuthTag(b.subarray(b.length - TAG_BYTES));
      const body = b.subarray(1 + IV_BYTES, b.length - TAG_BYTES);
      return Uint8Array.from(Buffer.concat([decipher.update(body), decipher.final()]));
    } catch {
      throw new Error(`secret ${ref} could not be decrypted`);
    }
  }
}

/**
 * The store the configuration names: with `SECRETS_MASTER_KEY` (64 hexadecimal characters) the
 * sealed store over `storage`; otherwise plain files in `SECRETS_DIR`, for development.
 */
export function secretStoreFromEnv(
  env: Record<string, string | undefined>,
  storage: Storage,
): SecretStore {
  const master = env["SECRETS_MASTER_KEY"];
  if (master !== undefined && master !== "") {
    if (!/^[0-9a-fA-F]{64}$/.test(master)) {
      throw new Error("SECRETS_MASTER_KEY must be 64 hexadecimal characters (32 bytes)");
    }
    return new SealedSecretStore(storage, Buffer.from(master, "hex"));
  }
  return new FileSecretStore(env["SECRETS_DIR"] ?? ".data/secrets");
}
