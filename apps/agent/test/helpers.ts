// The agent against the real API, in memory: requests to https://lab.test go to the API's app, and
// a switch makes the network fail, or lose the answer after the API has acted.
import { mkdtempSync } from "node:fs";
import { readdir, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Env, keyClient, makeEnv } from "../../api/test/helpers.ts";
import { AgentApi } from "../src/api.ts";
import type { Log } from "../src/log.ts";

export const BASE = "https://lab.test";

export interface Lab {
  env: Env;
  /** The test clock as milliseconds, shared by the API and the agent. */
  now: () => number;
  key: (scopes: string[]) => Promise<string>;
  fetch: typeof fetch;
  /** "down": every request fails; "lose": the API acts, then the answer is lost. */
  network: "up" | "down" | "lose";
  api: (key: string) => AgentApi;
  logs: string[];
  log: Log;
}

export async function lab(): Promise<Lab> {
  const env = await makeEnv();
  const logs: string[] = [];
  const l: Lab = {
    env,
    now: () => env.clock.t,
    key: async (scopes) => (await keyClient(env, scopes)).bearer as string,
    network: "up",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (l.network === "down") throw new TypeError("fetch failed: connect ECONNREFUSED");
      const r = await env.app.request(String(input), init);
      if (l.network === "lose") {
        await r.arrayBuffer();
        throw new TypeError("fetch failed: socket hang up");
      }
      return r;
    }) as typeof fetch,
    api: (key) =>
      new AgentApi({ base: BASE, key, fetch: l.fetch, sleep: async () => {}, attempts: 2 }),
    logs,
    log: (level, message, fields) =>
      logs.push(`${level} ${message} ${JSON.stringify(fields ?? {})}`),
  };
  return l;
}

export const tempDir = (tag: string) => mkdtempSync(join(tmpdir(), `vcoa-agent-${tag}-`));

/** Set the modification time of `path` and of everything under it, folders included. */
export async function age(path: string, ms: number): Promise<void> {
  const s = await stat(path);
  if (s.isDirectory()) {
    for (const e of await readdir(path)) await age(join(path, e), ms);
  }
  await utimes(path, ms / 1000, ms / 1000);
}
