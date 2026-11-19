// The organization's signing key (spec 10.2). In production it is a key in the cloud key service
// (`kms:<key id>`, plan P8.1), which signs and never hands the key out; in development a key in the
// secret store (`secret:<ref>`).
import { randomUUID } from "node:crypto";
import { LocalKeySigner, type Signer } from "@vcoa/chain";
import { appendAudit, type Database, type SecretStore, signers } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import { bytesToHex, hexToBytes } from "viem";
import { generatePrivateKey } from "viem/accounts";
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
