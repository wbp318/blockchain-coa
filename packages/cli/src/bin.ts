#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { runCli } from "./run.ts";

const code = await runCli(process.argv.slice(2), {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  readFile: async (path) => new Uint8Array(await readFile(path)),
  env: process.env,
  fetch: async (url) => {
    const r = await fetch(url, { redirect: "error" });
    return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  },
});
process.exitCode = code;
