// The load (plan P8.9): records arrive at random, at a steady average rate (a Poisson process), as
// they would from a lab's staff and its LIMS. Each arrival is one record: a new sample's intake,
// or the COA for a sample whose intake was recorded at least `coaDelaySeconds` earlier. So
// intakes and COAs come in equal numbers once the run is under way, and a COA's intake is always
// on the chain before it, as at a real lab where results take days.
import { ApiError, type LabApi } from "./api.ts";
import type { RunConfig, SoakEvent, Step } from "./events.ts";
import { coaDraft, intakeBody, pdfBytes, sha256Hex } from "./sample.ts";
import { nextGapMs, rng } from "./stats.ts";

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface Sink {
  readonly events: readonly SoakEvent[];
  emit(e: SoakEvent): void;
}

export interface DriverOptions {
  api: LabApi;
  log: Sink;
  run: string;
  config: RunConfig;
  endsAtMs: number;
  /** Requests in flight at once (default 8). Arrivals that find it full wait, and lag. */
  concurrency?: number;
  pdfKb?: number;
  clock?: Clock;
  stopped?: () => boolean;
}

interface Waiting {
  sample: number;
  intakeId: string;
  createdMs: number;
}

const iso = (ms: number) => new Date(ms).toISOString();

export class Driver {
  readonly #o: DriverOptions;
  readonly #clock: Clock;
  #next = 0;
  /** Intakes still waiting for their COA, oldest first. */
  readonly #waiting: Waiting[] = [];
  #seed: number;

  constructor(o: DriverOptions) {
    this.#o = o;
    this.#clock = o.clock ?? realClock;
    this.#seed = o.config.seed;
    // Resume: carry on from the log. A sample whose COA was made or refused needs nothing more.
    const done = new Set<number>();
    const intakes: Waiting[] = [];
    let resumes = 0;
    for (const e of o.log.events) {
      if (e.type === "intake") {
        intakes.push({ sample: e.sample, intakeId: e.intakeId, createdMs: Date.parse(e.at) });
      }
      if (e.type === "coa") done.add(e.sample);
      if (e.type === "api-error" && e.final && e.step !== "intake") done.add(e.sample);
      if (e.type === "intake" || e.type === "coa" || e.type === "api-error")
        this.#next = Math.max(this.#next, e.sample + 1);
      if (e.type === "resume") resumes++;
    }
    this.#waiting.push(...intakes.filter((w) => !done.has(w.sample)));
    // A resumed run draws a fresh, still reproducible, sequence of arrivals.
    this.#seed = (this.#seed + resumes * 7919) >>> 0;
  }

  /** Arrivals until `endsAtMs`, then wait for the requests still in flight. */
  async run(): Promise<void> {
    const { config } = this.#o;
    const perSecond = (config.recordsPerDay / 86_400) * config.speed;
    const random = rng(this.#seed);
    const limit = this.#o.concurrency ?? 8;
    const inflight = new Set<Promise<void>>();
    let due = this.#clock.now();
    for (;;) {
      due += nextGapMs(random, perSecond);
      if (due >= this.#o.endsAtMs || this.#o.stopped?.()) break;
      const wait = due - this.#clock.now();
      if (wait > 0) await this.#clock.sleep(wait);
      while (inflight.size >= limit) await Promise.race(inflight);
      const p: Promise<void> = this.#arrival(due).finally(() => inflight.delete(p));
      inflight.add(p);
    }
    await Promise.all(inflight);
  }

  async #arrival(dueMs: number): Promise<void> {
    const { config } = this.#o;
    const cutoff = this.#clock.now() - (config.coaDelaySeconds * 1000) / config.speed;
    const head = this.#waiting[0];
    if (head !== undefined && head.createdMs <= cutoff) {
      this.#waiting.shift();
      await this.#coa(head, dueMs);
    } else {
      await this.#intake(dueMs);
    }
  }

  #retry(step: Step, sample: number) {
    return (_path: string, status: number | null, message: string) =>
      this.#o.log.emit({
        type: "api-error",
        at: iso(this.#clock.now()),
        step,
        sample,
        status,
        message,
        final: false,
      });
  }

  #failed(step: Step, sample: number, e: unknown) {
    if (!(e instanceof ApiError)) throw e;
    this.#o.log.emit({
      type: "api-error",
      at: iso(this.#clock.now()),
      step,
      sample,
      status: e.status,
      message: e.message,
      final: true,
    });
  }

  async #intake(dueMs: number): Promise<void> {
    const { api, run, log } = this.#o;
    const n = this.#next++;
    const requested = this.#clock.now();
    try {
      const r = await api.post(
        "/api/v1/intakes",
        intakeBody(run, n, requested),
        `soak-${run}-${n}-intake`,
        this.#retry("intake", n),
      );
      const at = this.#clock.now();
      log.emit({
        type: "intake",
        at: iso(at),
        sample: n,
        intakeId: r.intakeId,
        recordHash: r.recordHash,
        scheduledAt: iso(dueMs),
        requestedAt: iso(requested),
      });
      this.#waiting.push({ sample: n, intakeId: r.intakeId, createdMs: at });
    } catch (e) {
      this.#failed("intake", n, e);
    }
  }

  async #coa(w: Waiting, dueMs: number): Promise<void> {
    const { api, run, log } = this.#o;
    const n = w.sample;
    const idem = (step: string) => `soak-${run}-${n}-${step}`;
    let step: Step = "coa-create";
    try {
      const file = pdfBytes(run, n, this.#o.pdfKb);
      const form = new FormData();
      form.set("draft", JSON.stringify(coaDraft(run, n, this.#clock.now())));
      form.set(
        "file",
        new File([file as Uint8Array<ArrayBuffer>], `SOAK-${n}.pdf`, { type: "application/pdf" }),
      );
      form.set("sha256", await sha256Hex(file));
      form.set("intakeId", w.intakeId);
      const created = await api.post("/api/v1/coas", form, idem("create"), this.#retry(step, n));
      const coaId: string = created.coaId;
      step = "coa-submit";
      await api.post(`/api/v1/coas/${coaId}/submit`, {}, idem("submit"), this.#retry(step, n));
      step = "coa-approve";
      const requested = this.#clock.now();
      const approved = await api.post(
        `/api/v1/coas/${coaId}/approve`,
        {},
        idem("approve"),
        this.#retry(step, n),
      );
      log.emit({
        type: "coa",
        at: iso(this.#clock.now()),
        sample: n,
        coaId,
        intakeId: w.intakeId,
        recordHash: approved.recordHash,
        scheduledAt: iso(dueMs),
        requestedAt: iso(requested),
      });
    } catch (e) {
      this.#failed(step, n, e);
    }
  }
}
