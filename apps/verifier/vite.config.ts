import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { shared } from "../../vitest.shared.ts";

export default defineConfig({
  ...shared,
  plugins: [react()],
  test: { name: "@vcoa/verifier" },
});
