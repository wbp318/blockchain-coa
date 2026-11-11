// The OpenAPI document (plan P4.9), generated from the route registry: every route, its access
// rule, its parameters, and its request schema come from the same declarations that enforce them,
// so the document cannot drift from the code.
import { z } from "zod";
import type { RouteInfo } from "./http.ts";
import { IDEMPOTENCY_HEADER } from "./idempotency.ts";

type Json = Record<string, unknown>;

const toJson = (schema: z.ZodType): Json =>
  z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any", io: "input" }) as Json;

const PROBLEM = {
  type: "object",
  description: "RFC 9457 problem details",
  properties: {
    type: { type: "string" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    instance: { type: "string" },
    requestId: { type: "string" },
    issues: { type: "array", items: {} },
  },
  required: ["type", "title", "status"],
};

function operation(r: RouteInfo): Json {
  const parameters: Json[] = [...r.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
    name: m[1],
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  if (r.query) {
    const js = toJson(r.query) as { properties?: Record<string, Json>; required?: string[] };
    for (const [name, schema] of Object.entries(js.properties ?? {})) {
      parameters.push({
        name,
        in: "query",
        required: js.required?.includes(name) ?? false,
        schema,
      });
    }
  }
  if (r.mutating && r.access !== "public") {
    parameters.push({
      name: IDEMPOTENCY_HEADER,
      in: "header",
      required: false,
      schema: { type: "string", minLength: 1, maxLength: 255 },
      description: "Send the same key to retry safely: a repeat gets the first answer (spec 9.2).",
    });
  }
  const access =
    r.access === "public"
      ? "No authentication."
      : r.access === "pending-session"
        ? "A signed-in user, before or after the second factor."
        : `Needs \`${r.access}\`${r.stepUp ? ", with a second factor confirmed in the last 5 minutes" : ""}${r.autoPublish ? "; an API key only when automatic publishing is on" : r.stepUp ? "; never an API key" : ""}.`;
  const requestBody = r.body
    ? { required: true, content: { "application/json": { schema: toJson(r.body) } } }
    : r.requestDoc;
  return {
    operationId: `${r.method}${r.path.replace(/[^A-Za-z0-9]+(.)?/g, (_, ch: string | undefined) => (ch ?? "").toUpperCase())}`,
    summary: r.summary,
    description: access,
    tags: r.tags,
    security: r.access === "public" ? [] : [{ session: [] }, { bearer: [] }],
    "x-access": r.access,
    ...(r.stepUp ? { "x-step-up": true } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: {
      "2XX": { description: "Success", content: { "application/json": {} } },
      default: {
        description: "An error",
        content: {
          "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } },
        },
      },
    },
  };
}

export function openApiDocument(routes: readonly RouteInfo[], version = "1"): Json {
  const paths: Record<string, Json> = {};
  for (const r of routes) {
    const path = r.path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
    paths[path] = { ...paths[path], [r.method]: operation(r) };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Verified COA API",
      version,
      description:
        "The lab's API (spec 9.2) and the public endpoints a verifier uses (/public/v1). Errors are application/problem+json.",
    },
    paths,
    components: {
      schemas: { Problem: PROBLEM },
      securitySchemes: {
        session: {
          type: "apiKey",
          in: "cookie",
          name: "vcoa_session",
          description:
            "Staff session after password and second factor. Writes also send x-vcoa-csrf: 1.",
        },
        bearer: {
          type: "http",
          scheme: "bearer",
          description: "An API key (vcoa_...), with scopes.",
        },
      },
    },
  };
}
