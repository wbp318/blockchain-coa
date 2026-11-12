// Creating an organization: an operator task (spec 5.1). Version 1 has no UI for it.
import { randomUUID } from "node:crypto";
import { getProfile, isAddress } from "@vcoa/core";
import { eq } from "drizzle-orm";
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

export interface Sealer {
  /** The seal chain: Ethereum mainnet in production (spec 8.1). */
  chainId: number;
  registry: string;
  /** The organization's own issuer on the seal chain (8.5, "Who seals"). */
  issuerId: number;
  /** The block in which its issuer was registered on the records chain. */
  fromBlock: number;
}

/**
 * Make an organization seal its records into the seal chain (spec 8.5): an operator task, once the
 * lab has registered its issuer there and authorized the service's signer. The issuer document
 * then lists the seal registry, which is how verifiers find the sealer.
 */
export async function setSealer(
  db: Database,
  orgId: string,
  s: Sealer,
  now: Date = new Date(),
): Promise<void> {
  const registry = s.registry.toLowerCase();
  if (!isAddress(registry)) throw new Error("registry: an address");
  if (!Number.isSafeInteger(s.chainId) || s.chainId < 1) throw new Error("chainId: a chain id");
  if (!Number.isSafeInteger(s.issuerId) || s.issuerId < 1) throw new Error("issuerId: at least 1");
  if (!Number.isSafeInteger(s.fromBlock) || s.fromBlock < 0) throw new Error("fromBlock: a block");
  await db.asSystem(async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
    if (org === undefined) throw new Error(`no organization ${orgId}`);
    if (org.chainId === s.chainId)
      throw new Error("the seal chain must differ from the records chain");
    await tx
      .update(organizations)
      .set({
        sealChainId: s.chainId,
        sealRegistry: registry,
        sealIssuerId: s.issuerId,
        sealFromBlock: s.fromBlock,
      })
      .where(eq(organizations.id, orgId));
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "org.sealer.set",
        subject: `org:${orgId}`,
        data: { chainId: s.chainId, registry, issuerId: s.issuerId, fromBlock: s.fromBlock },
      },
      now,
    );
  });
}
