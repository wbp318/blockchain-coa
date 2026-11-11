import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { shared } from "../../vitest.shared.ts";

export default defineConfig({
  ...shared,
  plugins: [react()],
  // Development: the API (and its session cookie) through this server, so the console and the API
  // share an origin as they do when deployed. VCOA_API defaults to the console host that
  // `pnpm present` runs, which has a lab, a chain, and a worker behind it.
  server: {
    proxy: { "/api": { target: process.env["VCOA_API"] ?? "http://localhost:8801" } },
  },
  test: { name: "@vcoa/console" },
});
