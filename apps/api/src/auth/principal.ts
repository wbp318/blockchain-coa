// Who is calling: a signed-in user or an API key, always inside one organization.
import { apiKeys, type Database, memberships, organizations, sessions, users } from "@vcoa/db";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Perm } from "../http.ts";
import { tokenHash } from "./tokens.ts";

export type Role = "receiver" | "publisher" | "approver" | "admin" | "auditor";
export type Scope = "intake:write" | "coa:write" | "coa:publish" | "evidence:write" | "read";

/** What each role may do (spec 9.1). Every role may read. */
export const ROLE_PERMS: Record<Role, Perm[]> = {
  receiver: ["intake:write", "read"],
  publisher: ["coa:write", "read"],
  approver: ["coa:publish", "read"],
  admin: ["admin", "read"],
  auditor: ["read"],
};

export type Principal =
  | {
      kind: "user";
      orgId: string;
      userId: string;
      sessionId: string;
      email: string;
      roles: Role[];
      perms: Set<Perm>;
      secondFactorAt: Date | undefined;
    }
  | { kind: "apiKey"; orgId: string; keyId: string; perms: Set<Perm>; scopes: Scope[] };

/** The actor recorded in the audit log. */
export function actorOf(p: Principal): string {
  return p.kind === "user" ? `user:${p.userId}` : `apikey:${p.keyId}`;
}

export const SESSION_COOKIE = "vcoa_session";

/** Resolve a session token. Sessions are found by token hash, then read inside their org. */
export async function sessionPrincipal(
  db: Database,
  token: string,
  now: Date,
): Promise<Principal | undefined> {
  const hash = tokenHash(token);
  const found = await db.asSystem((tx) =>
    tx
      .select({ id: sessions.id, orgId: sessions.orgId })
      .from(sessions)
      .where(
        and(eq(sessions.tokenHash, hash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)),
      )
      .limit(1),
  );
  const s = found[0];
  if (s === undefined) return undefined;
  return db.withOrg(s.orgId, async (tx) => {
    const [row] = await tx
      .select({
        sessionId: sessions.id,
        userId: users.id,
        email: users.email,
        disabledAt: users.disabledAt,
        secondFactorAt: sessions.secondFactorAt,
        roles: memberships.roles,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .leftJoin(memberships, eq(memberships.userId, users.id))
      .where(eq(sessions.id, s.id));
    if (row === undefined || row.disabledAt !== null) return undefined;
    const roles = (row.roles ?? []) as Role[];
    return {
      kind: "user",
      orgId: s.orgId,
      userId: row.userId,
      sessionId: row.sessionId,
      email: row.email,
      roles,
      perms: new Set(roles.flatMap((r) => ROLE_PERMS[r] ?? [])),
      secondFactorAt: row.secondFactorAt ?? undefined,
    };
  });
}

/** Resolve an API key. Keys never carry the admin permission. */
export async function apiKeyPrincipal(
  db: Database,
  key: string,
  now: Date,
): Promise<Principal | undefined> {
  const hash = tokenHash(key);
  const [k] = await db.asSystem((tx) =>
    tx
      .select({ id: apiKeys.id, orgId: apiKeys.orgId, scopes: apiKeys.scopes })
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, hash), isNull(apiKeys.revokedAt)))
      .limit(1),
  );
  if (k === undefined) return undefined;
  await db.withOrg(k.orgId, (tx) =>
    tx.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, k.id)),
  );
  const scopes = k.scopes as Scope[];
  const perms = new Set<Perm>(scopes.filter((s): s is Perm & Scope => s !== "evidence:write"));
  return { kind: "apiKey", orgId: k.orgId, keyId: k.id, perms, scopes };
}

/** Whether the organization lets an API key with coa:publish approve without a person (9.1). */
export async function autoPublishEnabled(db: Database, orgId: string): Promise<boolean> {
  const [o] = await db.withOrg(orgId, (tx) =>
    tx.select({ settings: organizations.settings }).from(organizations),
  );
  return o?.settings?.["autoPublish"] === true;
}
