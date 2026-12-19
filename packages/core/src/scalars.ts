// Scalar formats, spec section 6.1.
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { ProtocolError } from "./errors.ts";

export type Hash = string;
export type Address = string;
export type Decimal = string;
export type Timestamp = string;
export type IsoDate = string;
export type Nonce = string;
export type Jurisdiction = string;

export const HASH_RE = /^[0-9a-f]{64}$/;
export const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
export const DECIMAL_RE = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
export const NONCE_RE = /^[0-9a-f]{32}$/;
/** ISO 3166-1 alpha-2, or ISO 3166-2 (country, hyphen, 1 to 3 alphanumerics). */
export const JURISDICTION_RE = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;
/** A BCP 47 language tag, in the shapes a report uses: `es`, `en-US`, `zh-Hans-CN` (6.2.1). */
export const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

export const TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
export const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Largest Timestamp: 9999-12-31T23:59:59Z. */
const MAX_SECONDS = 253402300799;

export const isHash = (v: string): boolean => HASH_RE.test(v);
export const isAddress = (v: string): boolean => ADDRESS_RE.test(v);
export const isDecimal = (v: string): boolean => DECIMAL_RE.test(v);
export const isNonce = (v: string): boolean => NONCE_RE.test(v);
export const isJurisdiction = (v: string): boolean => JURISDICTION_RE.test(v);

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeap(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function validYmd(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isDate(v: string): boolean {
  const m = DATE_RE.exec(v);
  return m !== null && validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function isTimestamp(v: string): boolean {
  const m = TIMESTAMP_RE.exec(v);
  if (m === null) return false;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return validYmd(y, mo, d) && h <= 23 && mi <= 59 && s <= 59;
}

export function parseTimestamp(v: string): Timestamp {
  if (!isTimestamp(v)) throw new ProtocolError("timestamp.invalid", `not a Timestamp: ${v}`);
  return v;
}

/** Unix seconds for a Timestamp. Used to compare with block timestamps. */
export function timestampToSeconds(v: Timestamp): number {
  return Date.parse(parseTimestamp(v)) / 1000;
}

/** The Timestamp for a whole number of Unix seconds, 0 to 253402300799. */
export function timestampFromSeconds(seconds: number): Timestamp {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > MAX_SECONDS) {
    throw new ProtocolError("timestamp.range", `seconds out of range: ${seconds}`);
  }
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** 128 random bits from a cryptographically secure generator, as 32 lowercase hex. */
export function generateNonce(): Nonce {
  return bytesToHex(randomBytes(16));
}

export const HashSchema = z.string().regex(HASH_RE, "expected a Hash");
export const AddressSchema = z.string().regex(ADDRESS_RE, "expected a lowercase Address");
export const DecimalSchema = z.string().regex(DECIMAL_RE, "expected a Decimal");
export const NonceSchema = z.string().regex(NONCE_RE, "expected a Nonce");
export const LanguageSchema = z.string().max(35).regex(LANGUAGE_RE, "expected a language tag");
export const JurisdictionSchema = z.string().regex(JURISDICTION_RE, "expected a Jurisdiction");
export const TimestampSchema = z
  .string()
  .regex(TIMESTAMP_RE, "expected a Timestamp")
  .refine(isTimestamp, "expected a Timestamp");
export const DateSchema = z
  .string()
  .regex(DATE_RE, "expected a Date")
  .refine(isDate, "expected a Date");
