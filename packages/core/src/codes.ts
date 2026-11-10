// On-chain code tables (spec 7.2).
import { ProtocolError } from "./errors.ts";
import { KIND } from "./registry.ts";
import type { Purpose } from "./schemas.ts";

/** Purpose codes (uint8): 0 unspecified, 1 compliance, 2 R&D, 3 retest, 4 QA, 5 regulatory, 255 other. */
export const PURPOSE_CODES: Readonly<Record<Purpose, number>> = {
  compliance: 1,
  rnd: 2,
  retest: 3,
  qa: 4,
  regulatory: 5,
  other: 255,
};

export function purposeCode(purpose: Purpose): number {
  return PURPOSE_CODES[purpose];
}

/** The purpose for an on-chain code, or undefined for 0 (unspecified) and unknown codes. */
export function purposeFromCode(code: number): Purpose | undefined {
  return (Object.keys(PURPOSE_CODES) as Purpose[]).find((p) => PURPOSE_CODES[p] === code);
}

/** Revocation reason codes (7.2). */
export const REVOCATION_REASONS: Readonly<Record<number, string>> = {
  1: "issued-in-error",
  2: "sample-or-data-invalid",
  3: "regulator-directed",
  4: "duplicate",
  5: "key-compromise-cleanup",
  255: "other",
};

export function revocationReason(code: number): string {
  const r = REVOCATION_REASONS[code];
  if (r === undefined) throw new ProtocolError("code.revocation", `unknown reason code ${code}`);
  return r;
}

/** The name of an on-chain Kind code, or undefined if it is not one. */
export function kindName(code: number): keyof typeof KIND | undefined {
  return (Object.keys(KIND) as (keyof typeof KIND)[]).find((k) => KIND[k] === code);
}
