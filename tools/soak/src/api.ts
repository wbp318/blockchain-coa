// The lab's API as a machine client sees it (spec 9.2): a bearer API key, an Idempotency-Key on
// every write so a retry never acts twice, and retries for answers that may succeed later.

export class ApiError extends Error {
  readonly status: number | null;
  /** True when retrying cannot help: the request itself was refused. */
  readonly final: boolean;
  constructor(status: number | null, message: string, final: boolean) {
    super(message);
    this.status = status;
    this.final = final;
  }
}

export interface ApiOptions {
  base: string;
  key: string;
  fetch?: typeof fetch;
  /** Attempts for a request that fails in a way a retry can mend (default 6). */
  attempts?: number;
  /** The first wait between attempts; it doubles each time (default 1000 ms). */
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Told of each failed attempt that will be retried. */
export type OnRetry = (path: string, status: number | null, message: string) => void;

const RETRY = new Set([408, 425, 429, 500, 502, 503, 504]);

export class LabApi {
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
    this.#attempts = o.attempts ?? 6;
    this.#backoffMs = o.backoffMs ?? 1000;
    this.#sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  // biome-ignore lint/suspicious/noExplicitAny: API answers are JSON read field by field
  async get(path: string): Promise<any> {
    return this.#send("GET", path, undefined, undefined, undefined);
  }

  /** A write: JSON, or multipart when `body` is a FormData. */
  // biome-ignore lint/suspicious/noExplicitAny: API answers are JSON read field by field
  async post(path: string, body: unknown, idempotencyKey: string, onRetry?: OnRetry): Promise<any> {
    return this.#send("POST", path, body, idempotencyKey, onRetry);
  }

  async #send(
    method: string,
    path: string,
    body: unknown,
    idem: string | undefined,
    onRetry: OnRetry | undefined,
  ) {
    // The API keys idempotency on the exact bytes (spec 9.2), so a retry must send the same ones:
    // a multipart body is encoded once, boundary and all.
    let bytes: Uint8Array | undefined;
    let contentType: string | undefined;
    if (body instanceof FormData) {
      const encoded = new Response(body);
      bytes = new Uint8Array(await encoded.arrayBuffer());
      contentType = encoded.headers.get("content-type") ?? undefined;
    } else if (body !== undefined) {
      bytes = new TextEncoder().encode(JSON.stringify(body));
      contentType = "application/json";
    }
    let wait = this.#backoffMs;
    for (let attempt = 1; ; attempt++) {
      let status: number | null = null;
      let message: string;
      try {
        const headers: Record<string, string> = { authorization: `Bearer ${this.#key}` };
        if (idem !== undefined) headers["idempotency-key"] = idem;
        if (contentType !== undefined) headers["content-type"] = contentType;
        const r = await this.#fetch(`${this.#base}${path}`, {
          method,
          headers,
          ...(bytes === undefined ? {} : { body: bytes as Uint8Array<ArrayBuffer> }),
        });
        const text = await r.text();
        if (r.ok) return text === "" ? undefined : JSON.parse(text);
        status = r.status;
        message = problemText(text) ?? `HTTP ${r.status}`;
        // 409 for an Idempotency-Key still in flight: the first attempt is running; wait for it.
        const retryable =
          RETRY.has(r.status) || (r.status === 409 && /in progress|still/i.test(message));
        if (!retryable) throw new ApiError(status, `${method} ${path}: ${message}`, true);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        message = e instanceof Error ? e.message : String(e);
      }
      if (attempt >= this.#attempts)
        throw new ApiError(
          status,
          `${method} ${path}: ${message} (after ${attempt} attempts)`,
          true,
        );
      onRetry?.(path, status, message);
      await this.#sleep(wait);
      wait = Math.min(wait * 2, 60_000);
    }
  }
}

function problemText(text: string): string | undefined {
  try {
    const j = JSON.parse(text) as { title?: string; detail?: string };
    return [j.title, j.detail].filter(Boolean).join(": ") || undefined;
  } catch {
    return text.slice(0, 200) || undefined;
  }
}
