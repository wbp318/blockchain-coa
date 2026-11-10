// A complete, in-memory world for verification tests: one issuer on one registry, a VRF key,
// issuer metadata, an intake, a COA with its PDF bytes, and the registry's event log.
import { hexToBytes } from "@noble/hashes/utils.js";
import {
  type Address,
  type CoaRecord,
  encodeRegistryLog,
  type Hash,
  type IntakeRecord,
  type IssuerMetadata,
  KIND,
  type Log,
  type RegistryEvent,
  ReplayChain,
  recordHash,
  sha256Hex,
  signBatchRef,
  type TrustConfig,
  timestampToSeconds,
  utf8Encode,
  type VerifyDeps,
  vrfPublicKey,
} from "../src/index.ts";
import { coaRecord, intakeRecord, issuer, issuerMetadata } from "./fixtures.ts";

export const SK = hexToBytes("263dbd792f5b1be47ed85f8938c0f29586af0d3ac7b977f21c278fe1462040e3");
export const ADMIN: Address = `0x${"aa".repeat(20)}`;
export const S1: Address = `0x${"01".repeat(20)}`;
export const S2: Address = `0x${"02".repeat(20)}`;
export const ISSUED = timestampToSeconds("2026-11-09T15:00:00Z");
export const RECEIVED = timestampToSeconds("2026-11-08T16:00:00Z");
export const BASE_URL = "https://verify.examplelab.com";
export const REGISTRY_KEY = `${issuer.chainId}:${issuer.registry}`;

type Body = RegistryEvent extends infer T
  ? T extends unknown
    ? Omit<T, "issuerId">
    : never
  : never;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class World {
  readonly tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" } as const;
  readonly sigma: string;
  readonly batchRef: Hash;
  metadata: IssuerMetadata;
  readonly file = utf8Encode("%PDF-1.7\n% a stand-in for a real COA\n%%EOF\n");
  readonly intake: IntakeRecord;
  readonly intakeHash: Hash;
  readonly coa: CoaRecord;
  readonly coaHash: Hash;
  readonly events: { body: Body; at: number; issuerId?: number }[] = [];
  now = ISSUED + 2 * 3600;
  finalized = ISSUED + 3600;
  fetchable = true;

  constructor() {
    const { sigma, batchRef } = signBatchRef(SK, this.tracking);
    this.sigma = sigma;
    this.batchRef = batchRef;
    this.metadata = issuerMetadata() as IssuerMetadata;
    (this.metadata.vrfKeys[0] as { publicKey: string }).publicKey = vrfPublicKey(SK);
    this.intake = intakeRecord() as IntakeRecord;
    this.intakeHash = recordHash(this.intake);
    const coa = coaRecord() as CoaRecord;
    coa.sample.intake = { recordHash: this.intakeHash };
    coa.file = { ...coa.file, sha256: sha256Hex(this.file), size: this.file.length };
    this.coa = coa;
    this.coaHash = recordHash(coa);

    this.push(
      {
        name: "IssuerRegistered",
        admin: ADMIN,
        metadataHash: recordHash(this.metadata),
        metadataURI: "",
      },
      ISSUED - 10 * 86400,
    );
    this.push(
      { name: "SignerSet", signer: S1, validFrom: ISSUED - 9 * 86400, validUntil: 0 },
      ISSUED - 9 * 86400,
    );
    this.record(this.intakeHash, KIND.Intake, { batchRef, at: RECEIVED + 600 });
    this.record(this.coaHash, KIND.Coa, {
      batchRef,
      fileHash: this.coa.file.sha256,
      at: ISSUED + 60,
    });
  }

  /** Replace the metadata the issuer registered with. */
  registerWith(md: IssuerMetadata): void {
    this.metadata = md;
    const reg = this.events[0];
    if (reg?.body.name === "IssuerRegistered")
      reg.body = { ...reg.body, metadataHash: recordHash(md) };
  }

  push(body: Body, at: number, issuerId = issuer.issuerId): void {
    this.events.push({ body, at, issuerId });
  }

  record(
    hash: Hash,
    kind: number,
    o: {
      batchRef?: Hash;
      fileHash?: Hash;
      supersedes?: Hash;
      purpose?: number;
      at: number;
      signer?: Address;
    },
  ): void {
    const zero = "0".repeat(64);
    this.push(
      {
        name: "Recorded",
        recordHash: hash,
        batchRef: o.batchRef ?? zero,
        kind,
        purpose: o.purpose ?? (kind === KIND.EvidenceRoot ? 0 : 1),
        fileHash: o.fileHash ?? zero,
        supersedes: o.supersedes ?? zero,
        signer: o.signer ?? S1,
      },
      o.at,
    );
  }

  logs(): Log[] {
    const sorted = [...this.events].sort((a, b) => a.at - b.at);
    return sorted.map((e, i) =>
      encodeRegistryLog({ ...e.body, issuerId: e.issuerId ?? issuer.issuerId } as RegistryEvent, {
        blockNumber: 100 + i,
        logIndex: 0,
        blockTimestamp: e.at,
      }),
    );
  }

  deps(): VerifyDeps {
    const chain = new ReplayChain(
      { [REGISTRY_KEY]: this.logs() },
      { finalizedTimestamp: this.finalized },
    );
    const doc = utf8Encode(JSON.stringify(this.metadata, null, 2));
    return {
      chain,
      now: () => this.now,
      fetchDocument: async (url) => {
        if (!this.fetchable) throw new Error("connection refused");
        if (url !== `${BASE_URL}/.well-known/coa-issuer.json`) throw new Error(`404 ${url}`);
        return doc;
      },
    };
  }

  trust(over: Partial<TrustConfig> = {}): TrustConfig {
    return { issuer: { ...issuer }, resolvedFromDomain: false, ...over };
  }

  bundleFor(record: CoaRecord | IntakeRecord, over: Record<string, unknown> = {}) {
    const hash = recordHash(record);
    return {
      type: record.type === "coa" ? "coa-bundle" : "intake-bundle",
      v: 1,
      record: clone(record),
      recordHash: hash,
      anchor: {
        chainId: issuer.chainId,
        registry: issuer.registry,
        issuerId: issuer.issuerId,
        txHash: `0x${"9".repeat(64)}`,
        blockNumber: 103,
        recordedAt: "2026-11-09T15:01:00Z",
      },
      batch: { proofs: [{ authority: { ...issuer }, keyId: "k1", sigma: this.sigma }] },
      issuerMetadata: clone(this.metadata),
      ...over,
    };
  }

  bundle(over: Record<string, unknown> = {}) {
    return this.bundleFor(this.coa, over);
  }

  linkInput(bundle: unknown = this.bundle()) {
    return { mode: "link" as const, id: this.coa.coaId, baseUrl: BASE_URL, bundle };
  }
}
