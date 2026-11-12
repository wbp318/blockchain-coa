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
