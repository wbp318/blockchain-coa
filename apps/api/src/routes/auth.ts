// Sign-in (spec 9.1): password, then a second factor (TOTP). A user without TOTP enrols first.
import { randomUUID } from "node:crypto";
import { memberships, organizations, sessions, users } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { deleteCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { verifyPassword } from "../auth/password.ts";
import { SESSION_COOKIE } from "../auth/principal.ts";
import { newToken, tokenHash } from "../auth/tokens.ts";
import { base32Decode, newTotpSecret, otpauthUri, verifyTotp } from "../auth/totp.ts";
import { Problem } from "../http.ts";
import { qrSvg } from "../qr.ts";

export function authRoutes(ctx: Ctx): void {
  const { app, registry, db, now, config } = ctx;

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/login",
      summary: "Sign in with a password; a second factor follows",
      access: "public",
      mutating: true,
      tags: ["auth"],
      body: z.object({ organization: z.string(), email: z.string(), password: z.string() }),
    },
    async (c, body) => {
      const [org] = await db.asSystem((tx) =>
        tx
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.slug, body.organization)),
      );
      // The same answer for an unknown organization, user, or password.
      const refuse = () =>
        new Problem(401, "Unauthorized", "wrong organization, email, or password");
      if (org === undefined) throw refuse();
      const email = body.email.trim().toLowerCase();
      const outcome = await ctx.mutate(
        org.id,
        async (tx, audit) => {
          const [u] = await tx.select().from(users).where(eq(users.email, email));
          const ok =
            u !== undefined &&
            u.disabledAt === null &&
            (await verifyPassword(body.password, u.passwordHash));
          if (!ok || u === undefined) {
            await audit({ action: "auth.login.failed", subject: `email:${email}` });
            return undefined;
          }
          const token = newToken();
          const id = randomUUID();
          await tx.insert(sessions).values({
            id,
            orgId: org.id,
            userId: u.id,
            tokenHash: tokenHash(token),
            createdAt: now(),
            expiresAt: new Date(now().getTime() + config.sessionHours * 3600_000),
          });
          await audit({
            action: "auth.login",
            subject: `user:${u.id}`,
            actor: `user:${u.id}`,
            data: { session: id },
          });
          return { token, totpEnrolled: u.totpConfirmedAt !== null };
        },
        "anonymous",
      );
      if (outcome === undefined) throw refuse();
      setCookie(c, SESSION_COOKIE, outcome.token, {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "Strict",
        path: "/",
        maxAge: config.sessionHours * 3600,
      });
      return c.json({ secondFactor: outcome.totpEnrolled ? "required" : "enrol" });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/totp/enrol",
      summary: "Start TOTP enrolment; returns the secret once",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = ctx.principal(c);
      if (p.kind !== "user") throw new Problem(403, "Forbidden");
      const secret = newTotpSecret();
      await ctx.mutate(p.orgId, async (tx, audit) => {
        const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
        if (u?.totpConfirmedAt)
          throw new Problem(409, "Conflict", "a second factor is already enrolled");
        await tx.update(users).set({ totpSecret: secret }).where(eq(users.id, p.userId));
        await audit({
          actor: `user:${p.userId}`,
          action: "auth.totp.enrol",
          subject: `user:${p.userId}`,
        });
      });
      const uri = otpauthUri(secret, p.email, config.totpIssuer);
      return c.json({ secret, uri, qrSvg: await qrSvg(uri) });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/second-factor",
      summary: "Confirm the second factor: completes sign-in, confirms enrolment, or steps up",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
      body: z.object({ code: z.string() }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      if (p.kind !== "user") throw new Problem(403, "Forbidden");
      const at = now();
      const ok = await ctx.mutate(p.orgId, async (tx, audit) => {
        const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
        const step =
          u?.totpSecret == null
            ? undefined
            : verifyTotp(
                base32Decode(u.totpSecret),
                body.code,
                at.getTime() / 1000,
                u.totpLastStep ?? undefined,
              );
        if (step === undefined) {
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.second-factor.failed",
            subject: `user:${p.userId}`,
          });
          return false;
        }
        await tx
          .update(users)
          .set({ totpLastStep: step, ...(u?.totpConfirmedAt ? {} : { totpConfirmedAt: at }) })
          .where(eq(users.id, p.userId));
        await tx.update(sessions).set({ secondFactorAt: at }).where(eq(sessions.id, p.sessionId));
        await audit({
          actor: `user:${p.userId}`,
          action: "auth.second-factor",
          subject: `user:${p.userId}`,
        });
        return true;
      });
      if (!ok) throw new Problem(401, "Unauthorized", "wrong or reused code");
      return c.json({ ok: true });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/logout",
      summary: "Sign out",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = ctx.principal(c);
      if (p.kind !== "user") throw new Problem(403, "Forbidden");
      await ctx.mutate(p.orgId, async (tx, audit) => {
        await tx.update(sessions).set({ revokedAt: now() }).where(eq(sessions.id, p.sessionId));
        await audit({
          actor: `user:${p.userId}`,
          action: "auth.logout",
          subject: `user:${p.userId}`,
        });
      });
      deleteCookie(c, SESSION_COOKIE, { path: "/" });
      return c.json({ ok: true });
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/auth/me",
      summary: "Who is signed in",
      access: "read",
      mutating: false,
      tags: ["auth"],
    },
    async (c) => {
      const p = ctx.principal(c);
      if (p.kind === "apiKey")
        return c.json({ kind: "apiKey", keyId: p.keyId, scopes: p.scopes, organization: p.orgId });
      const [m, org] = await db.withOrg(p.orgId, async (tx) => [
        (await tx.select().from(memberships).where(eq(memberships.userId, p.userId)))[0],
        (
          await tx
            .select({
              id: organizations.id,
              slug: organizations.slug,
              name: organizations.name,
              profile: organizations.profile,
            })
            .from(organizations)
            .where(eq(organizations.id, p.orgId))
        )[0],
      ]);
      return c.json({
        kind: "user",
        userId: p.userId,
        email: p.email,
        roles: m?.roles ?? [],
        organization: p.orgId,
        org,
      });
    },
  );
}
