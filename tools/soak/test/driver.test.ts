// The driver against a stand-in for the lab's API, on a simulated clock: the rate it keeps, the mix
// of intakes and COAs, the delay before a COA, retries that never act twice, refusals, and resuming.
import { describe, expect, test } from "vitest";
import { LabApi } from "../src/api.ts";
import { type Clock, Driver } from "../src/driver.ts";
import type { RunConfig, SoakEvent } from "../src/events.ts";

class FakeClock implements Clock {
  t = Date.parse("2026-11-15T00:00:00Z");
  now = () => this.t;
  sleep = async (ms: number) => {
    this.t += ms;
  };
}

/** The lab's API, enough of it: answers by Idempotency-Key, so a repeat gets the first answer. */
class FakeLab {
  readonly answers = new Map<string, unknown>();
  readonly made: { kind: string; key: string }[] = [];
  /** Fail the next n requests to this path suffix with this status. */
  readonly faults: { suffix: string; status: number; times: number }[] = [];
  #n = 0;

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const key = new Headers(init?.headers).get("idempotency-key") ?? "";
    const fault = this.faults.find((f) => url.pathname.endsWith(f.suffix) && f.times > 0);
    if (fault) {
      fault.times--;
      return Response.json(
        { title: "Injected", detail: String(fault.status) },
        { status: fault.status },
      );
    }
    if (this.answers.has(key)) return Response.json(this.answers.get(key));
    let answer: unknown;
    const n = ++this.#n;
    const p = url.pathname;
    if (p === "/api/v1/intakes") answer = { intakeId: `I${n}`, recordHash: `i${n}` };
    else if (p === "/api/v1/coas") answer = { coaId: `C${n}` };
    else if (p.endsWith("/submit")) answer = { state: "submitted" };
    else if (p.endsWith("/approve")) answer = { recordHash: `c${n}` };
    else return Response.json({ title: "Not found" }, { status: 404 });
    this.made.push({ kind: p.split("/").pop() as string, key });
    this.answers.set(key, answer);
    return Response.json(answer);
  };
}

const config = (over: Partial<RunConfig> = {}): RunConfig => ({
  recordsPerDay: 10_000,
  speed: 1,
  coaDelaySeconds: 600,
  hours: 24,
  seed: 1,
  ethUsd: 2130,
  ...over,
});

function setup(cfg = config()) {
  const clock = new FakeClock();
  const lab = new FakeLab();
  const events: SoakEvent[] = [];
  const log = { events, emit: (e: SoakEvent) => void events.push(e) };
  const api = new LabApi({
    base: "http://lab.test",
    key: "k",
    fetch: lab.fetch,
    sleep: clock.sleep,
  });
  const driver = (endsAtMs: number) =>
    new Driver({ api, log, run: "r1", config: cfg, endsAtMs, clock });
  return { clock, lab, events, log, driver };
}

const of = <T extends SoakEvent["type"]>(events: SoakEvent[], type: T) =>
  events.filter((e): e is Extract<SoakEvent, { type: T }> => e.type === type);

describe("the driver", () => {
  test("keeps the rate, mixes intakes and COAs evenly, and waits the delay before each COA", async () => {
    const { clock, events, driver } = setup();
    const start = clock.t;
    await driver(start + 86_400_000).run();
    const intakes = of(events, "intake");
    const coas = of(events, "coa");
    const total = intakes.length + coas.length;
    // A Poisson count of mean 10,000 has a standard deviation of 100.
    expect(total).toBeGreaterThan(9_600);
    expect(total).toBeLessThan(10_400);
    // The intakes still waiting at the end are those of the last ten minutes, about 35.
    expect(intakes.length - coas.length).toBeGreaterThanOrEqual(0);
    expect(intakes.length - coas.length).toBeLessThan(100);
    const madeAt = new Map(intakes.map((i) => [i.intakeId, Date.parse(i.at)]));
    for (const c of coas) {
      expect(Date.parse(c.requestedAt) - (madeAt.get(c.intakeId) as number)).toBeGreaterThanOrEqual(
        600_000,
      );
    }
    // One COA per intake at most, and every sample number used once.
    expect(new Set(coas.map((c) => c.intakeId)).size).toBe(coas.length);
    expect(new Set(intakes.map((i) => i.sample)).size).toBe(intakes.length);
    expect(of(events, "api-error")).toEqual([]);
  });

  test("the same seed gives the same schedule", async () => {
    const a = setup();
    const b = setup();
    await a.driver(a.clock.t + 3_600_000).run();
    await b.driver(b.clock.t + 3_600_000).run();
    expect(a.events.map((e) => (e.type === "intake" ? e.scheduledAt : e.type))).toEqual(
      b.events.map((e) => (e.type === "intake" ? e.scheduledAt : e.type)),
    );
  });

  test("a retried request acts once; a refused one is given up and not tried again", async () => {
    const { clock, lab, events, driver } = setup();
    lab.faults.push({ suffix: "/intakes", status: 503, times: 2 });
    lab.faults.push({ suffix: "/approve", status: 422, times: 1 });
    await driver(clock.t + 3 * 3_600_000).run();
    const errors = of(events, "api-error");
    expect(errors.filter((e) => e.step === "intake" && !e.final)).toHaveLength(2);
    const refused = errors.filter((e) => e.final);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ step: "coa-approve", status: 422 });
    // Each made thing was made once: no Idempotency-Key acted twice.
    expect(new Set(lab.made.map((m) => m.key)).size).toBe(lab.made.length);
    const refusedSample = refused[0]?.sample;
    expect(of(events, "coa").some((c) => c.sample === refusedSample)).toBe(false);
  });

  test("resumes from the log: new sample numbers, and the waiting intakes get their COAs", async () => {
    const { clock, events, driver, log } = setup();
    const end = clock.t + 2 * 3_600_000;
    await driver(clock.t + 3_600_000).run();
    const before = of(events, "intake").length;
    const waiting = of(events, "intake").filter(
      (i) => !of(events, "coa").some((c) => c.intakeId === i.intakeId),
    );
    expect(waiting.length).toBeGreaterThan(0);
    log.emit({ type: "resume", at: new Date(clock.t).toISOString() });
    await driver(end).run();
    const samples = [...of(events, "intake").map((i) => i.sample)];
    expect(new Set(samples).size).toBe(samples.length);
    expect(of(events, "intake").length).toBeGreaterThan(before);
    for (const w of waiting) {
      expect(of(events, "coa").some((c) => c.intakeId === w.intakeId)).toBe(true);
    }
  });
});
