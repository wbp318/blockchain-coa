// Sign-in (spec 9.1): password, then a second factor (TOTP). A user without TOTP enrols first.
import { randomUUID } from "node:crypto";
import { memberships, organizations, passkeys, sessions, users } from "@vcoa/db";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import {
  hashPassword,
  MIN_PASSWORD_LENGTH,
  verifyNobody,
  verifyPassword,
} from "../auth/password.ts";
import { SESSION_COOKIE } from "../auth/principal.ts";
import { newToken, tokenHash } from "../auth/tokens.ts";
import { base32Decode, newTotpSecret, otpauthUri, verifyTotp } from "../auth/totp.ts";
import { isSecretRef, storeTotpSecret, totpKey } from "../auth/totp-secret.ts";
import { clientAddress } from "../client.ts";
import { type Env, Problem, problemResponse } from "../http.ts";
import { qrSvg } from "../qr.ts";
import { makeLimiter } from "../rate-limit.ts";
import { passkeyRoutes } from "./passkeys.ts";

export function authRoutes(ctx: Ctx): void {
  const { app, registry, db, now, config } = ctx;

  // Failed attempts are counted per account, per client address, and per user's second factor;
  // a key that has used its allowance is refused, wrong or right, until its window ends.
  const limits = config.signInLimits;
  const store = config.rateLimitStore;
  const perAccount = makeLimiter(
    store,
    db,
    "sign-in:account",
    limits.perAccount,
    limits.windowSeconds,
    now,
  );
  const perAddress = makeLimiter(
    store,
    db,
    "sign-in:address",
    limits.perAddress,
    limits.windowSeconds,
    now,
  );
  const perUser = makeLimiter(
    store,
    db,
    "sign-in:user",
    limits.secondFactor,
    limits.windowSeconds,
    now,
  );
  const tooMany = (c: Context<Env>, wait: number) => {
    const res = problemResponse(c, new Problem(429, "Too many attempts", `try again in ${wait} s`));
    res.headers.set("retry-after", String(wait));
    return res;
  };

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
      const email = body.email.trim().toLowerCase();
      const account = `${body.organization}\n${email}`;
      const address = clientAddress(c, config.trustProxy);
      const wait = (await perAccount.blocked(account)) ?? (await perAddress.blocked(address));
      if (wait !== undefined) return tooMany(c, wait);
      const [org] = await db.asSystem((tx) =>
        tx
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.slug, body.organization)),
      );
      // The same answer, after the same work, for an unknown organization, user, or password.
      const refuse = async () => {
        await perAccount.hit(account);
        await perAddress.hit(address);
        return new Problem(401, "Unauthorized", "wrong organization, email, or password");
      };
      if (org === undefined) {
        await verifyNobody(body.password);
        throw await refuse();
      }
      const outcome = await ctx.mutate(
        org.id,
        async (tx, audit) => {
          const [u] = await tx.select().from(users).where(eq(users.email, email));
          const ok =
            u !== undefined && u.disabledAt === null
              ? await verifyPassword(body.password, u.passwordHash)
              : await verifyNobody(body.password);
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
          const keys = await tx
            .select({ id: passkeys.id })
            .from(passkeys)
            .where(eq(passkeys.userId, u.id));
          return {
            token,
            totp: u.totpConfirmedAt !== null,
            passkey: keys.length > 0,
          };
        },
        "anonymous",
      );
      if (outcome === undefined) throw await refuse();
      setCookie(c, SESSION_COOKIE, outcome.token, {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "Strict",
        path: "/",
        maxAge: config.sessionHours * 3600,
      });
      return c.json({
        secondFactor: outcome.totp || outcome.passkey ? "required" : "enrol",
        // What this person has set up, and whether this server offers passkeys at all.
        methods: { totp: outcome.totp, passkey: outcome.passkey },
        passkeysOffered: config.passkeys !== undefined,
      });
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
        // The row keeps only a reference into the secret store (auth/totp-secret.ts).
        const ref = await storeTotpSecret(ctx.secrets, p.userId, base32Decode(secret));
        await tx.update(users).set({ totpSecret: ref }).where(eq(users.id, p.userId));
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
      const wait = await perUser.blocked(p.userId);
      if (wait !== undefined) return tooMany(c, wait);
      const at = now();
      // A new token once the second factor is confirmed: one seen before it, on a shared
      // machine or in a log, does not become a signed-in session.
      const token = newToken();
      const ok = await ctx.mutate(p.orgId, async (tx, audit) => {
        const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
        const key = u?.totpSecret == null ? undefined : await totpKey(ctx.secrets, u.totpSecret);
        const step =
          key === undefined
            ? undefined
            : verifyTotp(key, body.code, at.getTime() / 1000, u?.totpLastStep ?? undefined);
        if (step === undefined) {
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.second-factor.failed",
            subject: `user:${p.userId}`,
          });
          return false;
        }
        // A secret kept in the row itself, from before, moves into the secret store now.
        const moved =
          u?.totpSecret != null && key !== undefined && !isSecretRef(u.totpSecret)
            ? { totpSecret: await storeTotpSecret(ctx.secrets, p.userId, key) }
            : {};
        await tx
          .update(users)
          .set({
            totpLastStep: step,
            ...(u?.totpConfirmedAt ? {} : { totpConfirmedAt: at }),
            ...moved,
          })
          .where(eq(users.id, p.userId));
        await tx
          .update(sessions)
          .set({ secondFactorAt: at, tokenHash: tokenHash(token) })
          .where(eq(sessions.id, p.sessionId));
        await audit({
          actor: `user:${p.userId}`,
          action: "auth.second-factor",
          subject: `user:${p.userId}`,
        });
        return true;
      });
      if (!ok) {
        await perUser.hit(p.userId);
        throw new Problem(401, "Unauthorized", "wrong or reused code");
      }
      const [s] = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({ expiresAt: sessions.expiresAt })
          .from(sessions)
          .where(eq(sessions.id, p.sessionId)),
      );
      setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "Strict",
        path: "/",
        maxAge: Math.max(0, Math.floor(((s?.expiresAt.getTime() ?? 0) - at.getTime()) / 1000)),
      });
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
      method: "post",
      path: "/api/v1/auth/password",
      summary:
        "Change your own password, with the current one and a fresh second factor; your other sessions end",
      access: "read",
      stepUp: true,
      mutating: true,
      tags: ["auth"],
      body: z.strictObject({
        current: z.string().min(1),
        password: z.string().min(MIN_PASSWORD_LENGTH),
      }),
    },
    async (c, body) => {
      const p = ctx.principal(c);
      if (p.kind !== "user") throw new Problem(403, "Forbidden", "a signed-in user only");
      // Wrong current passwords share the user's budget for wrong codes (spec 9.1).
      const wait = await perUser.blocked(p.userId);
      if (wait !== undefined) return tooMany(c, wait);
      if (body.password === body.current) {
        throw new Problem(422, "Unprocessable", "the new password is the same as the current one");
      }
      const passwordHash = await hashPassword(body.password);
      const at = now();
      const ok = await ctx.mutate(p.orgId, async (tx, audit) => {
        const [u] = await tx
          .select({ passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.id, p.userId));
        if (u === undefined || !(await verifyPassword(body.current, u.passwordHash))) {
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.password.change.failed",
            subject: `user:${p.userId}`,
          });
          return false;
        }
        await tx.update(users).set({ passwordHash }).where(eq(users.id, p.userId));
        // Every other session ends: one opened with the old password is not kept.
        await tx
          .update(sessions)
          .set({ revokedAt: at })
          .where(
            and(
              eq(sessions.userId, p.userId),
              isNull(sessions.revokedAt),
              ne(sessions.id, p.sessionId),
            ),
          );
        await audit({
          actor: `user:${p.userId}`,
          action: "auth.password.change",
          subject: `user:${p.userId}`,
        });
        return true;
      });
      if (!ok) {
        await perUser.hit(p.userId);
        throw new Problem(403, "Forbidden", "the current password is wrong");
      }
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
      const [keys, session] = await db.withOrg(p.orgId, async (tx) => [
        await tx.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.userId, p.userId)),
        (
          await tx
            .select({ expiresAt: sessions.expiresAt })
            .from(sessions)
            .where(eq(sessions.id, p.sessionId))
        )[0],
      ]);
      return c.json({
        kind: "user",
        // When this session ends, and the latest it could be made to (spec 9.1).
        sessionExpiresAt: session?.expiresAt.toISOString() ?? null,
        passkeys: keys.length,
        passkeysOffered: config.passkeys !== undefined,
        userId: p.userId,
        email: p.email,
        roles: m?.roles ?? [],
        organization: p.orgId,
        org,
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/session/extend",
      summary: "Keep this session going: it ends sessionHours from now, within its longest life",
      access: "read",
      stepUp: true,
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = ctx.principal(c);
      if (p.kind !== "user") throw new Problem(403, "Forbidden");
      const at = now();
      const expiresAt = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [s] = await tx.select().from(sessions).where(eq(sessions.id, p.sessionId));
          if (s === undefined) throw new Problem(401, "Unauthorized");
          const latest = new Date(s.createdAt.getTime() + config.sessionMaxHours * 3600_000);
          const next = new Date(
            Math.min(at.getTime() + config.sessionHours * 3600_000, latest.getTime()),
          );
          // Nothing to gain: the session is already at the end of its longest life.
          if (next.getTime() <= s.expiresAt.getTime())
            throw new Problem(
              409,
              "Conflict",
              "this session has reached its longest life: sign in again",
              { latest: latest.toISOString() },
            );
          await tx.update(sessions).set({ expiresAt: next }).where(eq(sessions.id, p.sessionId));
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.session.extend",
            subject: `user:${p.userId}`,
            data: { session: p.sessionId, until: next.toISOString() },
          });
          return next;
        },
        `user:${p.userId}`,
      );
      // The cookie lives as long as the session.
      setCookie(c, SESSION_COOKIE, getCookie(c, SESSION_COOKIE) ?? "", {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "Strict",
        path: "/",
        maxAge: Math.max(0, Math.floor((expiresAt.getTime() - at.getTime()) / 1000)),
      });
      return c.json({ expiresAt: expiresAt.toISOString() });
    },
  );

  passkeyRoutes(ctx, perUser, tooMany);
}
