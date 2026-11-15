// Small statistics for the soak report.

/** Nearest-rank percentile (p in 0..100) of the values; undefined when there are none. */
export function percentile(values: readonly number[], p: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

export function mean(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

export interface Summary {
  n: number;
  mean?: number;
  p50?: number;
  p95?: number;
  p99?: number;
  max?: number;
}

export function summary(values: readonly number[]): Summary {
  const out: Summary = { n: values.length };
  const m = mean(values);
  if (m === undefined) return out;
  out.mean = m;
  out.p50 = percentile(values, 50) as number;
  out.p95 = percentile(values, 95) as number;
  out.p99 = percentile(values, 99) as number;
  out.max = Math.max(...values);
  return out;
}

/** A seeded generator (mulberry32), so a schedule can be replayed. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The gap to the next arrival of a Poisson process with `perSecond` arrivals a second, in ms. */
export function nextGapMs(random: () => number, perSecond: number): number {
  return (-Math.log(1 - random()) / perSecond) * 1000;
}
