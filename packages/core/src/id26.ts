// Id26, spec section 6.1: 128 random bits as 26 characters of Crockford Base32.
import { randomBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { ProtocolError } from "./errors.ts";

export type Id26 = string;

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Canonical form: leading 0-7 because 26 x 5 = 130 bits and the top two are zero. */
export const ID26_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export const isId26 = (v: string): boolean => ID26_RE.test(v);

export function bytesToId26(bytes: Uint8Array): Id26 {
  if (bytes.length !== 16) {
    throw new ProtocolError("id26.length", `Id26 encodes 16 bytes, got ${bytes.length}`);
  }
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  for (let i = 0; i < 26; i++) {
    out = ALPHABET[Number(n & 31n)] + out;
    n >>= 5n;
  }
  return out;
}

export function id26ToBytes(id: Id26): Uint8Array {
  const canonical = parseId26(id);
  let n = 0n;
  for (const c of canonical) n = (n << 5n) | BigInt(ALPHABET.indexOf(c));
  const out = new Uint8Array(16);
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

export function generateId26(): Id26 {
  return bytesToId26(randomBytes(16));
}

/**
 * The canonical form of an Id26, or undefined if it is not one.
 * Accepts lowercase and maps I and L to 1 and O to 0. Nothing else is stripped or mapped.
 */
export function normalizeId26(v: string): Id26 | undefined {
  // ASCII only: some non-ASCII letters uppercase to ASCII ones (U+0131 to I, U+017F to S).
  if (!/^[!-~]*$/.test(v)) return undefined;
  const mapped = v.toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
  return isId26(mapped) ? mapped : undefined;
}

export function parseId26(v: string): Id26 {
  const id = normalizeId26(v);
  if (id === undefined) throw new ProtocolError("id26.invalid", `not an Id26: ${v}`);
  return id;
}

/** Schema for an Id26 in a record: canonical form only. */
export const Id26Schema = z.string().regex(ID26_RE, "expected a canonical Id26");
