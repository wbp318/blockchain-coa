import { defaultClientConditions, defaultServerConditions, type UserConfig } from "vite";

// Workspace packages export their TypeScript source under the "source" condition,
// so tests and dev servers use source directly and never need a build first.
export const shared = {
  resolve: { conditions: ["source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
} satisfies UserConfig;
