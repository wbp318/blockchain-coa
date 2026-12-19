// Passkeys (spec 9.1): a second factor beside TOTP. Registered by a signed-in person, used at
// sign-in and for a fresh check. The ceremonies are in auth/webauthn.ts; this is who may do what.
//   register/options, register: add a passkey. A user with no second factor yet may (first
//     enrolment, as TOTP); anyone else needs a second factor confirmed in the last few minutes.
//   options, verify: the second factor, in place of a TOTP code: it ends a pending sign-in or
//     refreshes a signed-in session's check, exactly as POST /auth/second-factor does.
//   list, delete: a user's own passkeys; deleting needs a fresh check and never the last factor.
import { randomUUID } from "node:crypto";
import { passkeys, sessions, users } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { SESSION_COOKIE } from "../auth/principal.ts";
import { newToken, tokenHash } from "../auth/tokens.ts";
import {
  b64url,
  newChallenge,
  verifyAssertion,
  verifyRegistration,
  WebAuthnError,
} from "../auth/webauthn.ts";
import { type Env, Problem } from "../http.ts";
import type { Limiter } from "../rate-limit.ts";

const CHALLENGE_SECONDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const B64URL = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(20000);

export function passkeyRoutes(
  ctx: Ctx,
  perUser: Limiter,
  tooMany: (c: Context<Env>, wait: number) => Response,
): void {
  const { app, registry, db, now, config } = ctx;
  const rp = () => {
    if (config.passkeys === undefined)
      throw new Problem(404, "Not found", "passkeys are not set up on this server");
    return config.passkeys;
  };
  const user = (c: Context<Env>) => {
    const p = ctx.principal(c);
    if (p.kind !== "user") throw new Problem(403, "Forbidden");
    return p;
  };

  /** Keep a new challenge on the session, for one ceremony. */
  const issue = async (
    tx: Parameters<Parameters<typeof ctx.mutate>[1]>[0],
    sessionId: string,
  ): Promise<string> => {
    const challenge = newChallenge();
    await tx
      .update(sessions)
      .set({ webauthnChallenge: challenge, webauthnChallengeAt: now() })
      .where(eq(sessions.id, sessionId));
    return challenge;
  };
  /** The session's challenge if it is fresh, and gone either way: one ceremony, one try. */
  const take = async (
    tx: Parameters<Parameters<typeof ctx.mutate>[1]>[0],
    sessionId: string,
  ): Promise<string | undefined> => {
    const [s] = await tx.select().from(sessions).where(eq(sessions.id, sessionId));
    await tx
      .update(sessions)
      .set({ webauthnChallenge: null, webauthnChallengeAt: null })
      .where(eq(sessions.id, sessionId));
    if (s?.webauthnChallenge == null || s.webauthnChallengeAt == null) return undefined;
    const age = (now().getTime() - s.webauthnChallengeAt.getTime()) / 1000;
    return age > CHALLENGE_SECONDS ? undefined : s.webauthnChallenge;
  };
  /** Adding or removing a factor, once a person has one, needs a recent second-factor check. */
  const needFresh = (secondFactorAt: Date | undefined) => {
    const age =
      secondFactorAt === undefined ? Infinity : (now().getTime() - secondFactorAt.getTime()) / 1000;
    if (age > config.stepUpSeconds)
      throw new Problem(401, "Step-up required", "confirm with your second factor again", {
        stepUp: true,
      });
  };

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/passkey/register/options",
      summary: "Start adding a passkey: the options for navigator.credentials.create",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = user(c);
      const relying = rp();
      const out = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
          if (u === undefined) throw new Problem(401, "Unauthorized");
          const mine = await tx.select().from(passkeys).where(eq(passkeys.userId, p.userId));
          if (u.totpConfirmedAt !== null || mine.length > 0) needFresh(p.secondFactorAt);
          const challenge = await issue(tx, p.sessionId);
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.passkey.challenge",
            subject: `user:${p.userId}`,
            data: { for: "register" },
          });
          return { u, mine, challenge };
        },
        `user:${p.userId}`,
      );
      return c.json({
        publicKey: {
          rp: { id: relying.rpId, name: relying.rpName },
          user: {
            id: b64url(new TextEncoder().encode(p.userId)),
            name: p.email,
            displayName: out.u.name,
          },
          challenge: out.challenge,
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          timeout: CHALLENGE_SECONDS * 1000,
          attestation: "none",
          authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
          excludeCredentials: out.mine.map((k) => ({ type: "public-key", id: k.credentialId })),
        },
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/passkey/register",
      summary: "Finish adding a passkey: the browser's answer to the options",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
      body: z.object({
        name: z.string().trim().min(1).max(80),
        clientDataJSON: B64URL,
        attestationObject: B64URL,
      }),
    },
    async (c, body) => {
      const p = user(c);
      const relying = rp();
      const result = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
          const mine = await tx.select().from(passkeys).where(eq(passkeys.userId, p.userId));
          if (u?.totpConfirmedAt !== null || mine.length > 0) needFresh(p.secondFactorAt);
          const challenge = await take(tx, p.sessionId);
          const reject = async (why: string) => {
            await audit({
              actor: `user:${p.userId}`,
              action: "auth.passkey.register.failed",
              subject: `user:${p.userId}`,
              data: { why },
            });
            return { error: why } as const;
          };
          if (challenge === undefined) return reject("no current challenge: start again");
          let r: ReturnType<typeof verifyRegistration>;
          try {
            r = verifyRegistration(body, challenge, relying);
          } catch (e) {
            if (e instanceof WebAuthnError) return reject(e.message);
            throw e;
          }
          const [dup] = await tx
            .select({ id: passkeys.id })
            .from(passkeys)
            .where(eq(passkeys.credentialId, r.credentialId));
          if (dup !== undefined) return reject("this passkey is already registered");
          const id = randomUUID();
          await tx.insert(passkeys).values({
            id,
            orgId: p.orgId,
            userId: p.userId,
            credentialId: r.credentialId,
            publicKey: r.publicKey,
            signCount: r.signCount,
            name: body.name,
            createdAt: now(),
          });
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.passkey.register",
            subject: `user:${p.userId}`,
            data: { passkey: id, name: body.name },
          });
          return { id } as const;
        },
        `user:${p.userId}`,
      );
      if ("error" in result) throw new Problem(400, "Bad request", result.error);
      return c.json({ id: result.id, name: body.name });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/passkey/options",
      summary: "Start a passkey check: the options for navigator.credentials.get",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = user(c);
      const relying = rp();
      const wait = await perUser.blocked(p.userId);
      if (wait !== undefined) return tooMany(c, wait);
      const out = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const mine = await tx.select().from(passkeys).where(eq(passkeys.userId, p.userId));
          if (mine.length === 0) throw new Problem(409, "Conflict", "no passkey is registered");
          const challenge = await issue(tx, p.sessionId);
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.passkey.challenge",
            subject: `user:${p.userId}`,
            data: { for: "check" },
          });
          return { mine, challenge };
        },
        `user:${p.userId}`,
      );
      return c.json({
        publicKey: {
          challenge: out.challenge,
          rpId: relying.rpId,
          timeout: CHALLENGE_SECONDS * 1000,
          userVerification: "required",
          allowCredentials: out.mine.map((k) => ({ type: "public-key", id: k.credentialId })),
        },
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/auth/passkey/verify",
      summary: "Confirm the second factor with a passkey: completes sign-in or steps up",
      access: "pending-session",
      mutating: true,
      tags: ["auth"],
      body: z.object({
        credentialId: B64URL,
        clientDataJSON: B64URL,
        authenticatorData: B64URL,
        signature: B64URL,
      }),
    },
    async (c, body) => {
      const p = user(c);
      const relying = rp();
      const wait = await perUser.blocked(p.userId);
      if (wait !== undefined) return tooMany(c, wait);
      const at = now();
      // A new token once the second factor is confirmed, as with a TOTP code.
      const token = newToken();
      const ok = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const failed = async (why: string) => {
            await audit({
              actor: `user:${p.userId}`,
              action: "auth.second-factor.failed",
              subject: `user:${p.userId}`,
              data: { method: "passkey", why },
            });
            return false;
          };
          const challenge = await take(tx, p.sessionId);
          if (challenge === undefined) return failed("no current challenge");
          const [k] = await tx
            .select()
            .from(passkeys)
            .where(
              and(eq(passkeys.credentialId, body.credentialId), eq(passkeys.userId, p.userId)),
            );
          if (k === undefined) return failed("unknown passkey");
          let counter: number;
          try {
            counter = verifyAssertion(body, k, challenge, relying).signCount;
          } catch (e) {
            if (e instanceof WebAuthnError) return failed(e.message);
            throw e;
          }
          await tx
            .update(passkeys)
            .set({ signCount: counter, lastUsedAt: at })
            .where(eq(passkeys.id, k.id));
          await tx
            .update(sessions)
            .set({ secondFactorAt: at, tokenHash: tokenHash(token) })
            .where(eq(sessions.id, p.sessionId));
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.second-factor",
            subject: `user:${p.userId}`,
            data: { method: "passkey", passkey: k.id },
          });
          return true;
        },
        `user:${p.userId}`,
      );
      if (!ok) {
        await perUser.hit(p.userId);
        throw new Problem(401, "Unauthorized", "the passkey check failed");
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
      method: "get",
      path: "/api/v1/auth/passkeys",
      summary: "The signed-in user's passkeys",
      access: "pending-session",
      mutating: false,
      tags: ["auth"],
    },
    async (c) => {
      const p = user(c);
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select({
            id: passkeys.id,
            name: passkeys.name,
            createdAt: passkeys.createdAt,
            lastUsedAt: passkeys.lastUsedAt,
          })
          .from(passkeys)
          .where(eq(passkeys.userId, p.userId))
          .orderBy(passkeys.createdAt),
      );
      return c.json({ items: rows });
    },
  );

  registry.add(
    app,
    {
      method: "delete",
      path: "/api/v1/auth/passkeys/:id",
      summary: "Remove one of the signed-in user's passkeys (not their last second factor)",
      access: "read",
      stepUp: true,
      mutating: true,
      tags: ["auth"],
    },
    async (c) => {
      const p = user(c);
      const id = c.req.param("id") ?? "";
      if (!UUID.test(id)) throw new Problem(404, "Not found", "no such passkey");
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const mine = await tx.select().from(passkeys).where(eq(passkeys.userId, p.userId));
          if (!mine.some((k) => k.id === id))
            throw new Problem(404, "Not found", "no such passkey");
          const [u] = await tx.select().from(users).where(eq(users.id, p.userId));
          if (mine.length === 1 && u?.totpConfirmedAt === null)
            throw new Problem(
              409,
              "Conflict",
              "this is your only second factor: add another first",
            );
          await tx.delete(passkeys).where(eq(passkeys.id, id));
          await audit({
            actor: `user:${p.userId}`,
            action: "auth.passkey.remove",
            subject: `user:${p.userId}`,
            data: { passkey: id },
          });
        },
        `user:${p.userId}`,
      );
      return c.json({ ok: true });
    },
  );
}
