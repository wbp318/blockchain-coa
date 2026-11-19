// Where a user's TOTP secret is kept (spec 10.2; docs/security.md). The secret goes into the
// secret store, sealed with AES-256-GCM under SECRETS_MASTER_KEY in production, and the users row
// keeps only its reference, so a copy of the database alone gives no one a user's second factor.
// Rows written before kept the base32 secret itself: such a secret still verifies, and moves into
// the store the next time it does.
import { randomBytes } from "node:crypto";
import type { SecretStore } from "@vcoa/db";
import { base32Decode } from "./totp.ts";

const REF = /^(?:sealed|file|memory):/;

/** Whether a users row holds a reference into the secret store rather than the secret itself. */
export function isSecretRef(stored: string): boolean {
  return REF.test(stored);
}

/**
 * Put a new TOTP secret in the store, under a name of its own: enrolling again, before the first
 * secret is confirmed, makes another, since the store never overwrites.
 */
export function storeTotpSecret(
  secrets: SecretStore,
  userId: string,
  secret: Uint8Array,
): Promise<string> {
  const who = userId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 40);
  return secrets.put(`totp-${who}-${randomBytes(8).toString("hex")}`, secret);
}

/** The secret's bytes, from the store or, for a row written before, from the row itself. */
export async function totpKey(secrets: SecretStore, stored: string): Promise<Uint8Array> {
  return isSecretRef(stored) ? secrets.get(stored) : base32Decode(stored);
}
