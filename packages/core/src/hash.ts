// Hashing, spec section 6.1. SHA-256 is the only hash a verifier computes.
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { canonicalBytes } from "./canonical-json.ts";
import { ProtocolError } from "./errors.ts";
import { type Hash, isHash } from "./scalars.ts";

export function sha256(bytes: Uint8Array): Uint8Array {
  return nobleSha256(bytes);
}

export function sha256Hex(bytes: Uint8Array): Hash {
  return bytesToHex(nobleSha256(bytes));
}

/** `recordHash = SHA-256(UTF-8(JCS(record)))`. Throws if the record is outside the 6.1 profile. */
export function recordHash(record: unknown): Hash {
  return sha256Hex(canonicalBytes(record));
}

export function bytesToHash(bytes: Uint8Array): Hash {
  if (bytes.length !== 32) {
    throw new ProtocolError("hash.length", `a hash is 32 bytes, got ${bytes.length}`);
  }
  return bytesToHex(bytes);
}

export function hashToBytes(hash: Hash): Uint8Array {
  if (!isHash(hash)) throw new ProtocolError("hash.invalid", `not a Hash: ${hash}`);
  return hexToBytes(hash);
}
