import { resolve } from "node:path";
import { defaultClientConditions, defaultServerConditions, type UserConfig } from "vite";

// Workspace packages export their TypeScript source under the "source" condition,
// so tests and dev servers use source directly and never need a build first.
export const shared = {
  resolve: { conditions: ["source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
} satisfies UserConfig;

/**
 * With VCOA_TEST_RESULTS set to a folder, as CI sets it for the validation pack (plan P10.6), a
 * package's tests also write each test's result there as JSON, beside the usual output. The pack's
 * traceability matrix reads them (scripts/validation-pack.ts).
 */
export function results(name: string): {
  reporters?: (string | [string, { outputFile: string }])[];
} {
  const dir = process.env["VCOA_TEST_RESULTS"];
  if (!dir) return {};
  const file = `vitest-${name.replace(/^@/, "").replace(/\//g, "-")}.json`;
  return { reporters: ["default", ["json", { outputFile: resolve(dir, file) }]] };
}
