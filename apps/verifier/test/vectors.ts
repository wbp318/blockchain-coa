// The protocol's verdict vectors (packages/core/test-vectors/verdicts) as browser environments: the
// lab's server answers from the vector's bundle and documents, the chain replays its logs.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type ChainAccess, ReplayChain, type Verdict } from "@vcoa/core";
import type { Env } from "../src/verify.ts";

const dir = fileURLToPath(
  new URL("../../../packages/core/test-vectors/verdicts/", import.meta.url),
);

export interface Vector {
  name: string;
  now: number;
  trust: {
    issuer: { chainId: number; registry: string; issuerId: number };
    resolvedFromDomain?: boolean;
  };
  chain: { finalizedTimestamp: number; registries: Record<string, unknown[]> } | null;
  documents: Record<string, string>;
  input: {
    mode: "link" | "bundle" | "file";
    id?: string;
    baseUrl?: string;
    bundle?: unknown;
    fileHex?: string;
  };
  expected: { verdict: Verdict };
}

export const vectors: Vector[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({
    name: f.replace(/\.json$/, ""),
    ...JSON.parse(readFileSync(`${dir}${f}`, "utf8")),
  }));

export const BASE = "https://verify.examplelab.com";

export const hex = (h: string) =>
  Uint8Array.from(h.match(/../g) ?? [], (b) => Number.parseInt(b, 16));

export interface Served {
  env: Env;
  /** Every URL fetched, in order. */
  fetched: string[];
}

/** An environment for a vector. `apiDown` makes the lab's server unreachable. */
export function envFor(v: Vector, opts: { apiDown?: boolean } = {}): Served {
  const fetched: string[] = [];
  const enc = new TextEncoder();
  const bundle = v.input.bundle;
  const recordHash = (bundle as { recordHash?: string } | undefined)?.recordHash;
  const chain: ChainAccess =
    v.chain === null
      ? ({
          snapshot: () => Promise.reject(new Error("no endpoint answered")),
        } as unknown as ChainAccess)
      : (new ReplayChain(v.chain.registries as never, {
          finalizedTimestamp: v.chain.finalizedTimestamp,
        }) as unknown as ChainAccess);
  const env: Env = {
    config: {
      rpc: { [String(v.trust.issuer.chainId)]: ["https://rpc.invalid"] },
      allowSingleRpc: true,
      // A vector whose issuer is resolved from its domain runs unpinned, as the verifier does
      // when it is not deployed for one lab.
      ...(v.trust.resolvedFromDomain ? {} : { pin: v.trust.issuer }),
    },
    base: BASE,
    fetchBytes: async (url) => {
      fetched.push(url);
      if (opts.apiDown) throw new Error("the lab's server is down");
      const doc = v.documents[url];
      if (doc !== undefined) return { status: 200, bytes: enc.encode(doc) };
      if (bundle !== undefined && v.input.id && url === `${BASE}/public/v1/coas/${v.input.id}`) {
        return { status: 200, bytes: enc.encode(JSON.stringify(bundle)) };
      }
      if (
        bundle !== undefined &&
        recordHash &&
        url === `${BASE}/public/v1/coas/by-record/${recordHash}`
      ) {
        return { status: 200, bytes: enc.encode(JSON.stringify(bundle)) };
      }
      return { status: 404, bytes: new Uint8Array() };
    },
    chain: () => chain,
    now: () => v.now,
  };
  return { env, fetched };
}
