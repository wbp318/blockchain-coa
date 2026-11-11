// The organization's signing key (spec 10.2). Production signs through the cloud key service
// behind the Signer interface (P8.1); until then a development key lives in the secret store.
import { randomUUID } from "node:crypto";
import { LocalKeySigner, type Signer } from "@vcoa/chain";
import { appendAudit, type Database, type SecretStore, signers } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import { bytesToHex, hexToBytes } from "viem";
import { generatePrivateKey } from "viem/accounts";

export interface WorkerOrg {
  id: string;
  slug: string;
  chainId: number;
  registry: `0x${string}`;
  issuerId: number;
  settings: Record<string, unknown>;
}

export type SignerFor = (org: WorkerOrg) => Promise<Signer | undefined>;

/** The organization's active signer on its chain, its key read from the secret store. */
export function secretStoreSigners(db: Database, secrets: SecretStore): SignerFor {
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
    if (!row.keyRef.startsWith("secret:")) {
      throw new Error(`signer key ${row.keyRef} needs the key service (plan P8.1)`);
    }
    const signer = new LocalKeySigner(bytesToHex(await secrets.get(row.keyRef.slice(7))));
    if (signer.address !== row.address) {
      throw new Error(`the stored key for ${row.address} does not match its address`);
    }
    cache.set(row.keyRef, signer);
    return signer;
  };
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
  await db.withOrg(orgId, async (tx) => {
    await tx.insert(signers).values({
      id: randomUUID(),
      orgId,
      chainId,
      address: signer.address,
      keyRef: `secret:${ref}`,
      status: "active",
      createdAt: now,
    });
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "signer.create",
        subject: `signer:${signer.address}`,
        data: { chainId },
      },
      now,
    );
  });
  return { address: signer.address };
}
