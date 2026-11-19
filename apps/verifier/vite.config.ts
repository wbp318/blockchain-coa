import { defineConfig } from "vitest/config";
import { results, shared } from "../../vitest.shared.ts";
import { sri } from "./tooling/sri.ts";

// The source is written against React's API and types; the page ships Preact, which runs the same
// code at a fraction of the size, so the verdict reaches a phone sooner (plan P5.8).
const preact = [
  { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
  { find: /^react-dom\/server$/, replacement: "preact/compat/server" },
  { find: /^react-dom$/, replacement: "preact/compat" },
  { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
  { find: /^react\/jsx-dev-runtime$/, replacement: "preact/jsx-dev-runtime" },
  { find: /^react$/, replacement: "preact/compat" },
];

export default defineConfig({
  ...shared,
  resolve: { ...shared.resolve, alias: preact },
  plugins: [sri()],
  test: { name: "@vcoa/verifier", ...results("@vcoa/verifier") },
});
