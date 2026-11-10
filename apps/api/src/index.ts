import { PROTOCOL_VERSION } from "@vcoa/core";

/** Health response body. Replaced by the Hono app in Phase 4. */
export function health(): { ok: true; protocol: number } {
  return { ok: true, protocol: PROTOCOL_VERSION };
}
