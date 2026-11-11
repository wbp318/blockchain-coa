// Idempotency keys, problem details, and the OpenAPI document (plan P4.9).
import { createHash } from "node:crypto";
import { idempotencyKeys, intakes } from "@vcoa/db";
import { describe, expect, test, vi } from "vitest";
import {
  Client,
  coaDraft,
  coaForm,
  type Env,
  intakeBody,
  makeEnv,
  pdf,
  signedIn,
} from "./helpers.ts";

const KEY = "Idempotency-Key";
const count = async (env: Env) =>
  (await env.db.withOrg(env.orgId, (tx) => tx.select().from(intakes))).length;

describe("idempotency keys", () => {
  test("a repeat with the same key gets the first answer and acts once", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const first = await rx.post("/api/v1/intakes", intakeBody(), { [KEY]: "intake-001" });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    const again = await rx.post("/api/v1/intakes", intakeBody(), { [KEY]: "intake-001" });
    expect(again.status).toBe(201);
    expect(again.json).toEqual(first.json);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(await count(env)).toBe(1);
    // Without a key, or with another, it acts again.
    expect((await rx.post("/api/v1/intakes", intakeBody(), { [KEY]: "intake-002" })).status).toBe(
      201,
    );
    expect(await count(env)).toBe(2);
  });

  test("the same key for a different request is refused", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    await rx.post("/api/v1/intakes", intakeBody(), { [KEY]: "k" });
    const other = await rx.post("/api/v1/intakes", intakeBody({}, { labSampleId: "S-9" }), {
      [KEY]: "k",
    });
    expect(other.status).toBe(422);
    expect(other.json.title).toBe("Idempotency key reused");
    expect(await count(env)).toBe(1);
  });

  test("a key belongs to its caller", async () => {
    const env = await makeEnv();
    const a = await signedIn(env, "a@lab.example", ["receiver"]);
    const b = await signedIn(env, "b@lab.example", ["receiver"]);
    await a.post("/api/v1/intakes", intakeBody(), { [KEY]: "shared" });
    const r = await b.post("/api/v1/intakes", intakeBody(), { [KEY]: "shared" });
    expect(r.headers.get("idempotent-replayed")).toBeNull();
    expect(await count(env)).toBe(2);
  });

  test("a 4xx answer is replayed too; a 5xx is not kept", async () => {
    const env = await makeEnv({ profile: "us-tx-hemp" });
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const body = intakeBody({}, { tracking: undefined });
    const first = await rx.post("/api/v1/intakes", body, { [KEY]: "no-lot" });
    expect(first.status).toBe(422);
    const again = await rx.post("/api/v1/intakes", body, { [KEY]: "no-lot" });
    expect(again.status).toBe(422);
    expect(again.headers.get("idempotent-replayed")).toBe("true");

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = env.secrets.get.bind(env.secrets);
    env.secrets.get = async () => {
      throw new Error("secret store down");
    };
    const ok = intakeBody();
    expect((await rx.post("/api/v1/intakes", ok, { [KEY]: "flaky" })).status).toBe(500);
    env.secrets.get = original;
    logged.mockRestore();
    const retried = await rx.post("/api/v1/intakes", ok, { [KEY]: "flaky" });
    expect(retried.status).toBe(201);
    expect(retried.headers.get("idempotent-replayed")).toBeNull();
  });

  test("while the first request is still running, a repeat is a 409", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const me = (await rx.get("/api/v1/auth/me")).json;
    const body = intakeBody();
    // The claim the first request leaves while it runs: this request's hash, no answer yet.
    const requestHash = createHash("sha256")
      .update(["POST", "/api/v1/intakes", ""].join(String.fromCharCode(10)))
      .update(JSON.stringify(body))
      .digest("hex");
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(idempotencyKeys).values({
        orgId: env.orgId,
        key: `user:${me.userId}:busy`,
        requestHash,
        statusCode: 0,
        response: {},
        createdAt: env.clock.now(),
      }),
    );
    const r = await rx.post("/api/v1/intakes", body, { [KEY]: "busy" });
    expect(r.status).toBe(409);
    expect(r.json.title).toBe("Request in progress");
    expect(await count(env)).toBe(0);
  });

  test("keys expire after 24 hours", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    // An API key, which outlives a 12-hour session.
    const lims = new Client(env);
    lims.bearer = (
      await admin.post("/api/v1/api-keys", { name: "LIMS", scopes: ["intake:write"] })
    ).json.key;
    await lims.post("/api/v1/intakes", intakeBody(), { [KEY]: "old" });
    env.clock.advance(24 * 3600 + 1);
    const r = await lims.post("/api/v1/intakes", intakeBody(), { [KEY]: "old" });
    expect(r.status).toBe(201);
    expect(r.headers.get("idempotent-replayed")).toBeNull();
    expect(await count(env)).toBe(2);
  });

  test("works for a multipart upload; a malformed key is refused", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const file = pdf();
    const first = await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file }), {
      [KEY]: "upload-1",
    });
    const again = await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file }), {
      [KEY]: "upload-1",
    });
    expect(first.status).toBe(201);
    expect(again.json.coaId).toBe(first.json.coaId);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    const bad = await pub.post("/api/v1/coas/reserve", undefined, { [KEY]: "has space" });
    expect(bad.status).toBe(400);
  });
});

describe("problem details", () => {
  test("every error is application/problem+json with a request id the logs can find", async () => {
    const env = await makeEnv();
    const r = await new Client(env).get("/api/v1/nothing-here");
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toMatch(/application\/problem\+json/);
    expect(r.json).toMatchObject({ type: "about:blank", title: "Not found", status: 404 });
    expect(r.json.requestId).toBe(r.headers.get("x-request-id"));
  });
});

describe("the OpenAPI document", () => {
  test("describes every registered route, its access, parameters, and request schema", async () => {
    const env = await makeEnv();
    const doc = (await new Client(env).get("/api/v1/openapi.json")).json;
    expect(doc.openapi).toBe("3.1.0");
    for (const r of env.routes) {
      const path = r.path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
      const op = doc.paths[path]?.[r.method];
      expect(op, `${r.method} ${r.path}`).toBeDefined();
      expect(op["x-access"]).toBe(r.access);
      if (r.body) expect(op.requestBody.content["application/json"].schema).toBeTypeOf("object");
      if (r.mutating && r.access !== "public") {
        expect(op.parameters.map((p: { name: string }) => p.name)).toContain("Idempotency-Key");
      }
    }
    const create = doc.paths["/api/v1/coas"].post;
    expect(create.requestBody.content["multipart/form-data"].schema.required).toEqual([
      "file",
      "sha256",
      "draft",
    ]);
    const approve = doc.paths["/api/v1/coas/{coaId}/approve"].post;
    expect(approve["x-step-up"]).toBe(true);
    expect(
      approve.parameters.map((p: { name: string; in: string }) => `${p.in}:${p.name}`),
    ).toEqual(["path:coaId", "header:Idempotency-Key"]);
    const list = doc.paths["/api/v1/intakes"].get;
    expect(list.parameters.map((p: { name: string }) => p.name)).toEqual(
      expect.arrayContaining(["state", "labSampleId", "limit", "cursor"]),
    );
    expect(doc.paths["/public/v1/coas/{coaId}"].get.security).toEqual([]);
  });
});
