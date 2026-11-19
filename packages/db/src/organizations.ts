// Creating an organization: an operator task (spec 5.1). Version 1 has no UI for it.
import { randomUUID } from "node:crypto";
import { getProfile, type IssuerRef, isAddress, registryLinkHash } from "@vcoa/core";
import { eq } from "drizzle-orm";
import { appendAudit } from "./audit.ts";
import { enqueueChainOp } from "./chain-ops.ts";
import type { Database } from "./database.ts";
import { organizations } from "./schema.ts";

const ZERO = "0".repeat(64);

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

/** A records registry the organization used before it moved (spec 8.7), kept in its settings. */
export interface PastRecordsRegistry {
  chainId: number;
  registry: string;
  issuerId: number;
  /** The last block of the old chain the organization recorded new records in. */
  toBlock: number;
  /** Where its chain of seals started: the block its issuer was registered on that chain. */
  fromBlock?: number;
}

/** The organization's past records registries, from its settings. */
export function pastRecordsOf(settings: unknown): PastRecordsRegistry[] {
  const v = (settings as { pastRecords?: unknown } | null)?.pastRecords;
  return Array.isArray(v) ? (v as PastRecordsRegistry[]) : [];
}

/**
 * Move an organization's records to another chain (spec 8.7; runbook RB-08): new records go to
 * the new registry from now on; the old one is kept, so that changes to the records on it are
 * made there; and a registry link (6.5) is queued on each, naming the other, so verifiers accept
 * both. The worker must have endpoints for both chains, and the service's signer must be
 * authorized on the new registry. Operations are routed by chain, so the new registry must be on
 * another chain than the old one and the seal chain.
 */
export async function moveRecordsChain(
  db: Database,
  orgId: string,
  to: { chainId: number; registry: string; issuerId: number; fromBlock?: number },
  oldToBlock: number,
  now: Date = new Date(),
): Promise<{ from: PastRecordsRegistry; links: { onNew: string; onOld: string } }> {
  const registry = to.registry.toLowerCase();
  if (!isAddress(registry)) throw new Error("registry: an address");
  if (!Number.isSafeInteger(to.chainId) || to.chainId < 1) throw new Error("chainId: a chain id");
  if (!Number.isSafeInteger(to.issuerId) || to.issuerId < 1)
    throw new Error("issuerId: at least 1");
  if (!Number.isSafeInteger(oldToBlock) || oldToBlock < 0) throw new Error("toBlock: a block");
  return db.asSystem(async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
    if (org === undefined) throw new Error(`no organization ${orgId}`);
    const past = pastRecordsOf(org.settings);
    if (to.chainId === org.chainId)
      throw new Error("the new registry must be on another chain: operations are routed by chain");
    if (to.chainId === org.sealChainId) throw new Error("the new registry is on the seal chain");
    if (past.some((p) => p.chainId === to.chainId))
      throw new Error(`chain ${to.chainId} already holds a past registry of this organization`);
    // A lab that seals starts the new registry's chain of seals at its registration (8.5).
    if (org.sealChainId !== null && (to.fromBlock === undefined || to.fromBlock < 0))
      throw new Error("fromBlock: the block the issuer was registered on the new chain");
    const from: PastRecordsRegistry = {
      chainId: org.chainId,
      registry: org.registry.toLowerCase(),
      issuerId: org.issuerId,
      toBlock: oldToBlock,
      ...(org.sealFromBlock === null ? {} : { fromBlock: org.sealFromBlock }),
    };
    const oldRef = { chainId: from.chainId, registry: from.registry, issuerId: from.issuerId };
    const newRef = { chainId: to.chainId, registry, issuerId: to.issuerId };
    await tx
      .update(organizations)
      .set({
        chainId: to.chainId,
        registry,
        issuerId: to.issuerId,
        ...(org.sealChainId === null ? {} : { sealFromBlock: to.fromBlock as number }),
        // What the chain showed of the old registry is no longer the console's: the worker
        // records the new registry's signer and document as it sees them.
        settings: {
          ...Object.fromEntries(
            Object.entries(org.settings as Record<string, unknown>).filter(
              ([k]) => k !== "signerOnChain" && k !== "issuerMetadataOnChain",
            ),
          ),
          pastRecords: [...past, from],
        },
      })
      .where(eq(organizations.id, orgId));
    // Each registry vouches for the other: a Statement whose hash is the link document's.
    const statement = {
      kind: 4 as const,
      purpose: 0,
      batchRef: ZERO,
      fileHash: ZERO,
      supersedes: ZERO,
    };
    const onNew = registryLinkHash(newRef as IssuerRef, oldRef as IssuerRef);
    const onOld = registryLinkHash(oldRef as IssuerRef, newRef as IssuerRef);
    await enqueueChainOp(
      tx,
      orgId,
      { op: "record", recordHash: onNew, payload: statement },
      now,
      to.chainId,
    );
    await enqueueChainOp(
      tx,
      orgId,
      { op: "record", recordHash: onOld, payload: statement },
      now,
      from.chainId,
    );
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "org.records.move",
        subject: `org:${orgId}`,
        data: { from: { ...from }, to: { ...newRef }, links: { onNew, onOld } },
      },
      now,
    );
    return { from, links: { onNew, onOld } };
  });
}
