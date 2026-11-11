// The API client: the CSRF header on writes only, bodies, problem details, and the end of a session.
import { describe, expect, test } from "vitest";
import { ApiError, CSRF_HEADER, createApi } from "../src/api.ts";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  credentials: string | undefined;
}

function fake(status = 200, json: unknown = { ok: true }) {
  const seen: Seen[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
      credentials: init?.credentials,
    });
    return new Response(JSON.stringify(json), {
      status,
      headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" },
    });
  }) as typeof globalThis.fetch;
  return { seen, fetch };
}

describe("the API client", () => {
  test("reads send no CSRF header; writes do, with a JSON body and the session cookie", async () => {
    const f = fake();
    const api = createApi({ fetch: f.fetch });
    await api.get("/api/v1/intakes");
    await api.post("/api/v1/intakes", { a: 1 }, { idempotencyKey: "k-1" });
    const [read, write] = f.seen;
    expect(read?.headers[CSRF_HEADER]).toBeUndefined();
    expect(read?.credentials).toBe("same-origin");
    expect(write?.method).toBe("POST");
    expect(write?.headers[CSRF_HEADER]).toBe("1");
    expect(write?.headers["content-type"]).toBe("application/json");
    expect(write?.headers["idempotency-key"]).toBe("k-1");
    expect(JSON.parse(String(write?.body))).toEqual({ a: 1 });
  });

  test("a form (a file upload) goes as multipart, with the browser choosing the boundary", async () => {
    const f = fake();
    const form = new FormData();
    form.set("file", new Blob(["%PDF"]), "coa.pdf");
    await createApi({ fetch: f.fetch }).post("/api/v1/coas", form);
    expect(f.seen[0]?.body).toBe(form);
    expect(f.seen[0]?.headers["content-type"]).toBeUndefined();
  });

  test("a problem becomes an ApiError with its title, detail, request id, and step-up flag", async () => {
    const f = fake(401, {
      title: "Step-up required",
      detail: "confirm with your second factor again",
      requestId: "req-7",
      stepUp: true,
    });
    const e = await createApi({ fetch: f.fetch })
      .post("/api/v1/coas/X/approve")
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({
      status: 401,
      title: "Step-up required",
      detail: "confirm with your second factor again",
      requestId: "req-7",
      stepUp: true,
    });
  });

  test("an unreachable server is an ApiError with status 0", async () => {
    const api = createApi({
      fetch: (async () => {
        throw new TypeError("failed to fetch");
      }) as typeof fetch,
    });
    await expect(api.get("/api/v1/coas")).rejects.toMatchObject({ status: 0 });
  });

  test("a 401 ends the session, except during sign-in and when a step-up is asked for", async () => {
    let ended = 0;
    const onUnauthorized = () => {
      ended++;
    };
    const expired = createApi({
      fetch: fake(401, { title: "Unauthorized" }).fetch,
      onUnauthorized,
    });
    await expect(expired.get("/api/v1/coas")).rejects.toBeInstanceOf(ApiError);
    expect(ended).toBe(1);
    await expect(expired.post("/api/v1/auth/login", {})).rejects.toBeInstanceOf(ApiError);
    expect(ended).toBe(1);
    const stepUp = createApi({ fetch: fake(401, { stepUp: true }).fetch, onUnauthorized });
    await expect(stepUp.post("/api/v1/coas/X/approve")).rejects.toBeInstanceOf(ApiError);
    expect(ended).toBe(1);
  });
});
