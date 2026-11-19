// A lab that moved its records to another chain (spec 8.7), for the tests and the test vectors:
// the lab of World, which recorded an intake and a COA on its old registry, then a new issuer on
// another chain, a metadata document listing both registries, a registry link recorded on each
// (6.5), and a COA for the same batch on the new registry, naming the intake on the old.
import {
  type CoaRecord,
  encodeRegistryLog,
  type Hash,
  type IssuerMetadata,
  type IssuerRef,
  KIND,
  type Log,
  type RegistryEvent,
  ReplayChain,
  recordHash,
  registryLinkHash,
  sha256Hex,
  timestampToSeconds,
  utf8Encode,
  type VerifyDeps,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { ADMIN, BASE_URL, ISSUED, S1, World } from "./world.ts";

export const OLD: IssuerRef = { ...issuer };
export const NEW: IssuerRef = { chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 3 };
export const registryKey = (r: IssuerRef) => `${r.chainId}:${r.registry}`;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
type Body = RegistryEvent extends infer T
  ? T extends unknown
    ? Omit<T, "issuerId">
    : never
  : never;
const zero = "0".repeat(64);
const recorded = (
  hash: Hash,
  kind: number,
  o: { batchRef?: Hash; fileHash?: Hash } = {},
): Body => ({
  name: "Recorded",
  recordHash: hash,
  batchRef: o.batchRef ?? zero,
  kind,
  purpose: kind === KIND.Statement ? 0 : 1,
  fileHash: o.fileHash ?? zero,
  supersedes: zero,
  signer: S1,
});

export class Moved {
  readonly w = new World();
  readonly metadata: IssuerMetadata;
  readonly fileB = utf8Encode("%PDF-1.7\n% the COA recorded after the move\n%%EOF\n");
  readonly coaB: CoaRecord;
  readonly coaBHash: Hash;
  oldEvents: { body: Body; at: number }[] = [];
  newEvents: { body: Body; at: number }[] = [];

  /**
   * `listOld: false`: the lab's metadata leaves the old registry out. `linkOld`, `linkNew`: false
   * leaves that registry's link to the other unrecorded.
   */
  constructor(o: { listOld?: boolean; linkOld?: boolean; linkNew?: boolean } = {}) {
    const md = clone(this.w.metadata);
    md.registries = [
      ...(o.listOld === false
        ? []
        : [
            {
              chainId: OLD.chainId,
              address: OLD.registry,
              issuerId: OLD.issuerId,
              role: "records" as const,
              fromBlock: 100,
              toBlock: 120,
            },
          ]),
      {
        chainId: NEW.chainId,
        address: NEW.registry,
        issuerId: NEW.issuerId,
        role: "records",
        fromBlock: 0,
      },
      ...md.registries.filter((r) => r.role === "seal"),
    ];
    this.metadata = md;

    const coa = clone(this.w.coa);
    coa.issuer = { ...NEW };
    coa.coaId = "4P9KQ2T7VWXYZ0123456789ABD";
    coa.report.number = "TX-2026-00999";
    coa.report.issuedAt = "2026-11-09T15:20:00Z";
    coa.file = { ...coa.file, sha256: sha256Hex(this.fileB), size: this.fileB.length };
    this.coaB = coa;
    this.coaBHash = recordHash(coa);

    if (o.linkOld !== false)
      this.oldEvents.push({
        body: recorded(registryLinkHash(OLD, NEW), KIND.Statement),
        at: ISSUED + 600,
      });
    this.newEvents.push(
      {
        body: {
          name: "IssuerRegistered",
          admin: ADMIN,
          metadataHash: recordHash(md),
          metadataURI: "",
        },
        at: ISSUED + 300,
      },
      {
        body: { name: "SignerSet", signer: S1, validFrom: ISSUED + 300, validUntil: 0 },
        at: ISSUED + 300,
      },
      ...(o.linkNew === false
        ? []
        : [{ body: recorded(registryLinkHash(NEW, OLD), KIND.Statement), at: ISSUED + 700 }]),
      {
        body: recorded(this.coaBHash, KIND.Coa, {
          batchRef: this.w.batchRef,
          fileHash: coa.file.sha256,
        }),
        at: timestampToSeconds(coa.report.issuedAt) + 60,
      },
    );
  }

  /** Each registry's event log, as `chain.registries` in a test vector holds it. */
  logs(): Record<string, Log[]> {
    const encode = (events: { body: Body; at: number; issuerId?: number }[], issuerId: number) =>
      [...events]
        .sort((a, b) => a.at - b.at)
        .map((e, i) =>
          encodeRegistryLog({ ...e.body, issuerId: e.issuerId ?? issuerId } as RegistryEvent, {
            blockNumber: 100 + i,
            logIndex: 0,
            blockTimestamp: e.at,
          }),
        );
    return {
      [registryKey(OLD)]: encode([...this.w.events, ...this.oldEvents], OLD.issuerId),
      [registryKey(NEW)]: encode(this.newEvents, NEW.issuerId),
    };
  }

  deps(served: IssuerMetadata = this.metadata): VerifyDeps {
    const chain = new ReplayChain(this.logs(), { finalizedTimestamp: this.w.finalized });
    const doc = utf8Encode(JSON.stringify(served));
    return {
      chain,
      now: () => this.w.now,
      fetchDocument: async (url) => {
        if (url !== `${BASE_URL}/.well-known/coa-issuer.json`) throw new Error(`404 ${url}`);
        return doc;
      },
    };
  }

  /** As the lab's API serves a bundle after the move: its current metadata, and a batch proof under the record's issuer. */
  bundle(record: CoaRecord, at: IssuerRef) {
    return this.w.bundleFor(record, {
      anchor: {
        ...at,
        txHash: `0x${"9".repeat(64)}`,
        blockNumber: 103,
        recordedAt: "2026-11-09T15:01:00Z",
      },
      batch: { proofs: [{ authority: { ...record.issuer }, keyId: "k1", sigma: this.w.sigma }] },
      issuerMetadata: clone(this.metadata),
    });
  }

  link(record: CoaRecord, at: IssuerRef) {
    return {
      mode: "link" as const,
      id: record.coaId,
      baseUrl: BASE_URL,
      bundle: this.bundle(record, at),
    };
  }
}
