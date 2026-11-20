// The organization's signing key (spec 10.2). In production it is a key in the cloud key service
// (`kms:<key id>`, plan P8.1), which signs and never hands the key out; in development a key in the
// secret store (`secret:<ref>`).
import { randomUUID } from "node:crypto";
import { coaRegistryAbi, LocalKeySigner, type Signer } from "@vcoa/chain";
import { appendAudit, type Database, pastRecordsOf, type SecretStore, signers } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import { bytesToHex, hexToBytes } from "viem";
import { generatePrivateKey } from "viem/accounts";
import type { ViemChainPort } from "./chain.ts";
import { type KeyService, KmsSigner } from "./kms-signer.ts";

export interface WorkerOrg {
  id: string;
  slug: string;
  chainId: number;
  registry: `0x${string}`;
  issuerId: number;
  settings: Record<string, unknown>;
  /**
   * "seal": the organization as its own sealer on the seal chain (spec 8.5), whose operations are
   * its seals. "past": a records registry it used before it moved to another chain (8.7), where
   * changes to its old records go. Otherwise the organization on its records chain.
   */
  role?: "records" | "seal" | "past";
  /** Where its seals are recorded, when it seals; and the block its first seal starts at. */
  seal?: { chainId: number; registry: `0x${string}`; issuerId: number; fromBlock: number };
}

export type SignerFor = (org: WorkerOrg) => Promise<Signer | undefined>;

/**
 * The organization's active signer on its chain: through the key service for a `kms:` key, from
 * the secret store for a development `secret:` key. Either way its address must be the one
 * registered, so a key reference pointed at the wrong key signs nothing.
 */
export function orgSigners(db: Database, secrets: SecretStore, keys?: KeyService): SignerFor {
  const cache = new Map<string, Signer>();
  return async (org) => {
    const [row] = await db.withOrg(org.id, (tx) =>
      tx
        .select()
        .from(signers)
        .where(and(eq(signers.chainId, org.chainId), eq(signers.status, "active"))),
    );
    if (row === undefined) return undefined;
    const hit = cache.get(row.keyRef);
    if (hit) return hit;
    let signer: Signer;
    if (row.keyRef.startsWith("kms:")) {
      if (keys === undefined) throw new Error(`signer ${row.address} needs the key service`);
      signer = await KmsSigner.create(keys, row.keyRef.slice(4));
    } else if (row.keyRef.startsWith("secret:")) {
      signer = new LocalKeySigner(bytesToHex(await secrets.get(row.keyRef.slice(7))));
    } else {
      throw new Error(`signer ${row.address} has an unknown key reference`);
    }
    if (signer.address !== row.address) {
      throw new Error(`the key for ${row.address} does not match its address`);
    }
    cache.set(row.keyRef, signer);
    return signer;
  };
}

async function addSigner(
  db: Database,
  orgId: string,
  chainId: number,
  address: `0x${string}`,
  keyRef: string,
  now: Date,
): Promise<void> {
  await db.withOrg(orgId, async (tx) => {
    const [active] = await tx
      .select({ address: signers.address })
      .from(signers)
      .where(and(eq(signers.chainId, chainId), eq(signers.status, "active")));
    if (active !== undefined) {
      throw new Error(`signer ${active.address} is already active on chain ${chainId}`);
    }
    // A key used before on this chain is never a new signer there: an invalidated one can never be
    // authorized again (spec 7.3), and an ended one comes back with signer:reactivate.
    const before = await tx
      .select({ status: signers.status })
      .from(signers)
      .where(and(eq(signers.chainId, chainId), eq(signers.address, address)));
    if (before.some((r) => r.status === "invalidated"))
      throw new Error(
        `signer ${address} was invalidated on chain ${chainId} and can never sign again`,
      );
    if (before.length > 0)
      throw new Error(
        `signer ${address} was ended on chain ${chainId}: signer:reactivate brings it back`,
      );
    await tx.insert(signers).values({
      id: randomUUID(),
      orgId,
      chainId,
      address,
      keyRef,
      status: "active",
      createdAt: now,
    });
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "signer.create",
        subject: `signer:${address}`,
        data: { chainId, keyService: keyRef.startsWith("kms:") },
      },
      now,
    );
  });
}

/**
 * Production: register a key already made in the key service (key spec ECC_SECG_P256K1, usable
 * only by the worker's role) as the organization's signer. Its address comes from the key. The
 * issuer admin must still authorize it on-chain (setSigner).
 */
export async function registerKmsSigner(
  db: Database,
  keys: KeyService,
  orgId: string,
  chainId: number,
  keyId: string,
  now: Date = new Date(),
): Promise<{ address: `0x${string}` }> {
  const signer = await KmsSigner.create(keys, keyId);
  await addSigner(db, orgId, chainId, signer.address, `kms:${keyId}`, now);
  return { address: signer.address };
}

/**
 * Development only: a new signing key in the secret store, registered as the organization's
 * active signer. The issuer admin must still authorize it on-chain (setSigner).
 */
export async function createDevSigner(
  db: Database,
  secrets: SecretStore,
  orgId: string,
  chainId: number,
  now: Date = new Date(),
): Promise<{ address: `0x${string}` }> {
  const key = generatePrivateKey();
  const signer = new LocalKeySigner(key);
  const ref = await secrets.put(`signer-${chainId}-${signer.address.slice(2)}`, hexToBytes(key));
  await addSigner(db, orgId, chainId, signer.address, `secret:${ref}`, now);
  return { address: signer.address };
}

/**
 * The organization's active signer on another chain too: one signing address for the records
 * chain and the seal chain (spec 10.2), the same key behind both. The issuer admin authorizes it
 * there as well (setSigner on the seal chain's registry).
 */
export async function addSignerChain(
  db: Database,
  orgId: string,
  fromChainId: number,
  toChainId: number,
  now: Date = new Date(),
): Promise<{ address: `0x${string}` }> {
  const [row] = await db.withOrg(orgId, (tx) =>
    tx
      .select()
      .from(signers)
      .where(and(eq(signers.chainId, fromChainId), eq(signers.status, "active"))),
  );
  if (row === undefined) throw new Error(`no active signer on chain ${fromChainId}`);
  const address = row.address as `0x${string}`;
  await addSigner(db, orgId, toChainId, address, row.keyRef, now);
  return { address };
}

/**
 * Record in the service that the issuer admin has ended or invalidated a signer on a chain (spec
 * 7.3; runbooks RB-03 and RB-04), once the chain shows it: the worker stops using it there, and a
 * new key can be registered. `at` is its validUntil, or its invalidFrom. Audited.
 */
export async function retireSigner(
  db: Database,
  orgId: string,
  chainId: number,
  address: string,
  how: "ended" | "invalidated",
  at: Date,
  now: Date = new Date(),
): Promise<void> {
  const who = address.toLowerCase();
  await db.withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(signers)
      .where(and(eq(signers.chainId, chainId), eq(signers.address, who)));
    if (row === undefined) throw new Error(`no signer ${who} on chain ${chainId}`);
    if (row.status === "invalidated") throw new Error(`signer ${who} is already invalidated`);
    await tx
      .update(signers)
      .set(
        how === "ended"
          ? { status: "ended", validUntil: at }
          : { status: "invalidated", invalidFrom: at },
      )
      .where(eq(signers.id, row.id));
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "signer.retire",
        subject: `signer:${who}`,
        data: { chainId, as: how, at: at.toISOString() },
      },
      now,
    );
  });
}

/** A signer as the registry holds it (7.3): Unix seconds, 0 for none. */
export interface SignerOnChain {
  validFrom: number;
  validUntil: number;
  invalidFrom: number;
}

/**
 * Make an ended signer the active one on a chain again (runbook RB-03, "Back out"): for a rotation
 * abandoned after the operator recorded the old key's end. Only once the chain shows the key
 * authorized with no end, which the issuer admin restores with `setSigner(issuer, key, 0, 0)`;
 * never an invalidated key, which can never sign again (spec 7.3); and only while no other signer
 * is active there. Audited.
 */
export async function reactivateSigner(
  db: Database,
  orgId: string,
  chainId: number,
  address: string,
  onChain: SignerOnChain,
  now: Date = new Date(),
): Promise<void> {
  const who = address.toLowerCase();
  const nowSec = Math.floor(now.getTime() / 1000);
  if (onChain.invalidFrom !== 0)
    throw new Error(
      `the registry on chain ${chainId} shows ${who} invalidated from ${iso(onChain.invalidFrom)}: it can never sign again; record it with signer:retire --invalidated`,
    );
  if (onChain.validFrom === 0 || onChain.validFrom > nowSec)
    throw new Error(`the registry on chain ${chainId} does not authorize ${who} now`);
  if (onChain.validUntil !== 0)
    throw new Error(
      `the registry on chain ${chainId} still ends ${who} at ${iso(onChain.validUntil)}: the issuer admin first clears it with setSigner(issuer, ${who}, 0, 0)`,
    );
  await db.withOrg(orgId, async (tx) => {
    const rows = await tx.select().from(signers).where(eq(signers.chainId, chainId));
    const active = rows.find((r) => r.status === "active");
    if (active?.address === who)
      throw new Error(`signer ${who} is already active on chain ${chainId}`);
    if (active !== undefined)
      throw new Error(
        `signer ${active.address} is active on chain ${chainId}: once the issuer admin has ended it there, record that with signer:retire first`,
      );
    const row = rows.find((r) => r.address === who);
    if (row === undefined) throw new Error(`no signer ${who} on chain ${chainId}`);
    if (row.status === "invalidated")
      throw new Error(`signer ${who} was invalidated on chain ${chainId} and can never sign again`);
    await tx
      .update(signers)
      .set({ status: "active", validUntil: null })
      .where(eq(signers.id, row.id));
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "signer.reactivate",
        subject: `signer:${who}`,
        data: { chainId, ...(row.validUntil ? { endedAt: row.validUntil.toISOString() } : {}) },
      },
      now,
    );
  });
}

const iso = (sec: number) => new Date(sec * 1000).toISOString();

/** A signer as the registry on `port`'s chain holds it, for `reactivateSigner`. */
export async function signerOnChain(
  port: ViemChainPort,
  registry: `0x${string}`,
  issuerId: number,
  address: string,
): Promise<SignerOnChain> {
  const s = await port.client.readContract({
    address: registry,
    abi: coaRegistryAbi,
    functionName: "getSigner",
    args: [BigInt(issuerId), address as `0x${string}`],
  });
  return {
    validFrom: Number(s.validFrom),
    validUntil: Number(s.validUntil),
    invalidFrom: Number(s.invalidFrom),
  };
}

/** What `planSignerChain` needs of an organization: its chains and registries. */
export interface OrgChains {
  slug: string;
  chainId: number;
  registry: string;
  issuerId: number;
  sealChainId: number | null;
  sealRegistry: string | null;
  sealIssuerId: number | null;
  settings: unknown;
}

/**
 * For `signer:add-chain`: which chain's active key goes onto `chainId`, and the registry there
 * where the issuer admin authorizes it. One signing address on every chain (spec 10.2):
 * - the seal chain takes the records chain's key;
 * - after a move (8.7), the new records chain takes the key of the chain the lab left;
 * - a chain the lab moved from takes the records chain's key, so that after a new key the
 *   changes to the records there can still be made (runbooks RB-03, RB-04).
 */
export function planSignerChain(
  org: OrgChains,
  chainId: number,
): { fromChainId: number; target: { chainId: number; registry: string; issuerId: number } } {
  const past = pastRecordsOf(org.settings);
  if (chainId === org.chainId) {
    const left = past.at(-1);
    if (left === undefined)
      throw new Error(
        `chain ${chainId} is ${org.slug}'s records chain, where a key is registered with signer:register-kms`,
      );
    return {
      fromChainId: left.chainId,
      target: { chainId, registry: org.registry, issuerId: org.issuerId },
    };
  }
  if (chainId === org.sealChainId && org.sealRegistry !== null && org.sealIssuerId !== null)
    return {
      fromChainId: org.chainId,
      target: { chainId, registry: org.sealRegistry, issuerId: org.sealIssuerId },
    };
  const from = past.find((p) => p.chainId === chainId);
  if (from !== undefined)
    return {
      fromChainId: org.chainId,
      target: { chainId, registry: from.registry, issuerId: from.issuerId },
    };
  throw new Error(
    `chain ${chainId} is not one of ${org.slug}'s: neither its seal chain (set it with org:sealer) nor a records chain it moved to or from`,
  );
}
