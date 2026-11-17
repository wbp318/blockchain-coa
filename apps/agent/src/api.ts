// The lab's API as the agent sees it (spec 9.2): a bearer API key, an Idempotency-Key on every
// write so a retry never acts twice, and a few quick retries for answers that may succeed later.
// The agent's own loop is the long retry: what still fails is left in place or spooled for the
// next pass, so the client gives up quickly.

/** Why a request failed, which decides what the agent does with it. */
export type Failure =
  /** The API refused the request itself (4xx): sending it again cannot help. */
  | "refused"
  /** The network, or the API for now (5xx, 429): try again on a later pass. */
  | "unavailable";

export class ApiError extends Error {
  readonly status: number | null;
  readonly failure: Failure;
  /** The problem document the API answered with, when it sent one (RFC 9457). */
  readonly problem: unknown;
  constructor(status: number | null, message: string, failure: Failure, problem?: unknown) {
    super(message);
    this.status = status;
    this.failure = failure;
    this.problem = problem;
  }
}

export interface ApiOptions {
  /** The lab's API, e.g. https://api.lab.example; requests go to `<base>/api/v1/...`. */
  base: string;
  key: string;
  fetch?: typeof fetch;
  /** Attempts per request (default 3). */
  attempts?: number;
  /** The first wait between attempts; it doubles each time (default 2000 ms). */
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const RETRY = new Set([408, 425, 429, 500, 502, 503, 504]);

export class AgentApi {
  readonly #base: string;
  readonly #key: string;
  readonly #fetch: typeof fetch;
  readonly #attempts: number;
  readonly #backoffMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  constructor(o: ApiOptions) {
    this.#base = o.base.replace(/\/+$/, "");
    this.#key = o.key;
    this.#fetch = o.fetch ?? fetch;
    this.#attempts = o.attempts ?? 3;
    this.#backoffMs = o.backoffMs ?? 2000;
    this.#sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** A write: JSON, or multipart when `body` is a FormData. */
  // biome-ignore lint/suspicious/noExplicitAny: API answers are JSON read field by field
  async post(path: string, body: unknown, idempotencyKey: string): Promise<any> {
    // The API keys idempotency on the exact bytes (spec 9.2), so a retry must send the same ones:
    // a multipart body is encoded once, boundary and all.
    let bytes: Uint8Array;
    let contentType: string;
    if (body instanceof FormData) {
      const encoded = new Response(body);
      bytes = new Uint8Array(await encoded.arrayBuffer());
      contentType = encoded.headers.get("content-type") ?? "multipart/form-data";
    } else {
      bytes = new TextEncoder().encode(JSON.stringify(body));
      contentType = "application/json";
    }
    let wait = this.#backoffMs;
    for (let attempt = 1; ; attempt++) {
      let status: number | null = null;
      let message: string;
      let problem: unknown;
      try {
        const r = await this.#fetch(`${this.#base}${path}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.#key}`,
            "idempotency-key": idempotencyKey,
            "content-type": contentType,
          },
          body: bytes as Uint8Array<ArrayBuffer>,
        });
        const text = await r.text();
        if (r.ok) return text === "" ? undefined : JSON.parse(text);
        status = r.status;
        problem = parse(text);
        message = problemText(problem, text) ?? `HTTP ${r.status}`;
        // 409 for an Idempotency-Key still in flight: the first attempt is running; wait for it.
        const retryable =
          RETRY.has(r.status) || (r.status === 409 && /not finished|in progress/i.test(message));
        if (!retryable) throw new ApiError(status, message, "refused", problem);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        message = e instanceof Error ? e.message : String(e);
      }
      if (attempt >= this.#attempts) {
        throw new ApiError(
          status,
          `${message} (after ${attempt} attempts)`,
          "unavailable",
          problem,
        );
      }
      await this.#sleep(wait);
      wait *= 2;
    }
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function problemText(problem: unknown, text: string): string | undefined {
  if (problem && typeof problem === "object") {
    const p = problem as { title?: unknown; detail?: unknown };
    const parts = [p.title, p.detail].filter((x) => typeof x === "string" && x !== "");
    if (parts.length > 0) return parts.join(": ");
  }
  return text.slice(0, 200) || undefined;
}
