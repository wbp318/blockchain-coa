// The production signing key (spec 10.2; plan P8.1): a secp256k1 key held in a cloud key service,
// AWS KMS by default (spec 12, owner input O4), which never leaves it. The worker hashes each
// transaction and asks the service to sign the digest; the service returns a DER-encoded ECDSA
// signature with no recovery id and possibly a high s, so the signer normalizes s (EIP-2) and finds
// the recovery id by recovering its own address. The address comes from the key's public key, read
// once, and a key that is not secp256k1 is refused.
import { GetPublicKeyCommand, KMSClient, SignCommand } from "@aws-sdk/client-kms";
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

/** What the signer needs from a key service. `awsKms` is the production one; tests stand in. */
export interface KeyService {
  /** The key's public key as DER SubjectPublicKeyInfo. */
  publicKey(keyId: string): Promise<Uint8Array>;
  /** An ECDSA signature over a 32-byte digest, DER-encoded. */
  signDigest(keyId: string, digest: Uint8Array): Promise<Uint8Array>;
}

/** AWS KMS: a key with key spec ECC_SECG_P256K1 and key usage SIGN_VERIFY. */
export function awsKms(client: KMSClient): KeyService {
  return {
    async publicKey(keyId) {
      const r = await client.send(new GetPublicKeyCommand({ KeyId: keyId }));
      if (r.KeySpec !== undefined && r.KeySpec !== "ECC_SECG_P256K1") {
        throw new Error(`KMS key ${keyId} is ${r.KeySpec}, not ECC_SECG_P256K1`);
      }
      if (r.PublicKey === undefined) throw new Error(`KMS returned no public key for ${keyId}`);
      return r.PublicKey;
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
      return r.Signature;
    },
  };
}

/**
 * AWS KMS as the environment configures it: `AWS_REGION` (default us-east-1), and `KMS_ENDPOINT`
 * only for a stand-in service. Credentials come from the standard AWS chain (the worker's role).
 */
export function kmsFromEnv(env: Record<string, string | undefined>): KeyService {
  return awsKms(
    new KMSClient({
      region: env["AWS_REGION"] ?? "us-east-1",
      ...(env["KMS_ENDPOINT"] ? { endpoint: env["KMS_ENDPOINT"] } : {}),
    }),
  );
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
  if (at !== der.length || r <= 0n || r >= N || s <= 0n || s >= N) bad();
  return { r, s };
}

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
    const point = pointFromSpki(await service.publicKey(keyId));
    const address = `0x${keccak256(point).slice(-40)}` as Address;
    return new KmsSigner(service, keyId, address);
  }

  async signTransaction(tx: TransactionSerializable): Promise<Hex> {
    const hash = keccak256(serializeTransaction(tx));
    const { r, s: raw } = parseDerSignature(
      await this.#service.signDigest(this.keyId, hexToBytes(hash)),
    );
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
