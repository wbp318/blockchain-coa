// VRF keys (spec 6.3, 10.2; plan P7.1): the keys that turn a tracking ID into a batch reference.
// The service makes them and keeps their secrets in the secret store, never showing one. An
// administrator keeps an encrypted backup of each offline, made from a passphrase only they know;
// the operator restores from it if the store ever loses a secret.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  type ScryptOptions,
  scrypt,
} from "node:crypto";
import {
  canonicalBytes,
  generateVrfKey,
  type IssuerRef,
  timestampFromSeconds,
  vrfPublicKey,
} from "@vcoa/core";
import { appendAudit, type Database, type SecretStore, type Tx, vrfKeys } from "@vcoa/db";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { orgContext } from "./org.ts";

export const KEY_ID_RE = /^[a-z0-9-]{1,32}$/;
export const MIN_PASSPHRASE = 12;

/** scrypt at 128 MiB (spec 10.2): slow to guess offline, quick enough to run once. */
const KDF = { alg: "scrypt", cost: 131072, blockSize: 8, parallelism: 1 } as const;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));

/** The offline backup of one VRF key (spec 10.2). */
export const VrfKeyBackupSchema = z.strictObject({
  type: z.literal("vrf-key-backup"),
  v: z.literal(1),
  issuer: z.strictObject({
    chainId: z.number().int().positive(),
    registry: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    issuerId: z.number().int().positive(),
  }),
  keyId: z.string().regex(KEY_ID_RE),
  publicKey: hex(48),
  kdf: z.strictObject({
    alg: z.literal(KDF.alg),
    cost: z.literal(KDF.cost),
    blockSize: z.literal(KDF.blockSize),
    parallelism: z.literal(KDF.parallelism),
    salt: hex(16),
  }),
  cipher: z.strictObject({
    alg: z.literal("aes-256-gcm"),
    iv: hex(12),
    // The 32-byte secret and the 16-byte tag.
    ciphertext: hex(48),
  }),
  createdAt: z.string(),
});
export type VrfKeyBackup = z.infer<typeof VrfKeyBackupSchema>;

/** Why a backup could not be made or opened; the message is safe to show. */
export class BackupError extends Error {
  /** `missing`: no such key. */
  readonly kind: "invalid" | "missing";

  constructor(message: string, kind: "invalid" | "missing" = "invalid") {
    super(message);
    this.kind = kind;
  }
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  const options: ScryptOptions = {
    N: KDF.cost,
    r: KDF.blockSize,
    p: KDF.parallelism,
    maxmem: SCRYPT_MAXMEM,
  };
  return new Promise((resolve, reject) =>
    scrypt(passphrase.normalize("NFC"), salt, 32, options, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

/** Everything but the ciphertext, bound to it as additional authenticated data. */
const aadOf = (b: Omit<VrfKeyBackup, "cipher"> & { cipher: { alg: string; iv: string } }) =>
  Buffer.from(canonicalBytes({ ...b, cipher: { alg: b.cipher.alg, iv: b.cipher.iv } }));

function checkPassphrase(passphrase: string): void {
  if ([...passphrase.normalize("NFC")].length < MIN_PASSPHRASE) {
    throw new BackupError(`the passphrase needs at least ${MIN_PASSPHRASE} characters`);
  }
}

/** Encrypt a VRF secret into a backup document under a passphrase. */
export async function sealBackup(
  secret: Uint8Array,
  about: { issuer: IssuerRef; keyId: string; publicKey: string },
  passphrase: string,
  now: Date,
): Promise<VrfKeyBackup> {
  checkPassphrase(passphrase);
  if (vrfPublicKey(secret) !== about.publicKey) {
    throw new Error(`the secret for VRF key ${about.keyId} does not match its public key`);
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const head = {
    type: "vrf-key-backup" as const,
    v: 1 as const,
    issuer: {
      chainId: about.issuer.chainId,
      registry: about.issuer.registry,
      issuerId: about.issuer.issuerId,
    },
    keyId: about.keyId,
    publicKey: about.publicKey,
    kdf: { ...KDF, salt: salt.toString("hex") },
    createdAt: timestampFromSeconds(Math.floor(now.getTime() / 1000)),
  };
  const cipher = createCipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
  cipher.setAAD(aadOf({ ...head, cipher: { alg: "aes-256-gcm", iv: iv.toString("hex") } }));
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final(), cipher.getAuthTag()]);
  return {
    ...head,
    cipher: { alg: "aes-256-gcm", iv: iv.toString("hex"), ciphertext: ciphertext.toString("hex") },
  };
}

/** Decrypt a backup; checks its form, the passphrase, and that the secret gives its public key. */
export async function openBackup(
  input: unknown,
  passphrase: string,
): Promise<{ backup: VrfKeyBackup; secret: Uint8Array }> {
  const parsed = VrfKeyBackupSchema.safeParse(input);
  if (!parsed.success) throw new BackupError("this is not a VRF key backup");
  const b = parsed.data;
  const body = Buffer.from(b.cipher.ciphertext, "hex");
  let secret: Uint8Array;
  try {
    const key = await deriveKey(passphrase, Buffer.from(b.kdf.salt, "hex"));
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(b.cipher.iv, "hex"));
    decipher.setAAD(aadOf(b));
    decipher.setAuthTag(body.subarray(body.length - 16));
    secret = Uint8Array.from(
      Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]),
    );
  } catch {
    throw new BackupError("wrong passphrase, or the backup has been altered");
  }
  if (vrfPublicKey(secret) !== b.publicKey) {
    throw new BackupError("the secret in the backup does not give its public key");
  }
  return { backup: b, secret };
}

type KeyRow = typeof vrfKeys.$inferSelect;

async function keyRow(tx: Tx, orgId: string, keyId: string): Promise<KeyRow | undefined> {
  const [row] = await tx
    .select()
    .from(vrfKeys)
    .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.keyId, keyId)));
  return row;
}

/** A key's secret, checked against its public key. */
export async function vrfSecret(secrets: SecretStore, row: KeyRow): Promise<Uint8Array> {
  const secret = await secrets.get(row.secretRef);
  if (vrfPublicKey(secret) !== row.publicKey) {
    throw new Error(`the secret for VRF key ${row.keyId} does not match its public key`);
  }
  return secret;
}

/**
 * An encrypted backup of one of the organization's keys. The caller records the export in the
 * audit log (`vrf-key.backup`) before handing it over.
 */
export async function backupVrfKey(
  db: Database,
  secrets: SecretStore,
  orgId: string,
  keyId: string,
  passphrase: string,
  now: Date,
): Promise<VrfKeyBackup> {
  checkPassphrase(passphrase);
  const { row, issuer } = await db.withOrg(orgId, async (tx) => ({
    row: await keyRow(tx, orgId, keyId),
    issuer: (await orgContext(tx, orgId)).issuer,
  }));
  if (row === undefined) throw new BackupError(`no VRF key ${keyId}`, "missing");
  if (row.status === "lost") throw new BackupError(`VRF key ${keyId} is lost`);
  const secret = await vrfSecret(secrets, row);
  return sealBackup(secret, { issuer, keyId, publicKey: row.publicKey }, passphrase, now);
}

/**
 * Put a key's secret back in the store from its backup, when the store has lost it. The backup
 * must be this organization's, for a key it has with the same public key, and not declared lost:
 * a lost key stays lost, since readers have been told so.
 */
export async function restoreVrfKey(
  db: Database,
  secrets: SecretStore,
  orgId: string,
  input: unknown,
  passphrase: string,
  actor: string,
  now: Date,
): Promise<{ keyId: string }> {
  const { backup, secret } = await openBackup(input, passphrase);
  const { row, issuer } = await db.withOrg(orgId, async (tx) => ({
    row: await keyRow(tx, orgId, backup.keyId),
    issuer: (await orgContext(tx, orgId)).issuer,
  }));
  const sameIssuer =
    backup.issuer.chainId === issuer.chainId &&
    backup.issuer.registry.toLowerCase() === issuer.registry.toLowerCase() &&
    backup.issuer.issuerId === issuer.issuerId;
  if (!sameIssuer) throw new BackupError("the backup is for another issuer");
  if (row === undefined || row.publicKey !== backup.publicKey) {
    throw new BackupError(`this organization has no VRF key ${backup.keyId} with that public key`);
  }
  if (row.status === "lost") throw new BackupError(`VRF key ${backup.keyId} was declared lost`);
  const secretRef = await secrets.put(
    `vrf-${orgId}-${backup.keyId}-r${Math.floor(now.getTime() / 1000)}`,
    secret,
  );
  await db.withOrg(orgId, async (tx) => {
    await tx
      .update(vrfKeys)
      .set({ secretRef })
      .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.keyId, backup.keyId)));
    await appendAudit(
      tx,
      orgId,
      { actor, action: "vrf-key.restore", subject: `vrf-key:${backup.keyId}`, data: {} },
      now,
    );
  });
  return { keyId: backup.keyId };
}

/** Create the organization's first VRF key, active at once (it is in no document yet). */
export async function createVrfKey(
  db: Database,
  secrets: SecretStore,
  orgId: string,
  keyId: string,
  now: Date = new Date(),
): Promise<{ keyId: string; publicKey: string }> {
  if (!KEY_ID_RE.test(keyId)) throw new Error("a key id matches ^[a-z0-9-]{1,32}$");
  const activeKey = (tx: Tx) =>
    tx
      .select({ keyId: vrfKeys.keyId })
      .from(vrfKeys)
      .where(and(eq(vrfKeys.orgId, orgId), eq(vrfKeys.status, "active")));
  const [existing] = await db.withOrg(orgId, activeKey);
  if (existing) throw new Error(`VRF key ${existing.keyId} is already active`);
  const { secretKey, publicKey } = generateVrfKey();
  const secretRef = await secrets.put(`vrf-${orgId}-${keyId}`, secretKey);
  await db.withOrg(orgId, async (tx) => {
    // Checked again under the transaction; the insert and its audit entry commit together.
    const [raced] = await activeKey(tx);
    if (raced) throw new Error(`VRF key ${raced.keyId} is already active`);
    await tx
      .insert(vrfKeys)
      .values({ orgId, keyId, publicKey, secretRef, status: "active", validFrom: now });
    await appendAudit(
      tx,
      orgId,
      {
        actor: "operator",
        action: "vrf-key.create",
        subject: `vrf-key:${keyId}`,
        data: { publicKey },
      },
      now,
    );
  });
  return { keyId, publicKey };
}
