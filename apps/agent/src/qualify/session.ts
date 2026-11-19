// A member of staff's session with the lab's API (spec 9.1, 9.2), held as the console holds one: a
// password, then a second factor; the session cookie on every request and, on every change, the
// header a cross-site form cannot send. When an action needs a second factor confirmed in the last
// five minutes (approval, correction, withdrawal), the session asks for a new code and tries once
// more.

export const SESSION_COOKIE = "vcoa_session";
export const CSRF_HEADER = "x-vcoa-csrf";

export interface Answer {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
  /** The body parsed as JSON, when it is JSON. */
  // biome-ignore lint/suspicious/noExplicitAny: API answers are JSON read field by field
  json: any;
}

/** The API refused a request; the message carries its problem document's title and detail. */
export class RefusedError extends Error {
  readonly status: number;
  readonly problem: unknown;
  constructor(what: string, a: Answer) {
    const p = a.json as { title?: unknown; detail?: unknown } | undefined;
    const why = [p?.title, p?.detail].filter((x) => typeof x === "string" && x !== "").join(": ");
    super(`${what}: HTTP ${a.status}${why ? ` (${why})` : ""}`);
    this.status = a.status;
    this.problem = a.json;
  }
}

export interface SessionOptions {
  /** The lab's console address, where its API answers under /api/v1. */
  base: string;
  /** A second-factor code from the user's authenticator, asked for each time one is needed. */
  code: () => Promise<string>;
  fetch?: typeof fetch;
}

export class StaffSession {
  readonly #base: string;
  readonly #code: () => Promise<string>;
  readonly #fetch: typeof fetch;
  #cookie = "";
  /** How many times an action asked for a fresh second factor. */
  stepUps = 0;

  constructor(o: SessionOptions) {
    this.#base = o.base.replace(/\/+$/, "");
    this.#code = o.code;
    this.#fetch = o.fetch ?? fetch;
  }

  /** Sign in with a password, then confirm the second factor. */
  async signIn(organization: string, email: string, password: string): Promise<void> {
    const r = await this.send("POST", "/api/v1/auth/login", { organization, email, password });
    if (r.status !== 200) throw new RefusedError("signing in", r);
    if (r.json?.secondFactor === "enrol") {
      throw new Error(
        "this user has not set up a second factor yet: sign in to the console once to set one up",
      );
    }
    await this.confirm();
  }

  /** Confirm the second factor with a new code: completes sign-in, or steps up. */
  async confirm(): Promise<void> {
    const code = (await this.#code()).trim();
    const r = await this.send("POST", "/api/v1/auth/second-factor", { code });
    if (r.status !== 200) throw new RefusedError("confirming the second factor", r);
  }

  /** A request that must succeed; one that needs a fresh second factor gets it and goes again. */
  async call(method: string, path: string, body?: unknown): Promise<Answer> {
    let r = await this.send(method, path, body);
    if (r.status === 401 && r.json?.stepUp === true) {
      this.stepUps++;
      await this.confirm();
      r = await this.send(method, path, body);
    }
    if (r.status < 200 || r.status > 299) throw new RefusedError(`${method} ${path}`, r);
    return r;
  }

  /**
   * One request, whatever the answer. `session: false` leaves the session cookie off and
   * `csrf: false` the console's header, to see that the API refuses such a request.
   */
  async send(
    method: string,
    path: string,
    body?: unknown,
    o: { session?: boolean; csrf?: boolean } = {},
  ): Promise<Answer> {
    const headers: Record<string, string> = {};
    if (o.session !== false && this.#cookie !== "") headers["cookie"] = this.#cookie;
    if (method !== "GET" && o.csrf !== false) headers[CSRF_HEADER] = "1";
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers["content-type"] = "application/json";
    }
    const res = await this.#fetch(`${this.#base}${path}`, {
      method,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
    });
    // Confirming the second factor replaces the session's token (spec 9.1).
    for (const c of res.headers.getSetCookie()) {
      const m = new RegExp(`^${SESSION_COOKIE}=([^;]*)`).exec(c);
      if (m) this.#cookie = m[1] ? `${SESSION_COOKIE}=${m[1]}` : "";
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, bytes, json };
  }
}
