// A software passkey authenticator for tests: a real P-256 key, the real byte formats, so the
// server's checks run on what a browser would send.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const b64url = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | Buffer | string) => createHash("sha256").update(b).digest();

/** Just enough CBOR to write an attestation object and a COSE key. */
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number): Buffer => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map)
    return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: unsupported");
}

export interface AuthenticatorOptions {
  rpId: string;
  origin: string;
  /** Clear the user-verified flag, as a touch-only key would. */
  userVerified?: boolean;
}

export class SoftAuthenticator {
  readonly credentialId = randomBytes(32);
  readonly #key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  readonly opts: Required<AuthenticatorOptions>;

  constructor(opts: AuthenticatorOptions) {
    this.opts = { userVerified: true, ...opts };
  }

  #flags(attested: boolean): number {
    return 0x01 | (this.opts.userVerified ? 0x04 : 0) | (attested ? 0x40 : 0);
  }

  #authData(attested: boolean, rpId = this.opts.rpId): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const base = Buffer.concat([sha256(rpId), Buffer.from([this.#flags(attested)]), count]);
    if (!attested) return base;
    const jwk = this.#key.publicKey.export({ format: "jwk" });
    const cose = cbor(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x as string, "base64url")],
        [-3, Buffer.from(jwk.y as string, "base64url")],
      ]),
    );
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    return Buffer.concat([base, Buffer.alloc(16), idLength, this.credentialId, cose]);
  }

  #clientData(type: string, challenge: string, origin = this.opts.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** The browser's answer to navigator.credentials.create. */
  create(challenge: string, over: { origin?: string; type?: string; rpId?: string } = {}) {
    const clientData = this.#clientData(over.type ?? "webauthn.create", challenge, over.origin);
    const attestationObject = cbor(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.#authData(true, over.rpId)],
      ]),
    );
    return {
      clientDataJSON: b64url(clientData),
      attestationObject: b64url(attestationObject),
    };
  }

  /** The browser's answer to navigator.credentials.get. */
  get(challenge: string, over: { origin?: string; counter?: number; badSignature?: boolean } = {}) {
    if (over.counter !== undefined) this.counter = over.counter;
    else this.counter++;
    const clientData = this.#clientData("webauthn.get", challenge, over.origin);
    const authData = this.#authData(false);
    let signature = sign(
      "sha256",
      Buffer.concat([authData, sha256(clientData)]),
      this.#key.privateKey,
    );
    if (over.badSignature) signature = Buffer.from(signature.map((b) => b ^ 1));
    return {
      credentialId: b64url(this.credentialId),
      clientDataJSON: b64url(clientData),
      authenticatorData: b64url(authData),
      signature: b64url(signature),
    };
  }
}
