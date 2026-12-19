// Administration (spec 9.1, 9.2): users and API keys. Every change needs a fresh second factor.
import { randomUUID } from "node:crypto";
import { apiKeys, memberships, passkeys, sessions, users } from "@vcoa/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { hashPassword, MIN_PASSWORD_LENGTH } from "../auth/password.ts";
import { actorOf } from "../auth/principal.ts";
import { ROLES, type Role } from "../auth/roles.ts";
import { newApiKey, tokenHash } from "../auth/tokens.ts";
import { Problem } from "../http.ts";

const SCOPES = ["intake:write", "coa:write", "coa:publish", "evidence:write", "read"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function adminRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/users",
      summary: "The organization's users, with their roles and whether a second factor is set up",
      access: "admin",
      mutating: false,
      tags: ["admin"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            roles: memberships.roles,
            totpConfirmedAt: users.totpConfirmedAt,
            disabledAt: users.disabledAt,
            createdAt: users.createdAt,
          })
          .from(users)
          .leftJoin(
            memberships,
            and(eq(memberships.userId, users.id), eq(memberships.orgId, users.orgId)),
          )
          .orderBy(asc(users.createdAt), asc(users.email)),
      );
      const withPasskey = new Map<string, number>();
      for (const k of await db.withOrg(p.orgId, (tx) =>
        tx.select({ userId: passkeys.userId }).from(passkeys),
      ))
        withPasskey.set(k.userId, (withPasskey.get(k.userId) ?? 0) + 1);
      return c.json({
        items: rows.map(({ totpConfirmedAt, roles, ...u }) => ({
          ...u,
          roles: roles ?? [],
          secondFactor: totpConfirmedAt !== null || (withPasskey.get(u.id) ?? 0) > 0,
        })),
      });
    },
  );

  registry.add(
    app,
    {
      method: "patch",
      path: "/api/v1/users/:id",
      summary: "Change a user's roles, or disable or re-enable them",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
      body: z
        .strictObject({
          roles: z
            .array(z.enum(ROLES as [Role, ...Role[]]))
            .min(1)
            .optional(),
          disabled: z.boolean().optional(),
        })
        .refine((b) => b.roles !== undefined || b.disabled !== undefined, "nothing to change"),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) throw new Problem(404, "Not found", "no such user");
      // Nobody locks themselves out: their own administrator role and account stay.
      if (p.kind === "user" && id === p.userId) {
        if (body.roles !== undefined && !body.roles.includes("admin")) {
          throw new Problem(409, "Conflict", "you cannot remove your own administrator role");
        }
        if (body.disabled === true) {
          throw new Problem(409, "Conflict", "you cannot disable your own account");
        }
      }
      const at = now();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id));
          if (u === undefined) throw new Problem(404, "Not found", "no such user");
          if (body.roles !== undefined) {
            await tx
              .update(memberships)
              .set({ roles: body.roles })
              .where(eq(memberships.userId, id));
          }
          if (body.disabled !== undefined) {
            await tx
              .update(users)
              .set({ disabledAt: body.disabled ? at : null })
              .where(eq(users.id, id));
            // A disabled user's sessions end now, not at their expiry.
            if (body.disabled) {
              await tx
                .update(sessions)
                .set({ revokedAt: at })
                .where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
            }
          }
          await audit({
            action: "user.update",
            subject: `user:${id}`,
            data: {
              ...(body.roles === undefined ? {} : { roles: body.roles }),
              ...(body.disabled === undefined ? {} : { disabled: body.disabled }),
            },
          });
        },
        actorOf(p),
      );
      return c.json({ ok: true });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/users/:id/reset-second-factor",
      summary:
        "Clear a user's second factor (a lost authenticator): their sessions end, and they set up a new one at their next sign-in",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) throw new Problem(404, "Not found", "no such user");
      // An admin's own reset would end the session making it; another admin does it.
      if (p.kind === "user" && id === p.userId) {
        throw new Problem(409, "Conflict", "another administrator must reset your second factor");
      }
      const at = now();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id));
          if (u === undefined) throw new Problem(404, "Not found", "no such user");
          // The old secret stays in the secret store, unreferenced: the store never deletes.
          await tx
            .update(users)
            .set({ totpSecret: null, totpConfirmedAt: null, totpLastStep: null })
            .where(eq(users.id, id));
          // Their passkeys go too: they set up a second factor again at their next sign-in.
          await tx.delete(passkeys).where(eq(passkeys.userId, id));
          // Sessions that passed the old factor end now.
          await tx
            .update(sessions)
            .set({ revokedAt: at })
            .where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
          await audit({ action: "user.second-factor.reset", subject: `user:${id}` });
        },
        actorOf(p),
      );
      return c.json({ ok: true });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/users/:id/reset-password",
      summary:
        "Give a user a new password (a forgotten one): their sessions end; the administrator gives it to them",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["admin"],
      body: z.strictObject({ password: z.string().min(MIN_PASSWORD_LENGTH) }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) throw new Problem(404, "Not found", "no such user");
      if (p.kind === "user" && id === p.userId) {
        throw new Problem(409, "Conflict", "change your own password from your account");
      }
      const passwordHash = await hashPassword(body.password);
      const at = now();
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id));
          if (u === undefined) throw new Problem(404, "Not found", "no such user");
          await tx.update(users).set({ passwordHash }).where(eq(users.id, id));
          await tx
            .update(sessions)
            .set({ revokedAt: at })
            .where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
          await audit({ action: "user.password.reset", subject: `user:${id}` });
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
      path: "/api/v1/api-keys",
      summary: "The organization's API keys, without their secrets",
      access: "admin",
      mutating: false,
      tags: ["admin"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const items = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            id: apiKeys.id,
            name: apiKeys.name,
            scopes: apiKeys.scopes,
            createdAt: apiKeys.createdAt,
            lastUsedAt: apiKeys.lastUsedAt,
            revokedAt: apiKeys.revokedAt,
          })
          .from(apiKeys)
          .orderBy(asc(apiKeys.createdAt)),
      );
      return c.json({ items });
    },
  );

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
        roles: z.array(z.enum(ROLES as [Role, ...Role[]])).min(1),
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
}
