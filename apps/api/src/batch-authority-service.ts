// The shared batch-reference authority as a service (spec 14.1; plan P12.2). In state mode the
// jurisdiction, or a contractor for it, holds one VRF key and returns the proof for a tracking key
// to any licensed lab, so every lab derives the same batch reference for the same batch. This is
// that service: a small process of its own, with no database, that holds the key, knows which
// labs may ask, and answers one question.
//
//   POST /v1/proofs   { scheme, jurisdiction, id }  ->  { authority, keyId, sigma, batchRef }
//
// - Key handling. The VRF secret keys are read from a file the operator controls (`parseKeys`);
//   exactly one is active and signs, a retired key is kept so its public key stays known, and a
//   lost key never signs. A secret key is never logged or served. BLS signatures are unique, so
//   asking twice for one tracking key gives one answer, and asking a later key never moves a batch:
//   a lab keeps the first proof it was given (batches.ts).
// - Access control. Each lab has a credential, a token the operator mints for it (`mintLabToken`);
//   the service keeps only its SHA-256 and the issuer it belongs to. A request without a known
//   token is refused (401); a known lab that is not licensed now is refused (403): by default every
//   credentialed lab is, and a deployment can tie it to the regulator's list (`isLicensed`, see
//   batch-authority-main.ts), so taking a lab off the list takes its access away. A lab is limited
//   to a number of requests a minute (429), and every request is logged without the secret key, the
//   token, or the tracking id in the clear (its hash is enough to see a repeat).
// - The service does not decide who is a party to a lot (that is the lot authority's recorded list,
//   14.1) and does not see any lab's results: it sees a tracking id, and which lab asked.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  generateVrfKey,
  type IssuerRef,
  IssuerRefSchema,
  LicensedLabsSchema,
  normalizeTrackingId,
  sameIssuer,
  signBatchRef,
  type Tracking,
  TrackingSchema,
  vrfPublicKey,
} from "@vcoa/core";
import { Hono } from "hono";
import { z } from "zod";

export type AuthorityKeyStatus = "active" | "retired" | "lost";

export interface AuthorityKey {
  id: string;
  secretKey: Uint8Array;
  status: AuthorityKeyStatus;
}

/** A lab that may ask: its issuer, and the SHA-256 of its token (never the token). */
export interface AuthorityLab {
  issuer: IssuerRef;
  tokenSha256: string;
}

export interface AuthorityLogEntry {
  at: number;
  /** The lab's issuer id, if its token was known. */
  lab?: number;
  outcome: "proved" | "unauthorized" | "unlicensed" | "limited" | "bad-request";
  /** SHA-256 of the normalized tracking id: enough to see a repeat, not to read the id. */
  tracking?: string;
  keyId?: string;
}

export interface AuthorityServiceOptions {
  /** The authority's own issuer: its VRF public key is in its issuer metadata on-chain. */
  authority: IssuerRef;
  keys: AuthorityKey[];
  labs: AuthorityLab[];
  /** Whether a lab may ask now. Default: every credentialed lab. */
  isLicensed?: (issuer: IssuerRef) => boolean | Promise<boolean>;
  /** The authority's issuer metadata, byte for byte, served at /.well-known/coa-issuer.json. */
  metadata?: Uint8Array;
  /** Requests a lab may make a minute. Default 600. */
  perLabPerMinute?: number;
  now?: () => number;
  log?: (e: AuthorityLogEntry) => void;
}

/** An issuer on a command line or in the environment: `<chain id>:<registry>:<issuer id>`. */
export function issuerArg(s: string): IssuerRef {
  const m = /^([0-9]+):(0x[0-9a-fA-F]{40}):([0-9]+)$/.exec(s);
  if (m === null) throw new Error(`an issuer is <chain id>:<registry>:<issuer id>, not ${s}`);
  return {
    chainId: Number(m[1]),
    registry: (m[2] as string).toLowerCase() as IssuerRef["registry"],
    issuerId: Number(m[3]),
  };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The mark of a token this service minted, so a leaked one is recognizable in a scan. */
const TOKEN_PREFIX = "vba_";

/** A new credential for a lab: give the lab `token` once; keep only `tokenSha256`. */
export function mintLabToken(): { token: string; tokenSha256: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, tokenSha256: sha256(token) };
}

const KeysFile = z.strictObject({
  keys: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        secretKey: z.string().regex(/^[0-9a-f]{64}$/),
        status: z.enum(["active", "retired", "lost"]),
      }),
    )
    .min(1),
});

/** The keys file: `{ keys: [{ id, secretKey (64 hex), status }] }`, exactly one active. */
export function parseKeys(raw: unknown): AuthorityKey[] {
  const f = KeysFile.parse(raw);
  const ids = new Set(f.keys.map((k) => k.id));
  if (ids.size !== f.keys.length) throw new Error("key ids must be distinct");
  if (f.keys.filter((k) => k.status === "active").length !== 1) {
    throw new Error("exactly one key must be active");
  }
  return f.keys.map((k) => {
    const secretKey = Uint8Array.from(Buffer.from(k.secretKey, "hex"));
    vrfPublicKey(secretKey); // a key outside the curve's range fails here, not at the first request
    return { id: k.id, secretKey, status: k.status };
  });
}

const LabsFile = z.strictObject({
  labs: z.array(
    z.strictObject({ issuer: IssuerRefSchema, tokenSha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  ),
});

/** The labs file: `{ labs: [{ issuer, tokenSha256 }] }`. */
export function parseLabs(raw: unknown): AuthorityLab[] {
  return LabsFile.parse(raw).labs.map((l) => ({
    issuer: { ...l.issuer, registry: l.issuer.registry.toLowerCase() as IssuerRef["registry"] },
    tokenSha256: l.tokenSha256,
  }));
}

/** The public keys the authority's issuer metadata must carry, by key id. */
export function publicKeys(keys: AuthorityKey[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k.id, vrfPublicKey(k.secretKey)]));
}

const equalHex = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createBatchAuthorityService(o: AuthorityServiceOptions): Hono {
  const active = o.keys.filter((k) => k.status === "active");
  if (active.length !== 1) throw new Error("exactly one key must be active");
  const signer = active[0] as AuthorityKey;
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const limit = o.perLabPerMinute ?? 600;
  const log = o.log ?? (() => {});
  const seen = new Map<string, number[]>();
  const app = new Hono();

  /** Count a request against the lab's minute; false once it is over the limit. */
  const allow = (lab: AuthorityLab): boolean => {
    const key = `${lab.issuer.chainId}:${lab.issuer.registry}:${lab.issuer.issuerId}`;
    const t = now();
    const recent = (seen.get(key) ?? []).filter((x) => x > t - 60);
    if (recent.length >= limit) {
      seen.set(key, recent);
      return false;
    }
    recent.push(t);
    seen.set(key, recent);
    return true;
  };

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.get("/.well-known/coa-issuer.json", (c) =>
    o.metadata === undefined
      ? c.json({ error: "no issuer metadata is configured" }, 404)
      : new Response(Buffer.from(o.metadata), {
          status: 200,
          headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
        }),
  );

  app.post("/v1/proofs", async (c) => {
    const at = now();
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const digest = sha256(token);
    // Every credential is compared, so the time taken does not say which one was close.
    let lab: AuthorityLab | undefined;
    for (const l of o.labs) if (equalHex(l.tokenSha256, digest)) lab = l;
    if (token === "" || lab === undefined) {
      log({ at, outcome: "unauthorized" });
      return c.json({ error: "unknown credential" }, 401);
    }
    const labId = lab.issuer.issuerId;
    if (!(await (o.isLicensed ?? (() => true))(lab.issuer))) {
      log({ at, lab: labId, outcome: "unlicensed" });
      return c.json({ error: "this lab is not licensed now" }, 403);
    }
    if (!allow(lab)) {
      log({ at, lab: labId, outcome: "limited" });
      return c.json({ error: "too many requests" }, 429, { "retry-after": "60" });
    }
    let tracking: Tracking;
    let normalized: string;
    try {
      tracking = TrackingSchema.parse(await c.req.json());
      normalized = normalizeTrackingId(tracking.scheme, tracking.id);
    } catch {
      log({ at, lab: labId, outcome: "bad-request" });
      return c.json({ error: "a tracking key is { scheme, jurisdiction, id }" }, 400);
    }
    // The service normalizes, so a lab cannot get two references for one batch by writing its id
    // two ways; and it signs the normalized key, as a lab with its own keys would (6.3).
    const { sigma, batchRef } = signBatchRef(signer.secretKey, { ...tracking, id: normalized });
    log({
      at,
      lab: labId,
      outcome: "proved",
      tracking: sha256(`${tracking.scheme}|${tracking.jurisdiction}|${normalized}`),
      keyId: signer.id,
    });
    return c.json({ authority: o.authority, keyId: signer.id, sigma, batchRef });
  });

  return app;
}

/** Whether `issuer` is among the labs of a regulator's list (the document `licensed-labs`). */
export function licensedIn(labs: readonly IssuerRef[]): (issuer: IssuerRef) => boolean {
  return (issuer) => labs.some((l) => sameIssuer(l, issuer));
}

/**
 * `isLicensed` from a regulator's list of licensed labs, kept as a file (the document the regulator
 * serves at /public/v1/licensed-labs, `licensed-labs`): read again at most once a minute, so a lab
 * the regulator takes off the list loses its access within the minute. A file that cannot be read
 * or is not such a list licenses nobody: the service fails closed.
 */
export function licensedFromFile(
  read: () => Promise<unknown>,
  now: () => number = () => Math.floor(Date.now() / 1000),
  regulator?: IssuerRef,
): (issuer: IssuerRef) => Promise<boolean> {
  let loaded: { at: number; labs: IssuerRef[] } | undefined;
  return async (issuer) => {
    const t = now();
    if (loaded === undefined || t - loaded.at >= 60) {
      let labs: IssuerRef[] = [];
      try {
        const doc = LicensedLabsSchema.safeParse(await read());
        if (doc.success && (regulator === undefined || sameIssuer(doc.data.regulator, regulator)))
          labs = doc.data.labs;
      } catch {
        labs = [];
      }
      loaded = { at: t, labs };
    }
    return licensedIn(loaded.labs)(issuer);
  };
}

// Key custody (plan P12.2 follow-up). A keys file on disk is the development form. In production
// the keys are one secret in the same sealed store the lab API keeps its VRF keys in (spec 10.2):
// AES-256-GCM under a master key that is held outside the storage, in the operator's vault. A
// secret is written once and never changed, so rotating the keys writes a new secret and the
// service is pointed at it; the old one stays, sealed, for as long as the storage keeps it.

/** The keys file as JSON, for sealing: the same shape `parseKeys` reads. */
export function keysToJson(keys: readonly AuthorityKey[]): string {
  return JSON.stringify({
    keys: keys.map((k) => ({
      id: k.id,
      secretKey: Buffer.from(k.secretKey).toString("hex"),
      status: k.status,
    })),
  });
}

/** Keys for a new authority: one new key, active. */
export function newAuthorityKeys(id: string): { keys: AuthorityKey[]; publicKey: string } {
  const k = generateVrfKey();
  return { keys: [{ id, secretKey: k.secretKey, status: "active" }], publicKey: k.publicKey };
}

/**
 * The keys after a rotation: a new key is active, the one that was active is retired (its public key
 * stays in the issuer metadata, so proofs made under it still check), and the rest are as they were.
 */
export function rotateAuthorityKeys(
  keys: readonly AuthorityKey[],
  id: string,
): { keys: AuthorityKey[]; publicKey: string } {
  if (keys.some((k) => k.id === id)) throw new Error(`there is already a key ${id}`);
  const k = generateVrfKey();
  return {
    keys: [
      ...keys.map((x) => (x.status === "active" ? { ...x, status: "retired" as const } : x)),
      { id, secretKey: k.secretKey, status: "active" as const },
    ],
    publicKey: k.publicKey,
  };
}

/** A store that keeps secrets by name and hands back a reference (the sealed store, or a test's). */
export interface KeyVault {
  put(name: string, secret: Uint8Array): Promise<string>;
  get(ref: string): Promise<Uint8Array>;
}

/** Seal a keys set under a new name; returns the reference to start the service with. */
export async function sealKeys(
  vault: KeyVault,
  name: string,
  keys: readonly AuthorityKey[],
): Promise<string> {
  return vault.put(name, new TextEncoder().encode(keysToJson(keys)));
}

/** Open sealed keys, checked as a keys file is. */
export async function openSealedKeys(vault: KeyVault, ref: string): Promise<AuthorityKey[]> {
  return parseKeys(JSON.parse(new TextDecoder().decode(await vault.get(ref))));
}
