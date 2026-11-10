import { PROTOCOL_VERSION } from "@vcoa/core";

export const EXIT = { valid: 0 } as const;

/** Text printed by `coa-verify --version`. */
export function versionText(): string {
  return `coa-verify 0.0.0 (protocol v${PROTOCOL_VERSION})`;
}
