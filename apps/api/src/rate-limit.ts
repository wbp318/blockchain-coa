// A fixed-window request limit per client, for the public endpoints and sign-in (spec 9.2; threat
// T16). Two stores, one interface:
//   - in memory (the default): each API instance counts on its own, so with several instances the
//     effective limit is the sum, which slows guessing down but is looser than it reads;
//   - in the database (`RATE_LIMIT_STORE=database`): every instance counts in one table, so the
//     limit is the limit however many instances run. It costs one write per counted request, and
//     the key is stored only as a hash, so the table holds no email or IP address.
import { createHash } from "node:crypto";
import { type Database, rateLimits } from "@vcoa/db";
import { eq, lt, sql } from "drizzle-orm";

/** A limit on a named kind of key. Both methods may be asynchronous: await them. */
export interface Limiter {
  /** Count a request; undefined if allowed, else the seconds until the window resets. */
  hit(key: string): Promise<number | undefined> | number | undefined;
  /** Seconds until the window resets if the key has used its limit, without counting. */
  blocked(key: string): Promise<number | undefined> | number | undefined;
}

export type RateLimitStore = "memory" | "database";

export class RateLimiter implements Limiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #now: () => Date;
  readonly #windows = new Map<string, { start: number; count: number }>();

  constructor(max: number, windowSeconds: number, now: () => Date) {
    this.#max = max;
    this.#windowMs = windowSeconds * 1000;
    this.#now = now;
  }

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

/** The same limit counted in the database, so every API instance shares it. */
export class DatabaseRateLimiter implements Limiter {
  readonly #db: Database;
  readonly #name: string;
  readonly #max: number;
  readonly #windowMs: number;
  readonly #now: () => Date;
  #sinceSweep = 0;

  /** `name` keeps limiters that count the same key (an address, say) apart. */
  constructor(db: Database, name: string, max: number, windowSeconds: number, now: () => Date) {
    this.#db = db;
    this.#name = name;
    this.#max = max;
    this.#windowMs = windowSeconds * 1000;
    this.#now = now;
  }

  #keyOf(key: string): string {
    return createHash("sha256").update(`${this.#name}\n${key}`).digest("hex");
  }

  #wait(start: Date, t: number): number {
    return Math.max(1, Math.ceil((start.getTime() + this.#windowMs - t) / 1000));
  }

  async hit(key: string): Promise<number | undefined> {
    const now = this.#now();
    const t = now.getTime();
    const expired = new Date(t - this.#windowMs);
    // One statement, so two instances counting the same key at once both count: a new window
    // starts when the old one has ended, else the count goes up.
    const over = sql`${rateLimits.windowStart} <= ${expired}`;
    const [row] = await this.#db.asSystem((tx) =>
      tx
        .insert(rateLimits)
        .values({ key: this.#keyOf(key), windowStart: now, count: 1 })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            windowStart: sql`case when ${over} then ${now} else ${rateLimits.windowStart} end`,
            count: sql`case when ${over} then 1 else ${rateLimits.count} + 1 end`,
          },
        })
        .returning({ windowStart: rateLimits.windowStart, count: rateLimits.count }),
    );
    // Expired rows are removed now and then, so the table stays the size of the active windows.
    if (++this.#sinceSweep >= 1000) {
      this.#sinceSweep = 0;
      await this.#db
        .asSystem((tx) => tx.delete(rateLimits).where(lt(rateLimits.windowStart, expired)))
        .catch(() => undefined);
    }
    if (row === undefined || row.count <= this.#max) return undefined;
    return this.#wait(row.windowStart, t);
  }

  async blocked(key: string): Promise<number | undefined> {
    const t = this.#now().getTime();
    const [row] = await this.#db.asSystem((tx) =>
      tx
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.key, this.#keyOf(key))),
    );
    if (row === undefined || t - row.windowStart.getTime() >= this.#windowMs) return undefined;
    return row.count < this.#max ? undefined : this.#wait(row.windowStart, t);
  }
}

/** RATE_LIMIT_STORE: `memory` (the default) or `database`; anything else is a mistake to fix. */
export function rateLimitStoreFromEnv(env: Record<string, string | undefined>): RateLimitStore {
  const v = env["RATE_LIMIT_STORE"];
  if (v === undefined || v === "" || v === "memory") return "memory";
  if (v === "database") return "database";
  throw new Error(`RATE_LIMIT_STORE: "memory" or "database", not "${v}"`);
}

/** The limiter the configuration asks for. */
export function makeLimiter(
  store: RateLimitStore,
  db: Database,
  name: string,
  max: number,
  windowSeconds: number,
  now: () => Date,
): Limiter {
  return store === "database"
    ? new DatabaseRateLimiter(db, name, max, windowSeconds, now)
    : new RateLimiter(max, windowSeconds, now);
}
