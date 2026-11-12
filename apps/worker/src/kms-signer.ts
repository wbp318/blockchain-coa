// The production signing key (spec 10.2; plans P8.1, P8.2): a secp256k1 key held in a cloud key
// service, which never leaves it. Azure Key Vault in the chosen deployment (owner input O4), AWS
// KMS also supported. The worker hashes each transaction and asks the service to sign the digest;
// the service returns r and s with no recovery id, and possibly a high s, so the signer normalizes
// s (EIP-2) and finds the recovery id by recovering its own address. The address comes from the
// key's public key, read once, and a key that is not secp256k1 is refused.
import { GetPublicKeyCommand, KMSClient, SignCommand } from "@aws-sdk/client-kms";
import { DefaultAzureCredential } from "@azure/identity";
import type { Signer } from "@vcoa/chain";
import {
  type Address,
  bytesToHex,
  type Hex,
  hexToBytes,
  keccak256,
  numberToHex,
  recoverAddress,
  serializeTransaction,
  type TransactionSerializable,
} from "viem";

/** secp256k1's group order, and half of it: a valid s above half is replaced by n - s (EIP-2). */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = N / 2n;

/** What the signer needs from a key service. Tests stand in for the services themselves. */
export interface KeyService {
  /** The key's public point x ‖ y, 64 bytes. Throws if the key is not secp256k1. */
  publicPoint(keyId: string): Promise<Uint8Array>;
  /** An ECDSA signature over a 32-byte digest. */
  signDigest(keyId: string, digest: Uint8Array): Promise<{ r: bigint; s: bigint }>;
}

// ---------------------------------------------------------------- AWS KMS

/** AWS KMS: a key with key spec ECC_SECG_P256K1 and key usage SIGN_VERIFY. */
export function awsKms(client: KMSClient): KeyService {
  return {
    async publicPoint(keyId) {
      const r = await client.send(new GetPublicKeyCommand({ KeyId: keyId }));
      if (r.KeySpec !== undefined && r.KeySpec !== "ECC_SECG_P256K1") {
        throw new Error(`KMS key ${keyId} is ${r.KeySpec}, not ECC_SECG_P256K1`);
      }
      if (r.PublicKey === undefined) throw new Error(`KMS returned no public key for ${keyId}`);
      return pointFromSpki(r.PublicKey);
    },
    async signDigest(keyId, digest) {
      const r = await client.send(
        new SignCommand({
          KeyId: keyId,
          Message: digest,
          MessageType: "DIGEST",
          SigningAlgorithm: "ECDSA_SHA_256",
        }),
      );
      if (r.Signature === undefined) throw new Error(`KMS returned no signature for ${keyId}`);
      return parseDerSignature(r.Signature);
    },
  };
}

/** The DER prefix of a secp256k1 SubjectPublicKeyInfo, up to the uncompressed point. */
const SPKI_SECP256K1 = hexToBytes("0x3056301006072a8648ce3d020106052b8104000a034200");

/** The 64 bytes x ‖ y of a secp256k1 public key in DER SubjectPublicKeyInfo; anything else throws. */
export function pointFromSpki(der: Uint8Array): Uint8Array {
  const head = der.subarray(0, SPKI_SECP256K1.length);
  if (
    der.length !== SPKI_SECP256K1.length + 65 ||
    !head.every((b, i) => b === SPKI_SECP256K1[i]) ||
    der[SPKI_SECP256K1.length] !== 0x04
  ) {
    throw new Error("not a secp256k1 public key");
  }
  return der.subarray(SPKI_SECP256K1.length + 1);
}

/** r and s from a DER ECDSA signature: SEQUENCE { INTEGER r, INTEGER s }. */
export function parseDerSignature(der: Uint8Array): { r: bigint; s: bigint } {
  const bad = (): never => {
    throw new Error("not a DER ECDSA signature");
  };
  if (der[0] !== 0x30 || der[1] !== der.length - 2) bad();
  let at = 2;
  const integer = (): bigint => {
    if (der[at] !== 0x02) bad();
    const len = der[at + 1] ?? bad();
    const bytes = der.subarray(at + 2, at + 2 + len);
    if (len === 0 || len > 33 || bytes.length !== len) bad();
    at += 2 + len;
    return BigInt(bytesToHex(bytes));
  };
  const r = integer();
  const s = integer();
  if (at !== der.length) bad();
  return checkedSignature(r, s);
}

function checkedSignature(r: bigint, s: bigint): { r: bigint; s: bigint } {
  if (r <= 0n || r >= N || s <= 0n || s >= N) throw new Error("signature values out of range");
  return { r, s };
}

// ---------------------------------------------------------------- Azure Key Vault

const fromBase64Url = (s: string) => Uint8Array.from(Buffer.from(s, "base64url"));

export interface AzureKeyVaultOptions {
  /** The vault, e.g. https://vcoa-staging.vault.azure.net */
  vaultUrl: string;
  /** A bearer token for https://vault.azure.net (the worker's managed identity). */
  token(): Promise<string>;
  fetch?: typeof fetch;
  apiVersion?: string;
}

/**
 * Azure Key Vault, through its REST API: an HSM-backed EC key (kty EC-HSM) on curve P-256K,
 * signing with ES256K. A key id is the key's name, or name/version. The version read first is the
 * one that signs, so a new version made in the vault never silently changes the address. Tokens
 * go only to the vault's own host, over HTTPS (or to localhost, for a stand-in in tests).
 */
export function azureKeyVault(o: AzureKeyVaultOptions): KeyService {
  const vault = new URL(o.vaultUrl);
  const local = vault.hostname === "127.0.0.1" || vault.hostname === "localhost";
  if (vault.protocol !== "https:" && !(local && vault.protocol === "http:")) {
    throw new Error("the Key Vault URL must use https");
  }
  const base = vault.origin;
  const apiVersion = o.apiVersion ?? "7.5";
  const doFetch = o.fetch ?? ((input, init) => fetch(input, init));
  /** The key version (kid) each key id was read at. */
  const kids = new Map<string, string>();

  const call = async (url: string, init: RequestInit = {}) => {
    const target = new URL(url);
    if (target.origin !== base) throw new Error(`refusing to send a token to ${target.origin}`);
    target.searchParams.set("api-version", apiVersion);
    const res = await doFetch(target.href, {
      ...init,
      headers: {
        authorization: `Bearer ${await o.token()}`,
        "content-type": "application/json",
      },
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const e = (body["error"] ?? {}) as { code?: string; message?: string };
      throw new Error(`Key Vault ${res.status}: ${e.code ?? "error"}: ${e.message ?? ""}`);
    }
    return body;
  };

  const read = async (keyId: string) => {
    const body = await call(`${base}/keys/${keyId.split("/").map(encodeURIComponent).join("/")}`);
    const key = (body["key"] ?? {}) as Record<string, string | undefined>;
    if (key["kty"] !== "EC-HSM" || key["crv"] !== "P-256K") {
      throw new Error(`Key Vault key ${keyId} is not an HSM-backed P-256K key`);
    }
    const x = fromBase64Url(key["x"] ?? "");
    const y = fromBase64Url(key["y"] ?? "");
    const kid = key["kid"] ?? "";
    if (x.length !== 32 || y.length !== 32 || !kid.startsWith(`${base}/keys/`)) {
      throw new Error(`Key Vault returned an unusable key for ${keyId}`);
    }
    kids.set(keyId, kid);
    return Uint8Array.from([...x, ...y]);
  };

  return {
    publicPoint: read,
    async signDigest(keyId, digest) {
      if (!kids.has(keyId)) await read(keyId);
      const body = await call(`${kids.get(keyId)}/sign`, {
        method: "POST",
        body: JSON.stringify({ alg: "ES256K", value: Buffer.from(digest).toString("base64url") }),
      });
      const rs = fromBase64Url(String(body["value"] ?? ""));
      if (rs.length !== 64) throw new Error("Key Vault returned a malformed signature");
      return checkedSignature(
        BigInt(bytesToHex(rs.subarray(0, 32))),
        BigInt(bytesToHex(rs.subarray(32))),
      );
    },
  };
}

// ---------------------------------------------------------------- configuration

/** A key service that fails when used: for a worker whose signers are all development keys. */
const unconfigured = (why: string): KeyService => ({
  publicPoint: () => Promise.reject(new Error(why)),
  signDigest: () => Promise.reject(new Error(why)),
});

/**
 * The key service the environment configures. `KEY_SERVICE` is `azure` (the default; set
 * `AZURE_KEY_VAULT_URL`, with credentials from the managed identity) or `aws` (`AWS_REGION`, and
 * `KMS_ENDPOINT` only for a stand-in).
 */
export function keyServiceFromEnv(env: Record<string, string | undefined>): KeyService {
  const service = env["KEY_SERVICE"] ?? "azure";
  if (service === "aws") {
    return awsKms(
      new KMSClient({
        region: env["AWS_REGION"] ?? "us-east-1",
        ...(env["KMS_ENDPOINT"] ? { endpoint: env["KMS_ENDPOINT"] } : {}),
      }),
    );
  }
  if (service !== "azure") throw new Error(`KEY_SERVICE is azure or aws, not ${service}`);
  const vaultUrl = env["AZURE_KEY_VAULT_URL"];
  if (!vaultUrl) return unconfigured("set AZURE_KEY_VAULT_URL to sign with Key Vault");
  const credential = new DefaultAzureCredential();
  return azureKeyVault({
    vaultUrl,
    token: async () => {
      const t = await credential.getToken("https://vault.azure.net/.default");
      if (t === null) throw new Error("no token for Key Vault");
      return t.token;
    },
  });
}

// ---------------------------------------------------------------- the signer

export class KmsSigner implements Signer {
  readonly address: Address;
  readonly keyId: string;
  readonly #service: KeyService;

  private constructor(service: KeyService, keyId: string, address: Address) {
    this.#service = service;
    this.keyId = keyId;
    this.address = address;
  }

  /** The signer for a key, its address derived from the key's public key. */
  static async create(service: KeyService, keyId: string): Promise<KmsSigner> {
    const point = await service.publicPoint(keyId);
    if (point.length !== 64) throw new Error("not a secp256k1 public key");
    const address = `0x${keccak256(point).slice(-40)}` as Address;
    return new KmsSigner(service, keyId, address);
  }

  async signTransaction(tx: TransactionSerializable): Promise<Hex> {
    const hash = keccak256(serializeTransaction(tx));
    const { r, s: raw } = await this.#service.signDigest(this.keyId, hexToBytes(hash));
    const s = raw > HALF_N ? N - raw : raw;
    for (const yParity of [0, 1]) {
      const signature = {
        r: numberToHex(r, { size: 32 }),
        s: numberToHex(s, { size: 32 }),
        v: 27n + BigInt(yParity),
        yParity,
      };
      const recovered = await recoverAddress({ hash, signature });
      if (recovered.toLowerCase() === this.address) return serializeTransaction(tx, signature);
    }
    throw new Error(`the key service's signature does not recover to ${this.address}`);
  }
}
