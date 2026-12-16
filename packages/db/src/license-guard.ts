// Owner authorization gate for the server processes (API, worker, gateway).
// This is a deterrent and a clear statement of terms, not a security control: the source is
// readable, so anyone can delete this check. Removing it does not grant any permission. See
// LICENSE and NOTICE.md: nobody may run this software without the Owner's signed written
// agreement. The check only reads an environment variable. It sends nothing anywhere and
// changes nothing on disk.
import { createHash, timingSafeEqual } from "node:crypto";

// SHA-256 of the Owner's token. The token itself is held only by the Owner.
const OWNER_TOKEN_SHA256 = "13e005490585668c45a824ddeac4dad2953586c98b7d3227b8b4ed99f675f5b3";

export const LICENSE_REFUSAL = [
  "Verified COA: this software is PROPRIETARY and is not licensed to you.",
  "It will not start without the Owner's authorization (see LICENSE and NOTICE.md).",
  "If you have a signed agreement with the Owner, set VCOA_OWNER_TOKEN as that agreement says.",
].join("\n");

/** True when VCOA_OWNER_TOKEN hashes to the Owner's token. */
export function isOwnerAuthorized(env: NodeJS.ProcessEnv = process.env): boolean {
  const have = createHash("sha256")
    .update(env["VCOA_OWNER_TOKEN"] ?? "")
    .digest();
  return timingSafeEqual(have, Buffer.from(OWNER_TOKEN_SHA256, "hex"));
}

/** Call first in a process's main.ts: prints the refusal and exits (code 78) when not authorized. */
export function requireOwnerAuthorization(env: NodeJS.ProcessEnv = process.env): void {
  if (isOwnerAuthorized(env)) return;
  console.error(LICENSE_REFUSAL);
  process.exit(78);
}
