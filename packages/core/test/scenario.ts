// A verification scenario as stored in test-vectors/verdicts/: everything another
// implementation needs to reproduce the verdict without a live chain. The registry logs are
// replayed (8.5) to answer chain reads; `chain: null` means the chain cannot be read.
import { hexToBytes } from "@noble/hashes/utils.js";
import {
  type HistoryEntry,
  type Log,
  type RecordStatus,
  ReplayChain,
  type TrustConfig,
  utf8Encode,
  type Verdict,
  type VerificationResult,
  type VerifyInput,
  verify,
} from "../src/index.ts";

export interface Scenario {
  description: string;
  /** Current time, Unix seconds. */
  now: number;
  trust: TrustConfig;
  /** Every registry's logs, keyed `${chainId}:${registry}`, or null when unreadable. */
  chain: { finalizedTimestamp: number; registries: Record<string, Log[]> } | null;
  /** URL to response body, for the binding check. */
  documents: Record<string, string>;
  input:
    | { mode: "link"; id: string; baseUrl: string; bundle: unknown; fileHex?: string }
    | { mode: "bundle"; bundle: unknown; fileHex?: string }
    | { mode: "file"; fileHex: string };
  expected: {
    verdict: Verdict;
    /** Check id to outcome, core and extended together. */
    checks: Record<string, string>;
    recordHash?: string;
    status?: RecordStatus;
    history?: HistoryEntry[];
  };
}

export async function runScenario(s: Scenario): Promise<VerificationResult> {
  const chain =
    s.chain === null
      ? { snapshot: async () => Promise.reject(new Error("no endpoint answered")) }
      : new ReplayChain(s.chain.registries, { finalizedTimestamp: s.chain.finalizedTimestamp });
  const { fileHex, ...rest } = s.input as { fileHex?: string };
  const input = (
    fileHex === undefined ? rest : { ...rest, file: hexToBytes(fileHex) }
  ) as VerifyInput;
  return verify(input, s.trust, {
    chain,
    now: () => s.now,
    fetchDocument: async (url) => {
      const body = s.documents[url];
      if (body === undefined) throw new Error(`404 ${url}`);
      return utf8Encode(body);
    },
  });
}
