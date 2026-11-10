// Creating a user outside a request: the operator's first admin for an organization.
import { randomUUID } from "node:crypto";
import { type Database, memberships, users } from "@vcoa/db";
import { appendAudit } from "./audit.ts";
import { hashPassword } from "./auth/password.ts";
import type { Role } from "./auth/principal.ts";

export async function createUser(
  db: Database,
  orgId: string,
  u: { email: string; name: string; password: string; roles: Role[] },
  actor: string,
  now: Date = new Date(),
): Promise<string> {
  const id = randomUUID();
  const passwordHash = await hashPassword(u.password);
  const email = u.email.trim().toLowerCase();
  await db.withOrg(orgId, async (tx) => {
    await tx.insert(users).values({ id, orgId, email, name: u.name, passwordHash, createdAt: now });
    await tx.insert(memberships).values({ orgId, userId: id, roles: u.roles, createdAt: now });
    await appendAudit(
      tx,
      orgId,
      { actor, action: "user.create", subject: `user:${id}`, data: { email, roles: u.roles } },
      now,
    );
  });
  return id;
}
