// The API (spec 9.2): the Hono app, authentication, authorization, and the audited-mutation rule.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { JsonObject } from "@vcoa/core";
import type { SecretStore } from "@vcoa/db";
import {
  type AuditInput,
  appendAudit,
  type Database,
  describeError,
  type Storage,
  type Tx,
} from "@vcoa/db";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie } from "hono/cookie";
import {
  actorOf,
  apiKeyPrincipal,
  autoPublishEnabled,
  type Principal,
  SESSION_COOKIE,
  sessionPrincipal,
} from "./auth/principal.ts";
import type { BatchAuthority } from "./batch-authority.ts";
import { type Env, Problem, problemResponse, Registry, type RouteInfo } from "./http.ts";
import { IDEMPOTENCY_HEADER, requestContent, withIdempotency } from "./idempotency.ts";
import { openApiDocument } from "./openapi.ts";
import { adminRoutes } from "./routes/admin.ts";
import { auditRoutes } from "./routes/audit.ts";
import { auditPackageRoutes } from "./routes/audit-packages.ts";
import { authRoutes } from "./routes/auth.ts";
import { brandAcksRoutes } from "./routes/brand-acks.ts";
import { coaRoutes } from "./routes/coas.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { evidenceRoutes } from "./routes/evidence.ts";
import { intakeRoutes } from "./routes/intakes.ts";
import { keyRoutes } from "./routes/keys.ts";
import { licensedLabsRoutes } from "./routes/licensed-labs.ts";
import { lotPartiesRoutes } from "./routes/lot-parties.ts";
import { organizationRoutes } from "./routes/organization.ts";
import { isPublicPath, publicRoutes } from "./routes/public.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { transparencyRoutes } from "./routes/transparency.ts";

export interface AppConfig {
  /** Secure cookies (HTTPS). Off only for local development and tests. */
  secureCookies: boolean;
  sessionHours: number;
  /**
   * The longest a session may live, extensions included (spec 9.1). Counted from sign-in; once
   * it is reached the person signs in again.
   */
  sessionMaxHours: number;
  /** A second factor older than this does not count for approval, revocation, settings. */
  stepUpSeconds: number;
  /** Issuer name shown in authenticator apps. */
  totpIssuer: string;
  /** The largest request body a COA route accepts, file included. */
  maxUploadBytes: number;
  /** Requests per client per window on the public endpoints (spec 9.2, threat T16). */
  publicRateLimit: { max: number; windowSeconds: number };
  /**
   * Failed sign-ins allowed per window (spec 9.1): per account (organization and email), per
   * client address, and second-factor codes per user. Past one, sign-in answers 429 until the
   * window ends.
   */
  signInLimits: {
    perAccount: number;
    perAddress: number;
    secondFactor: number;
    windowSeconds: number;
  };
  /**
   * Where request limits are counted: `memory` (each API instance on its own) or `database` (one
   * count for every instance, at the cost of a write per counted request). Use `database` once
   * more than one API instance runs.
   */
  rateLimitStore: "memory" | "database";
  /**
   * Passkeys (spec 9.1): the relying party's id (the console's host name), its display name, and
   * the origins a sign-in may come from. Left out, passkeys are off and TOTP is the only second
   * factor.
   */
  passkeys?: { rpId: string; rpName: string; origins: string[] };
  /** The largest request body any other API route accepts. */
  maxBodyBytes: number;
  /**
   * Behind a reverse proxy: take the client address from X-Forwarded-For and the host from
   * X-Forwarded-Host. Off unless a proxy in front sets them, since a client could forge them.
   */
  trustProxy: boolean;
  /** Suggested RPC endpoints by chain id, served by GET /public/v1/config as hints. */
  rpcHints: Record<number, string[]>;
}

export const DEFAULT_CONFIG: AppConfig = {
  secureCookies: true,
  sessionHours: 12,
  sessionMaxHours: 24,
  stepUpSeconds: 300,
  totpIssuer: "Verified COA",
  maxUploadBytes: 50 * 1024 * 1024,
  publicRateLimit: { max: 120, windowSeconds: 60 },
  signInLimits: { perAccount: 10, perAddress: 50, secondFactor: 5, windowSeconds: 900 },
  rateLimitStore: "memory",
  maxBodyBytes: 1024 * 1024,
  trustProxy: false,
  rpcHints: {},
};

export interface AppDeps {
  db: Database;
  storage: Storage;
  secrets: SecretStore;
  /** The shared batch authority, for organizations that use one (spec 14.1). */
  batchAuthority?: BatchAuthority;
  config?: Partial<AppConfig>;
  /** The current time; injectable for tests. */
  now?: () => Date;
}

/** What route modules get: the dependencies and the helpers that enforce the rules. */
export interface Ctx {
  db: Database;
  storage: Storage;
  secrets: SecretStore;
  batchAuthority: BatchAuthority | undefined;
  config: AppConfig;
  now: () => Date;
  registry: Registry;
  app: Hono<Env>;
  /** The authenticated principal; the guard has already checked access. */
  principal(c: Context<Env>): Principal;
  /**
   * Run a state change in one transaction inside the principal's (or the given) organization.
   * It must append at least one audit entry, or it fails and rolls back (spec 9.7).
   */
  mutate<T>(
    orgId: string,
    fn: (
      tx: Tx,
      audit: (e: Omit<AuditInput, "actor"> & { actor?: string }) => Promise<void>,
    ) => Promise<T>,
    actor?: string,
  ): Promise<T>;
}

export const CSRF_HEADER = "x-vcoa-csrf";

/** Audit entries committed during the current request, so a mutating route that wrote none is caught. */
const requestAudit = new AsyncLocalStorage<{ entries: number }>();

export function createApp(deps: AppDeps): { app: Hono<Env>; routes: RouteInfo[]; ctx: Ctx } {
  const config: AppConfig = { ...DEFAULT_CONFIG, ...deps.config };
  const now = deps.now ?? (() => new Date());
  const app = new Hono<Env>();
  const registry = new Registry();

  app.onError((err, c) => {
    if (err instanceof Problem) return problemResponse(c, err);
    // Never the error object itself: a failed query's carries its parameters (redact.ts).
    console.error(describeError(err));
    return problemResponse(c, new Problem(500, "Internal error", "something went wrong"));
  });
  app.notFound((c) =>
    problemResponse(c, new Problem(404, "Not found", `no route ${c.req.method} ${c.req.path}`)),
  );

  // Every API response: no type sniffing and no referrer; a JSON answer gets a policy that lets
  // it do nothing if opened as a page; and nothing under /api/ is kept by a browser or a cache.
  // The console's and the verifier's pages carry their own headers (their tooling/headers.ts).
  app.use("*", async (c, next) => {
    await next();
    const h = c.res.headers;
    if (!h.has("x-content-type-options")) h.set("x-content-type-options", "nosniff");
    if (!h.has("referrer-policy")) h.set("referrer-policy", "no-referrer");
    if (/\bjson\b/.test(h.get("content-type") ?? "") && !h.has("content-security-policy"))
      h.set("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
    if (c.req.path.startsWith("/api/") && !h.has("cache-control"))
      h.set("cache-control", "no-store");
  });

  // Request bodies: a COA upload and an evidence leaf, whose manifest may list many files, up to
  // maxUploadBytes; anything else up to maxBodyBytes.
  const limitTo = (max: number) =>
    bodyLimit({
      maxSize: max,
      onError: (c) =>
        problemResponse(c, new Problem(413, "Too large", `the limit is ${max} bytes`)),
    });
  const uploads = limitTo(config.maxUploadBytes);
  const others = limitTo(config.maxBodyBytes);
  const isUpload = (p: string) =>
    p === "/api/v1/coas" || p.startsWith("/api/v1/coas/") || p === "/api/v1/evidence";
  app.use("/api/*", (c, next) => (isUpload(c.req.path) ? uploads : others)(c, next));

  // Authenticate: an API key (Bearer) or a session cookie.
  app.use("*", async (c, next) => {
    const requestId = randomUUID();
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    c.set("principal", undefined);
    // Public endpoints take no credentials, so a stale or wrong one cannot break them.
    if (isPublicPath(c.req.path)) return next();
    let principal: Principal | undefined;
    const auth = c.req.header("authorization");
    if (auth?.startsWith("Bearer ")) {
      principal = await apiKeyPrincipal(deps.db, auth.slice(7).trim(), now());
      if (principal === undefined)
        throw new Problem(401, "Unauthorized", "unknown or revoked API key");
    } else {
      const token = getCookie(c, SESSION_COOKIE);
      if (token) {
        principal = await sessionPrincipal(deps.db, token, now());
        // A cookie-authenticated state change must carry a header a cross-site form cannot set.
        if (principal && c.req.method !== "GET" && c.req.header(CSRF_HEADER) !== "1") {
          throw new Problem(403, "Forbidden", `missing ${CSRF_HEADER} header`);
        }
      }
    }
    c.set("principal", principal);
    await next();
  });

  const ctx: Ctx = {
    db: deps.db,
    storage: deps.storage,
    secrets: deps.secrets,
    batchAuthority: deps.batchAuthority,
    config,
    now,
    registry,
    app,
    principal(c) {
      const p = c.get("principal");
      if (p === undefined) throw new Problem(401, "Unauthorized", "sign in first");
      return p;
    },
    async mutate(orgId, fn, actor) {
      return deps.db
        .withOrg(orgId, async (tx) => {
          let entries = 0;
          const audit = async (e: Omit<AuditInput, "actor"> & { actor?: string }) => {
            const a = e.actor ?? actor;
            if (a === undefined) throw new Error("an audit entry needs an actor");
            await appendAudit(
              tx,
              orgId,
              { ...e, actor: a, data: (e.data ?? {}) as JsonObject },
              now(),
            );
            entries++;
          };
          const result = await fn(tx, audit);
          if (entries === 0) throw new Error("a state change wrote no audit entry");
          return result;
        })
        .then((result) => {
          // Counted only once the transaction has committed.
          const store = requestAudit.getStore();
          if (store) store.entries++;
          return result;
        });
    },
  };

  // The guard: every route's access rule, checked before its handler.
  const guard = async (c: Context<Env>, info: RouteInfo) => {
    if (info.access === "public") return;
    const p = c.get("principal");
    if (p === undefined) throw new Problem(401, "Unauthorized", "sign in first");
    if (info.access === "pending-session") {
      if (p.kind !== "user") throw new Problem(403, "Forbidden", "a signed-in user only");
      return;
    }
    if (p.kind === "user" && p.secondFactorAt === undefined) {
      throw new Problem(401, "Second factor required", "complete sign-in with your second factor");
    }
    if (!p.perms.has(info.access)) throw new Problem(403, "Forbidden", `requires ${info.access}`);
    if (info.stepUp) {
      if (p.kind === "user") {
        const age = (now().getTime() - (p.secondFactorAt as Date).getTime()) / 1000;
        if (age > config.stepUpSeconds) {
          throw new Problem(401, "Step-up required", "confirm with your second factor again", {
            stepUp: true,
          });
        }
      } else if (!(info.autoPublish && (await autoPublishEnabled(deps.db, p.orgId)))) {
        // Only approval may be done by a key, and only with automatic publishing on (spec 9.1).
        throw new Problem(403, "Forbidden", "this needs a person with a fresh second factor");
      }
    }
  };
  registry.guard = guard;
  const add = registry.add.bind(registry);
  registry.add = (a, info, handler) =>
    add(a, info, async (c, body) => {
      if (!info.mutating) return handler(c, body);
      // A route that changes state must do it through ctx.mutate, which writes the audit entry.
      const run = async () => {
        const store = { entries: 0 };
        const res = await requestAudit.run(store, () => handler(c, body));
        if (res.status < 400 && store.entries === 0) {
          throw new Error(
            `${info.method.toUpperCase()} ${info.path} succeeded without an audit entry`,
          );
        }
        return res;
      };
      // Every authenticated write accepts an Idempotency-Key (spec 9.2).
      const key = c.req.header(IDEMPOTENCY_HEADER);
      const p = c.get("principal");
      if (key === undefined || p === undefined) return run();
      return withIdempotency(
        c,
        deps.db,
        p.orgId,
        actorOf(p),
        key,
        await requestContent(c, info),
        now(),
        run,
      );
    });

  authRoutes(ctx);
  adminRoutes(ctx);
  auditRoutes(ctx);
  intakeRoutes(ctx);
  lotPartiesRoutes(ctx);
  licensedLabsRoutes(ctx);
  transparencyRoutes(ctx);
  brandAcksRoutes(ctx);
  coaRoutes(ctx);
  evidenceRoutes(ctx);
  auditPackageRoutes(ctx);
  settingsRoutes(ctx);
  keyRoutes(ctx);
  dashboardRoutes(ctx);
  organizationRoutes(ctx);
  publicRoutes(ctx);

  // The document describes every route registered above, itself included.
  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/openapi.json",
      summary: "This API's OpenAPI 3.1 document, generated from the route registry",
      access: "public",
      mutating: false,
      tags: ["meta"],
    },
    async (c) => c.json(openApiDocument(registry.routes)),
  );

  return { app, routes: registry.routes, ctx };
}

export { actorOf };
