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
  /**
   * When the lab revoked the registry link (spec 6.5) on both sides: verifiers no longer accept
   * the records there as the lab's. The registry stays here, so changes to those records are
   * still sent to it.
   */
  unlinkedAt?: string;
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

/** The reason code a revoked registry link carries: "other" (spec 7.2). */
const LINK_REVOKED_REASON = 255;

/**
 * Revoke the registry link between the organization's current registry and a past one (spec 6.5,
 * 8.7; runbook RB-08, "Back out"): a revoke of each side's link record is queued, the past
 * registry is marked unlinked in the settings so the issuer document the console prepares stops
 * listing it, and its chain stays in the worker's rounds so changes to the records on it, and
 * the revocations themselves, are still sent there. Nothing is deleted: the links stay on the
 * chains as revoked records.
 */
export async function revokeRegistryLink(
  db: Database,
  orgId: string,
  chainId: number,
  now: Date = new Date(),
): Promise<{ links: { onCurrent: string; onPast: string }; past: PastRecordsRegistry }> {
  return db.asSystem(async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
    if (org === undefined) throw new Error(`no organization ${orgId}`);
    const all = pastRecordsOf(org.settings);
    const at = all.findIndex((p) => p.chainId === chainId);
    const past = all[at];
    if (past === undefined)
      throw new Error(`chain ${chainId} holds no past registry of this organization`);
    if (past.unlinkedAt !== undefined)
      throw new Error(`the link to the registry on chain ${chainId} is already revoked`);
    const current = {
      chainId: org.chainId,
      registry: org.registry.toLowerCase(),
      issuerId: org.issuerId,
    };
    const old = { chainId: past.chainId, registry: past.registry, issuerId: past.issuerId };
    const onCurrent = registryLinkHash(current as IssuerRef, old as IssuerRef);
    const onPast = registryLinkHash(old as IssuerRef, current as IssuerRef);
    const unlinked: PastRecordsRegistry = { ...past, unlinkedAt: now.toISOString() };
    await tx
      .update(organizations)
      .set({
        settings: {
          ...(org.settings as Record<string, unknown>),
          pastRecords: all.map((p, i) => (i === at ? unlinked : p)),
        },
      })
      .where(eq(organizations.id, orgId));
    const payload = { reasonCode: LINK_REVOKED_REASON, reasonHash: ZERO };
    await enqueueChainOp(
      tx,
      orgId,
      { op: "revoke", recordHash: onCurrent, payload },
      now,
      current.chainId,
    );
    await enqueueChainOp(
      tx,
      orgId,
      { op: "revoke", recordHash: onPast, payload },
      now,
      past.chainId,
    );
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "org.records.unlink",
        subject: `org:${orgId}`,
        data: { current, past: old, links: { onCurrent, onPast } },
      },
      now,
    );
    return { links: { onCurrent, onPast }, past: unlinked };
  });
}
