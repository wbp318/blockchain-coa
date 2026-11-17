// The soak test's event log (plan P8.9): one JSON object per line, appended as things happen, so a
// run that stops can resume and a report can be rebuilt from the file alone at any time.
import { appendFileSync, existsSync, readFileSync } from "node:fs";

/** Where the records go: the chain, the registry, and the lab's issuer on it. */
export interface ChainRef {
  chainId: number;
  registry: string;
  issuerId: number;
}

export interface RunConfig {
  /** Records (intakes and COAs) a day the driver aims for, before any speed-up. */
  recordsPerDay: number;
  /** Local mode compresses time: arrivals come this many times faster. 1 against a real chain. */
  speed: number;
  /** A COA is approved for an intake at least this long after the intake (simulated seconds). */
  coaDelaySeconds: number;
  hours: number;
  seed: number;
  /** ETH price in US dollars for the report, given by whoever runs it. */
  ethUsd: number;
}

export type Step = "intake" | "coa-create" | "coa-submit" | "coa-approve";

export type SoakEvent =
  | {
      type: "start";
      at: string;
      run: string;
      mode: "network" | "local";
      config: RunConfig;
      chain: ChainRef;
      /** The block the chain scan starts after. */
      fromBlock: number;
      endsAt: string;
    }
  | {
      type: "resume";
      at: string;
    }
  | {
      /** An intake recorded by the lab: one record queued for the chain. */
      type: "intake";
      at: string;
      sample: number;
      intakeId: string;
      recordHash: string;
      /** When the arrival was due, and when the request that queued it was sent. */
      scheduledAt: string;
      requestedAt: string;
    }
  | {
      /** A COA approved: one record queued for the chain. */
      type: "coa";
      at: string;
      sample: number;
      coaId: string;
      intakeId: string;
      recordHash: string;
      scheduledAt: string;
      requestedAt: string;
    }
  | {
      type: "api-error";
      at: string;
      step: Step;
      sample: number;
      status: number | null;
      message: string;
      /** Retries were exhausted or the answer was final: this record was not made. */
      final: boolean;
    }
  | {
      /** A transaction of the issuer's records, seen in a finalized block. */
      type: "tx";
      at: string;
      txHash: string;
      block: number;
      blockTime: string;
      from: string;
      gasUsed: string;
      effectiveGasPrice: string;
      /** The layer-1 data fee an OP Stack receipt reports; "0" on other chains. */
      l1Fee: string;
      /** Everything the sender paid, in wei. */
      fee: string;
      /** The record hashes it recorded for the issuer, in log order. */
      records: string[];
      /**
       * Each record's kind (spec 7.2), in the same order: 3 is an evidence root, the hourly
       * audit-log checkpoint's or an evidence batch's. Absent from logs written before P9.2.
       */
      kinds?: number[];
    }
  | {
      /** The chain scan has covered every block up to `toBlock`, which was final at `at`. */
      type: "scanned";
      at: string;
      toBlock: number;
    }
  | {
      /**
       * How far the chain's clock is from this computer's: the 90th percentile, over `samples`
       * readings, of the latest block's timestamp minus the time it was read. A block is never
       * read before it is made, so readings fall below the true offset by the block's age; the
       * high percentile is the readings of fresh blocks.
       */
      type: "clock";
      at: string;
      samples: number;
      offsetMs: number;
    }
  | {
      type: "balance";
      at: string;
      address: string;
      block: number;
      wei: string;
    }
  | {
      /** A seal recorded on the seal chain during the run (spec 8.5). */
      type: "seal";
      at: string;
      sealHash: string;
      chainId: number;
      txHash: string;
      block: number;
      blockTime: string;
      gasUsed: string;
      l1Fee: string;
      fee: string;
    }
  | {
      type: "stop";
      at: string;
      reason: string;
    };

export const EVENTS_FILE = "events.jsonl";

export function readEvents(path: string): SoakEvent[] {
  if (!existsSync(path)) return [];
  const out: SoakEvent[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      out.push(JSON.parse(line) as SoakEvent);
    } catch {
      // A line cut short by a crash is the only line that can be bad; it is the last one.
    }
  }
  return out;
}

export class EventLog {
  readonly path: string;
  readonly events: SoakEvent[];
  constructor(path: string) {
    this.path = path;
    this.events = readEvents(path);
  }
  emit(e: SoakEvent): void {
    this.events.push(e);
    appendFileSync(this.path, `${JSON.stringify(e)}\n`);
  }
}
