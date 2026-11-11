// The route registry. Every route is declared here with its permission, whether it changes
// state, and its request schema; the registry drives authorization, the audit rule, request
// validation, problem-details errors (RFC 9457), idempotency, and the OpenAPI document.
import type { Context, Hono } from "hono";
import type { z } from "zod";
import type { Principal } from "./auth/principal.ts";

export type Perm = "intake:write" | "coa:write" | "coa:publish" | "admin" | "read";
/** Who may call: nobody signed in, a session still waiting for its second factor, or a principal. */
export type Access = "public" | "pending-session" | Perm;

export interface RouteInfo {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  summary: string;
  access: Access;
  /** Approval, supersession, revocation, settings: a fresh second factor (spec 9.1). */
  stepUp: boolean;
  /** A step-up route an API key may call when the organization enables automatic publishing. */
  autoPublish?: boolean;
  /** Changes state: runs in one transaction that must append to the audit log. */
  mutating: boolean;
  body?: z.ZodType;
  /** The query string, for the OpenAPI document; the handler parses it. */
  query?: z.ZodType;
  /** An OpenAPI requestBody for a route that reads its own body (multipart uploads). */
  requestDoc?: Record<string, unknown>;
  tags: string[];
}

export type Env = { Variables: { principal: Principal | undefined; requestId: string } };

export class Problem extends Error {
  readonly status: number;
  readonly title: string;
  readonly extra: Record<string, unknown>;

  constructor(status: number, title: string, detail?: string, extra: Record<string, unknown> = {}) {
    super(detail ?? title);
    this.status = status;
    this.title = title;
    this.extra = extra;
  }
}

export function problemResponse(c: Context, p: Problem): Response {
  return c.body(
    JSON.stringify({
      type: "about:blank",
      title: p.title,
      status: p.status,
      detail: p.message,
      instance: c.req.path,
      // Quoted to the operator, it finds this request in the logs.
      requestId: (c as Context<Env>).get("requestId"),
      ...p.extra,
    }),
    p.status as 400,
    { "content-type": "application/problem+json" },
  );
}

export class Registry {
  readonly routes: RouteInfo[] = [];
  /** Authentication and authorization; runs before the body is read, so a caller without
   * access learns nothing from validation errors. */
  guard: (c: Context<Env>, info: RouteInfo) => Promise<void> = async () => {};

  add<B>(
    app: Hono<Env>,
    info: Omit<RouteInfo, "body" | "tags" | "stepUp"> & {
      body?: z.ZodType<B>;
      tags?: string[];
      stepUp?: boolean;
    },
    handler: (c: Context<Env>, body: B) => Promise<Response>,
  ): void {
    const full: RouteInfo = { stepUp: false, tags: [], ...info } as RouteInfo;
    this.routes.push(full);
    app.on(info.method.toUpperCase(), info.path, async (c) => {
      await this.guard(c as Context<Env>, full);
      let body = undefined as B;
      if (info.body !== undefined) {
        let raw: unknown;
        try {
          // An empty body is an empty object, for routes whose members are all optional.
          const text = await c.req.text();
          raw = text.trim() === "" ? {} : JSON.parse(text);
        } catch {
          throw new Problem(400, "Bad request", "the body is not JSON");
        }
        const r = info.body.safeParse(raw);
        if (!r.success) {
          throw new Problem(400, "Bad request", "the body does not match the schema", {
            issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
          });
        }
        body = r.data;
      }
      return handler(c as Context<Env>, body);
    });
  }
}
