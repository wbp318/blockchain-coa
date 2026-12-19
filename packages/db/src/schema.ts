// Typed table definitions for queries. migrations/*.sql is the source of truth; a test checks
// that every column here exists in the migrated database with the same name.
import {
  bigint,
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  chainId: integer("chain_id").notNull(),
  registry: text("registry").notNull(),
  issuerId: bigint("issuer_id", { mode: "number" }).notNull(),
  domain: text("domain").notNull(),
  verifyBaseUrl: text("verify_base_url").notNull(),
  profile: text("profile").notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull(),
  createdAt: ts("created_at").notNull(),
  /** The sealer (spec 8.5): where this organization's seals are recorded. All or none. */
  sealChainId: integer("seal_chain_id"),
  sealRegistry: text("seal_registry"),
  sealIssuerId: bigint("seal_issuer_id", { mode: "number" }),
  /** The block in which the issuer was registered on the records chain: the first seal's start. */
  sealFromBlock: bigint("seal_from_block", { mode: "number" }),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  totpSecret: text("totp_secret"),
  totpConfirmedAt: ts("totp_confirmed_at"),
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  disabledAt: ts("disabled_at"),
  createdAt: ts("created_at").notNull(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    roles: text("roles").array().notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  secondFactorAt: ts("second_factor_at"),
  /** The challenge made for this session's next passkey ceremony, used once (migration 0019). */
  webauthnChallenge: text("webauthn_challenge"),
  webauthnChallengeAt: ts("webauthn_challenge_at"),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

/** A passkey of a user (spec 9.1; migration 0019): the public half of an ES256 credential. */
export const passkeys = pgTable("passkeys", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  credentialId: text("credential_id").notNull(),
  publicKey: text("public_key").notNull(),
  signCount: bigint("sign_count", { mode: "number" }).notNull(),
  name: text("name").notNull(),
  createdAt: ts("created_at").notNull(),
  lastUsedAt: ts("last_used_at"),
});

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull(),
  scopes: text("scopes").array().notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull(),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
});

export const signers = pgTable("signers", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull(),
  chainId: integer("chain_id").notNull(),
  address: text("address").notNull(),
  keyRef: text("key_ref").notNull(),
  validFrom: ts("valid_from"),
  validUntil: ts("valid_until"),
  invalidFrom: ts("invalid_from"),
  status: text("status").notNull(),
  createdAt: ts("created_at").notNull(),
});

export const vrfKeys = pgTable(
  "vrf_keys",
  {
    orgId: uuid("org_id").notNull(),
    keyId: text("key_id").notNull(),
    publicKey: text("public_key").notNull(),
    secretRef: text("secret_ref").notNull(),
    status: text("status").notNull(),
    validFrom: ts("valid_from").notNull(),
    lostAt: ts("lost_at"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.keyId] })],
);

export const batches = pgTable(
  "batches",
  {
    orgId: uuid("org_id").notNull(),
    scheme: text("scheme").notNull(),
    jurisdiction: text("jurisdiction").notNull(),
    normalizedId: text("normalized_id").notNull(),
    keyId: text("key_id").notNull(),
    sigma: text("sigma").notNull(),
    batchRef: text("batch_ref").notNull(),
    firstSeen: ts("first_seen").notNull(),
    onChain: boolean("on_chain").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.scheme, t.jurisdiction, t.normalizedId, t.keyId] })],
);

/** A shared batch authority's proof per tracking key (spec 14.1; migration 0012). */
export const authorityBatches = pgTable(
  "authority_batches",
  {
    orgId: uuid("org_id").notNull(),
    scheme: text("scheme").notNull(),
    jurisdiction: text("jurisdiction").notNull(),
    normalizedId: text("normalized_id").notNull(),
    authority: jsonb("authority")
      .$type<{ chainId: number; registry: string; issuerId: number }>()
      .notNull(),
    keyId: text("key_id").notNull(),
    sigma: text("sigma").notNull(),
    batchRef: text("batch_ref").notNull(),
    firstSeen: ts("first_seen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.scheme, t.jurisdiction, t.normalizedId] })],
);

/** A lot authority's list of a lot's parties, recorded as a Statement (spec 14.1; migration 0015). */
export const lotParties = pgTable(
  "lot_parties",
  {
    orgId: uuid("org_id").notNull(),
    batchRef: text("batch_ref").notNull(),
    recordHash: text("record_hash").notNull(),
    document: jsonb("document").notNull(),
    state: text("state").$type<"active" | "revoked">().notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.recordHash] })],
);

/**
 * A document an issuer vouches for by recording its hash as a Statement: a regulator's list of
 * licensed labs, a transparency report, a brand acknowledgment (spec 14; migration 0017).
 */
export const statementDocs = pgTable(
  "statement_docs",
  {
    orgId: uuid("org_id").notNull(),
    recordHash: text("record_hash").notNull(),
    type: text("type").$type<"licensed-labs" | "transparency-report" | "brand-ack">().notNull(),
    subject: text("subject").notNull(),
    document: jsonb("document").notNull(),
    state: text("state").$type<"active" | "revoked">().notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.recordHash] })],
);

export const intakes = pgTable(
  "intakes",
  {
    orgId: uuid("org_id").notNull(),
    intakeId: text("intake_id").notNull(),
    record: jsonb("record").notNull(),
    recordHash: text("record_hash").notNull(),
    batchRef: text("batch_ref"),
    purpose: text("purpose").notNull(),
    receivedAt: ts("received_at").notNull(),
    state: text("state").notNull(),
    revocation: jsonb("revocation"),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.intakeId] })],
);

export const coas = pgTable(
  "coas",
  {
    orgId: uuid("org_id").notNull(),
    coaId: text("coa_id").notNull(),
    state: text("state").notNull(),
    draft: jsonb("draft"),
    record: jsonb("record"),
    recordHash: text("record_hash"),
    fileSha256: text("file_sha256"),
    /** Stamped mode: the original's hash, before the service added the QR code (migration 0008). */
    fileSourceSha256: text("file_source_sha256"),
    fileKey: text("file_key"),
    fileName: text("file_name"),
    fileSize: bigint("file_size", { mode: "number" }),
    intakeId: text("intake_id"),
    noIntakeReason: text("no_intake_reason"),
    supersedesCoaId: text("supersedes_coa_id"),
    submittedBy: text("submitted_by"),
    submittedAt: ts("submitted_at"),
    approvedBy: text("approved_by"),
    approvedAt: ts("approved_at"),
    revocation: jsonb("revocation"),
    supersession: jsonb("supersession"),
    batchRef: text("batch_ref"),
    unpublishedAt: ts("unpublished_at"),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.coaId] })],
);

export const chainOps = pgTable("chain_ops", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  /** The chain it is sent to: the organization's records chain, or its seal chain. */
  chainId: integer("chain_id").notNull(),
  op: text("op").notNull(),
  recordHash: text("record_hash").notNull(),
  payload: jsonb("payload").notNull(),
  state: text("state").notNull(),
  txHash: text("tx_hash"),
  nonce: bigint("nonce", { mode: "number" }),
  blockNumber: bigint("block_number", { mode: "number" }),
  blockHash: text("block_hash"),
  attempts: integer("attempts").notNull(),
  nextAttemptAt: ts("next_attempt_at").notNull(),
  error: text("error"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
  txId: bigint("tx_id", { mode: "number" }),
});

export const chainRecords = pgTable(
  "chain_records",
  {
    orgId: uuid("org_id").notNull(),
    recordHash: text("record_hash").notNull(),
    kind: integer("kind").notNull(),
    txHash: text("tx_hash").notNull(),
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
    blockHash: text("block_hash").notNull(),
    recordedAt: ts("recorded_at").notNull(),
    finalizedAt: ts("finalized_at"),
    effective: integer("effective"),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.recordHash] })],
);

export const evidenceBatches = pgTable(
  "evidence_batches",
  {
    orgId: uuid("org_id").notNull(),
    id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity(),
    root: text("root"),
    size: integer("size").notNull(),
    state: text("state").notNull(),
    createdAt: ts("created_at").notNull(),
    closedAt: ts("closed_at"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.id] })],
);

export const evidenceLeaves = pgTable(
  "evidence_leaves",
  {
    orgId: uuid("org_id").notNull(),
    leafHash: text("leaf_hash").notNull(),
    leaf: jsonb("leaf").notNull(),
    batchId: bigint("batch_id", { mode: "number" }),
    leafIndex: integer("leaf_index"),
    proof: jsonb("proof"),
    createdAt: ts("created_at").notNull(),
    /** Order of storing: the batch takes waiting leaves in creation order (6.4). */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.leafHash] })],
);

export const seals = pgTable(
  "seals",
  {
    orgId: uuid("org_id").notNull(),
    sealHash: text("seal_hash").notNull(),
    document: jsonb("document").notNull(),
    fromBlock: bigint("from_block", { mode: "number" }).notNull(),
    toBlock: bigint("to_block", { mode: "number" }).notNull(),
    chainId: integer("chain_id").notNull(),
    txHash: text("tx_hash"),
    /** queued, recorded, finalized; or failed, which the next seal does not follow. */
    state: text("state").notNull(),
    createdAt: ts("created_at").notNull(),
    blockNumber: bigint("block_number", { mode: "number" }),
    recordedAt: ts("recorded_at"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.sealHash] })],
);

export const sealLeaves = pgTable(
  "seal_leaves",
  {
    orgId: uuid("org_id").notNull(),
    sealHash: text("seal_hash").notNull(),
    leafIndex: integer("leaf_index").notNull(),
    log: jsonb("log").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.sealHash, t.leafIndex] })],
);

export const auditLog = pgTable(
  "audit_log",
  {
    orgId: uuid("org_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    at: text("at").notNull(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    subject: text("subject").notNull(),
    data: jsonb("data").notNull(),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.seq] })],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    orgId: uuid("org_id").notNull(),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    response: jsonb("response").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/** One fixed window of a request limit, shared by every API instance (migration 0018). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: ts("window_start").notNull(),
  count: integer("count").notNull(),
});

export const chainTxs = pgTable("chain_txs", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  chainId: integer("chain_id").notNull(),
  signer: text("signer").notNull(),
  nonce: bigint("nonce", { mode: "number" }).notNull(),
  txHash: text("tx_hash").notNull(),
  raw: text("raw").notNull(),
  maxFeePerGas: numeric("max_fee_per_gas").notNull(),
  maxPriorityFeePerGas: numeric("max_priority_fee_per_gas").notNull(),
  state: text("state").notNull(),
  sentAt: ts("sent_at").notNull(),
  blockNumber: bigint("block_number", { mode: "number" }),
  blockHash: text("block_hash"),
  gasUsed: numeric("gas_used"),
  effectiveGasPrice: numeric("effective_gas_price"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

export const alerts = pgTable("alerts", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  kind: text("kind").notNull(),
  severity: text("severity").notNull(),
  message: text("message").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  dedupeKey: text("dedupe_key"),
  createdAt: ts("created_at").notNull(),
  acknowledgedAt: ts("acknowledged_at"),
  acknowledgedBy: text("acknowledged_by"),
  /** When the worker wrote it to the structured log for the operator (plan P8.7). */
  reportedAt: ts("reported_at"),
});

/** The signer's balance as the worker last saw it (migration 0007). */
export const signerBalances = pgTable(
  "signer_balances",
  {
    orgId: uuid("org_id").notNull(),
    chainId: integer("chain_id").notNull(),
    address: text("address").notNull(),
    balanceWei: numeric("balance_wei").notNull(),
    weekSpendWei: numeric("week_spend_wei").notNull(),
    checkedAt: ts("checked_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.chainId] })],
);

export const chainCursors = pgTable(
  "chain_cursors",
  {
    orgId: uuid("org_id").notNull(),
    chainId: integer("chain_id").notNull(),
    name: text("name").notNull(),
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.chainId, t.name] })],
);

export const schema = {
  organizations,
  users,
  memberships,
  sessions,
  apiKeys,
  signers,
  vrfKeys,
  authorityBatches,
  lotParties,
  statementDocs,
  batches,
  intakes,
  coas,
  chainOps,
  chainRecords,
  evidenceBatches,
  evidenceLeaves,
  seals,
  sealLeaves,
  auditLog,
  idempotencyKeys,
  rateLimits,
  passkeys,
  chainTxs,
  alerts,
  chainCursors,
};
