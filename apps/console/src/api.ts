// The console's only way to the API: same origin, the session cookie, the CSRF header on every
// write (the API refuses a cookie-authenticated write without it), and problem details
// (RFC 9457) turned into errors that say what went wrong and quote the request id for support.

export const CSRF_HEADER = "x-vcoa-csrf";

export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  readonly requestId: string | undefined;
  /** The API wants a fresh second factor before it does this (spec 9.1). */
  readonly stepUp: boolean;
  readonly body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    const title = typeof body["title"] === "string" ? body["title"] : `Request failed (${status})`;
    const detail = typeof body["detail"] === "string" ? body["detail"] : undefined;
    super(detail === undefined ? title : `${title}: ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.title = title;
    this.detail = detail;
    this.requestId = typeof body["requestId"] === "string" ? body["requestId"] : undefined;
    this.stepUp = body["stepUp"] === true;
    this.body = body;
  }
}

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface SendOptions {
  /** Makes a repeated request (a double click, a retry) return the first answer (spec 9.2). */
  idempotencyKey?: string;
}

export interface Api {
  get<T>(path: string): Promise<T>;
  send<T>(method: Method, path: string, body?: unknown, options?: SendOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: SendOptions): Promise<T>;
}

export interface ApiOptions {
  fetch?: typeof fetch;
  base?: string;
  /** Called when the session has ended (a 401 that is not a sign-in step or a step-up). */
  onUnauthorized?: () => void;
}

export function createApi(options: ApiOptions = {}): Api {
  const fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  const base = options.base ?? "";
  const send = async <T>(
    method: Method,
    path: string,
    body?: unknown,
    sendOptions: SendOptions = {},
  ): Promise<T> => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (method !== "GET") headers[CSRF_HEADER] = "1";
    if (sendOptions.idempotencyKey !== undefined) {
      headers["idempotency-key"] = sendOptions.idempotencyKey;
    }
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        credentials: "same-origin",
        ...(payload === undefined ? {} : { body: payload }),
      });
    } catch {
      throw new ApiError(0, {
        title: "Cannot reach the server",
        detail: "check the connection and try again",
      });
    }
    const type = res.headers.get("content-type") ?? "";
    const json: unknown = type.includes("json") ? await res.json().catch(() => ({})) : {};
    if (!res.ok) {
      const error = new ApiError(res.status, (json ?? {}) as Record<string, unknown>);
      if (res.status === 401 && !error.stepUp && !path.startsWith("/api/v1/auth/")) {
        options.onUnauthorized?.();
      }
      throw error;
    }
    return json as T;
  };
  return {
    send,
    get: (path) => send("GET", path),
    post: (path, body, options) => send("POST", path, body, options),
  };
}
