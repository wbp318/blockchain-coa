// Administration (spec 9.1, 9.2): users and API keys. Every change needs a fresh second factor.
import { randomUUID } from "node:crypto";
import { apiKeys, auditLog, memberships, users } from "@vcoa/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { verifyAuditChain } from "../audit.ts";
import { hashPassword, MIN_PASSWORD_LENGTH } from "../auth/password.ts";
import { actorOf } from "../auth/principal.ts";
import { newApiKey, tokenHash } from "../auth/tokens.ts";
import { Problem } from "../http.ts";

const ROLES = ["receiver", "publisher", "approver", "admin", "auditor"] as const;
const SCOPES = ["intake:write", "coa:write", "coa:publish", "evidence:write", "read"] as const;

export function adminRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/users",
      summary: "Create a user with roles",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
      body: z.object({
        email: z.string().email(),
        name: z.string().min(1),
        password: z.string().min(MIN_PASSWORD_LENGTH),
        roles: z.array(z.enum(ROLES)).min(1),
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const id = randomUUID();
      const passwordHash = await hashPassword(body.password);
      const email = body.email.trim().toLowerCase();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [existing] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, email));
          if (existing) throw new Problem(409, "Conflict", "a user with this email exists");
          await tx
            .insert(users)
            .values({ id, orgId: p.orgId, email, name: body.name, passwordHash, createdAt: now() });
          await tx
            .insert(memberships)
            .values({ orgId: p.orgId, userId: id, roles: body.roles, createdAt: now() });
          await audit({
            action: "user.create",
            subject: `user:${id}`,
            data: { email, roles: body.roles },
          });
        },
        actorOf(p),
      );
      return c.json({ id }, 201);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/api-keys",
      summary: "Create an API key; the key is shown once",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
      body: z.object({ name: z.string().min(1), scopes: z.array(z.enum(SCOPES)).min(1) }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const id = randomUUID();
      const key = newApiKey();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await tx.insert(apiKeys).values({
            id,
            orgId: p.orgId,
            name: body.name,
            keyHash: tokenHash(key),
            scopes: body.scopes,
            createdBy: p.kind === "user" ? p.userId : null,
            createdAt: now(),
          });
          await audit({
            action: "api-key.create",
            subject: `apikey:${id}`,
            data: { name: body.name, scopes: body.scopes },
          });
        },
        actorOf(p),
      );
      return c.json({ id, key }, 201);
    },
  );

  registry.add(
    app,
    {
      method: "delete",
      path: "/api/v1/api-keys/:id",
      summary: "Revoke an API key",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const id = c.req.param("id") ?? "";
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const done = await tx
            .update(apiKeys)
            .set({ revokedAt: now() })
            .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
            .returning({ id: apiKeys.id });
          if (done.length === 0) throw new Problem(404, "Not found", "no such active API key");
          await audit({ action: "api-key.revoke", subject: `apikey:${id}` });
        },
        actorOf(p),
      );
      return c.json({ ok: true });
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/audit",
      summary: "The organization's audit log, with the result of checking its hash chain",
      access: "read",
      mutating: false,
      tags: ["audit"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const entries = await db.withOrg(p.orgId, (tx) =>
        tx.select().from(auditLog).orderBy(asc(auditLog.seq)),
      );
      const chain = entries.map(({ orgId: _o, ...e }) => ({
        ...e,
        data: e.data as Record<string, never>,
      }));
      return c.json({ chain: verifyAuditChain(chain), entries: chain });
    },
  );
}
