// Creating an organization: an operator task (spec 5.1). Version 1 has no UI for it.
import { randomUUID } from "node:crypto";
import { getProfile, isAddress } from "@vcoa/core";
import { appendAudit } from "./audit.ts";
import type { Database } from "./database.ts";
import { organizations } from "./schema.ts";

export interface NewOrganization {
  slug: string;
  name: string;
  chainId: number;
  registry: string;
  issuerId: number;
  domain: string;
  verifyBaseUrl: string;
  profile?: string;
}

export async function createOrganization(
  db: Database,
  o: NewOrganization,
  now: Date = new Date(),
): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(o.slug))
    throw new Error("slug: lowercase letters, digits, hyphens");
  const registry = o.registry.toLowerCase();
  if (!isAddress(registry)) throw new Error("registry: an address");
  if (!Number.isSafeInteger(o.chainId) || o.chainId < 1) throw new Error("chainId: a chain id");
  if (!Number.isSafeInteger(o.issuerId) || o.issuerId < 1) throw new Error("issuerId: at least 1");
  const profile = o.profile ?? "generic";
  getProfile(profile); // throws for an unknown profile
  const id = randomUUID();
  await db.asSystem(async (tx) => {
    await tx.insert(organizations).values({
      id,
      slug: o.slug,
      name: o.name,
      chainId: o.chainId,
      registry,
      issuerId: o.issuerId,
      domain: o.domain,
      verifyBaseUrl: o.verifyBaseUrl.replace(/\/+$/, ""),
      profile,
      settings: {},
      createdAt: now,
    });
    await appendAudit(
      tx,
      id,
      {
        actor: "operator",
        action: "org.create",
        subject: `org:${id}`,
        data: { slug: o.slug, chainId: o.chainId, registry, issuerId: o.issuerId, profile },
      },
      now,
    );
  });
  return id;
}
