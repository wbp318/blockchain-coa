// Passkeys (spec 9.1): the server side of WebAuthn, with Node's own crypto and no library.
//
// What is supported, and what is not:
//   - ES256 only (ECDSA on P-256 with SHA-256, COSE algorithm -7): every platform authenticator
//     and security key offers it, and the options sent ask for nothing else.
//   - Attestation is not asked for (`attestation: "none"`) and is not checked: a passkey proves a
//     person holds a key, not which maker built it. The statement in an attestation object is
//     ignored whatever its format.
//   - User verification is required of every ceremony: a passkey is a second factor on top of
//     the password, and a touch alone would not be a second factor of a person.
// Checked, each time: the ceremony type, the challenge (made by the server, five minutes, once),
// the origin (one of those configured), the relying party's id hash, the user-present and
// user-verified flags, the signature, and that the authenticator's counter never goes back.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";

export const b64url = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
export const fromB64url = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));

export class WebAuthnError extends Error {}

const fail = (why: string): never => {
  throw new WebAuthnError(why);
};

/** A challenge: 32 random bytes, base64url. */
export const newChallenge = (): string => b64url(randomBytes(32));

// ------------------------------------------------------------------------------------------------
// CBOR (RFC 8949), the part COSE keys and attestation objects use: no tags, floats, or
// indefinite lengths.

export type Cbor =
  | number
  | bigint
  | boolean
  | null
  | Uint8Array
  | string
  | Cbor[]
  | Map<Cbor, Cbor>;

export function cborDecode(bytes: Uint8Array): { value: Cbor; length: number } {
  let at = 0;
  const need = (n: number) => {
    if (at + n > bytes.length) fail("cbor: truncated");
  };
  const uint = (info: number): number => {
    if (info < 24) return info;
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : 0;
    if (size === 0) return fail("cbor: a length this reader does not accept");
    need(size);
    let n = 0;
    for (let i = 0; i < size; i++) n = n * 256 + (bytes[at + i] as number);
    at += size;
    return n;
  };
  const item = (depth: number): Cbor => {
    if (depth > 8) fail("cbor: nested too deep");
    need(1);
    const head = bytes[at++] as number;
    const major = head >> 5;
    const info = head & 31;
    switch (major) {
      case 0:
        return uint(info);
      case 1:
        return -1 - uint(info);
      case 2:
      case 3: {
        const n = uint(info);
        need(n);
        const slice = bytes.slice(at, at + n);
        at += n;
        return major === 2 ? slice : new TextDecoder("utf-8", { fatal: true }).decode(slice);
      }
      case 4: {
        const n = uint(info);
        if (n > 64) fail("cbor: array too long");
        return Array.from({ length: n }, () => item(depth + 1));
      }
      case 5: {
        const n = uint(info);
        if (n > 64) fail("cbor: map too long");
        const m = new Map<Cbor, Cbor>();
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          m.set(k, item(depth + 1));
        }
        return m;
      }
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        return fail("cbor: a simple value this reader does not accept");
      default:
        return fail("cbor: a tag this reader does not accept");
    }
  };
  const value = item(0);
  return { value, length: at };
}

// ------------------------------------------------------------------------------------------------

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

export interface Relying {
  /** The relying party id: the console's host name. */
  rpId: string;
  /** The origins a ceremony may come from, e.g. `https://console.lab.example`. */
  origins: string[];
}

const sha256 = (b: Uint8Array): Buffer => createHash("sha256").update(b).digest();

const equal = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

/** What the browser's client data says, checked against what this ceremony expects. */
function checkClientData(
  clientDataJSON: Uint8Array,
  type: "webauthn.create" | "webauthn.get",
  challenge: string,
  rp: Relying,
): void {
  let cd: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    cd = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(clientDataJSON));
  } catch {
    throw new WebAuthnError("client data is not JSON");
  }
  if (cd.type !== type) fail("wrong ceremony type");
  if (typeof cd.challenge !== "string" || !equal(Buffer.from(cd.challenge), Buffer.from(challenge)))
    fail("wrong challenge");
  if (typeof cd.origin !== "string" || !rp.origins.includes(cd.origin)) fail("wrong origin");
  if (cd.crossOrigin === true) fail("a cross-origin ceremony");
}

interface AuthData {
  flags: number;
  signCount: number;
  credentialId?: Uint8Array;
  publicKeySpki?: Uint8Array;
}

/** The authenticator data: checked for the relying party and the flags, its key read if present. */
function readAuthData(data: Uint8Array, rp: Relying, wantKey: boolean): AuthData {
  if (data.length < 37) fail("authenticator data is too short");
  if (!equal(data.slice(0, 32), sha256(new TextEncoder().encode(rp.rpId))))
    fail("wrong relying party");
  const flags = data[32] as number;
  if ((flags & FLAG_UP) === 0) fail("the user was not present");
  if ((flags & FLAG_UV) === 0) fail("the user was not verified");
  const signCount = new DataView(data.buffer, data.byteOffset + 33, 4).getUint32(0);
  const out: AuthData = { flags, signCount };
  if (!wantKey) return out;
  if ((flags & FLAG_AT) === 0) fail("no credential in the registration");
  if (data.length < 55) fail("authenticator data is too short");
  const idLength = new DataView(data.buffer, data.byteOffset + 53, 2).getUint16(0);
  if (idLength === 0 || idLength > 1023 || data.length < 55 + idLength) fail("bad credential id");
  out.credentialId = data.slice(55, 55 + idLength);
  const cose = cborDecode(data.slice(55 + idLength)).value;
  if (!(cose instanceof Map)) return fail("the credential key is not a COSE key");
  // kty 2 (EC2), alg -7 (ES256), crv 1 (P-256), x and y 32 bytes each.
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1)
    throw new WebAuthnError("only ES256 passkeys are supported");
  if (
    !(x instanceof Uint8Array) ||
    !(y instanceof Uint8Array) ||
    x.length !== 32 ||
    y.length !== 32
  )
    throw new WebAuthnError("a malformed public key");
  try {
    const key = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: b64url(x), y: b64url(y) },
      format: "jwk",
    });
    out.publicKeySpki = new Uint8Array(key.export({ type: "spki", format: "der" }));
  } catch {
    return fail("the public key is not on the curve");
  }
  return out;
}

export interface Registered {
  credentialId: string;
  /** The ES256 public key, SPKI, base64url. */
  publicKey: string;
  signCount: number;
}

/** A registration ceremony's result, once everything checks. */
export function verifyRegistration(
  response: { clientDataJSON: string; attestationObject: string },
  challenge: string,
  rp: Relying,
): Registered {
  checkClientData(fromB64url(response.clientDataJSON), "webauthn.create", challenge, rp);
  let attestation: Cbor;
  try {
    attestation = cborDecode(fromB64url(response.attestationObject)).value;
  } catch (e) {
    if (e instanceof WebAuthnError) throw e;
    return fail("the attestation object is not CBOR");
  }
  const authData = attestation instanceof Map ? attestation.get("authData") : undefined;
  if (!(authData instanceof Uint8Array)) return fail("no authenticator data");
  const a = readAuthData(authData, rp, true);
  return {
    credentialId: b64url(a.credentialId as Uint8Array),
    publicKey: b64url(a.publicKeySpki as Uint8Array),
    signCount: a.signCount,
  };
}

/** An assertion's result: the counter to keep. */
export function verifyAssertion(
  response: { clientDataJSON: string; authenticatorData: string; signature: string },
  stored: { publicKey: string; signCount: number },
  challenge: string,
  rp: Relying,
): { signCount: number } {
  const clientDataJSON = fromB64url(response.clientDataJSON);
  checkClientData(clientDataJSON, "webauthn.get", challenge, rp);
  const authData = fromB64url(response.authenticatorData);
  const a = readAuthData(authData, rp, false);
  const signed = Buffer.concat([authData, sha256(clientDataJSON)]);
  let ok = false;
  try {
    ok = verify(
      "sha256",
      signed,
      createPublicKey({
        key: Buffer.from(stored.publicKey, "base64url"),
        format: "der",
        type: "spki",
      }),
      fromB64url(response.signature),
    );
  } catch {
    ok = false;
  }
  if (!ok) fail("the signature does not verify");
  // A counter that does not rise means a copied credential. Authenticators that keep no counter
  // send zero every time, which is allowed.
  if ((a.signCount !== 0 || stored.signCount !== 0) && a.signCount <= stored.signCount)
    fail("the authenticator's counter went back: a copied passkey");
  return { signCount: a.signCount };
}

/**
 * The passkey settings from the environment, or undefined when passkeys are off. A passkey is
 * bound to its relying party id for good, so this is an explicit choice, not a default:
 *   PASSKEY_RP_ID and PASSKEY_ORIGINS (comma-separated, e.g. https://console.lab.example), or
 *   PASSKEYS=1 with the console's host (the gateway passes it), which means that host and
 *   https://<host>. PASSKEY_RP_NAME names the service in the browser's prompt.
 */
export function passkeysFromEnv(
  env: Record<string, string | undefined>,
  consoleHost?: string,
): { rpId: string; rpName: string; origins: string[] } | undefined {
  const rpName = env["PASSKEY_RP_NAME"] || "Verified COA";
  const rpId = env["PASSKEY_RP_ID"];
  if (rpId) {
    const origins = (env["PASSKEY_ORIGINS"] ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter((o) => o !== "");
    if (origins.length === 0) throw new Error("PASSKEY_ORIGINS: the origins that may sign in");
    for (const o of origins)
      if (!/^https?:\/\/[^/]+$/.test(o)) throw new Error(`PASSKEY_ORIGINS: not an origin: ${o}`);
    return { rpId, rpName, origins };
  }
  if (env["PASSKEYS"] === "1") {
    if (!consoleHost) throw new Error("PASSKEYS=1 needs the console's host: set PASSKEY_RP_ID");
    return { rpId: consoleHost, rpName, origins: [`https://${consoleHost}`] };
  }
  return undefined;
}
