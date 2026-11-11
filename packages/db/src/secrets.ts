// Secrets the service holds itself (spec 10.2): VRF keys, and development signing keys. A secret is stored once under a
// name and read back by the reference `put` returns, which is what the database keeps. P7.1 adds
// the production store and encrypted backup behind this interface.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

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
