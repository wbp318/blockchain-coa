// A fixed-window request limit per client, for the public endpoints (spec 9.2; threat T16). It is
// in memory, so each API instance counts on its own; with several instances behind a balancer the
// effective limit is the sum, which is acceptable for slowing down guessing. A shared store can
// replace it when deployments need one.
export class RateLimiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #now: () => Date;
  readonly #windows = new Map<string, { start: number; count: number }>();

  constructor(max: number, windowSeconds: number, now: () => Date) {
    this.#max = max;
    this.#windowMs = windowSeconds * 1000;
    this.#now = now;
  }

  /** Count a request; undefined if allowed, else the seconds until the window resets. */
  hit(key: string): number | undefined {
    const t = this.#now().getTime();
    if (this.#windows.size > 10_000) this.#sweep(t);
    let w = this.#windows.get(key);
    if (w === undefined || t - w.start >= this.#windowMs) {
      w = { start: t, count: 0 };
      this.#windows.set(key, w);
    }
    w.count++;
    if (w.count <= this.#max) return undefined;
    return Math.max(1, Math.ceil((w.start + this.#windowMs - t) / 1000));
  }

  /** Seconds until the window resets if the key has used its limit, without counting. */
  blocked(key: string): number | undefined {
    const t = this.#now().getTime();
    const w = this.#windows.get(key);
    if (w === undefined || t - w.start >= this.#windowMs || w.count < this.#max) return undefined;
    return Math.max(1, Math.ceil((w.start + this.#windowMs - t) / 1000));
  }

  #sweep(t: number): void {
    for (const [k, w] of this.#windows) if (t - w.start >= this.#windowMs) this.#windows.delete(k);
  }
}
