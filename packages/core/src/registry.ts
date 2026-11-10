// The registry's state as a reader sees it (spec 7.2, 7.3), effective status as a pure
// function of raw fields, strict decoding of registry event logs, and replay: rebuilding an
// issuer's state from its event log and block timestamps (8.5, invariant I10).
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { ProtocolError } from "./errors.ts";
import type { Address, Hash } from "./scalars.ts";
import type { Log } from "./schemas.ts";
import { utf8DecodeStrict, utf8Encode } from "./utf8.ts";

export const KIND = { None: 0, Intake: 1, Coa: 2, EvidenceRoot: 3, Statement: 4, Seal: 5 } as const;
export const STATUS = { None: 0, Active: 1, Superseded: 2, Revoked: 3 } as const;
export const EFFECTIVE = { None: 0, Active: 1, Superseded: 2, Revoked: 3, Void: 4 } as const;
export type KindCode = (typeof KIND)[keyof typeof KIND];
export type StatusCode = (typeof STATUS)[keyof typeof STATUS];
export type EffectiveCode = (typeof EFFECTIVE)[keyof typeof EFFECTIVE];

export const ZERO_HASH: Hash = "0".repeat(64);
export const ZERO_ADDRESS: Address = `0x${"0".repeat(40)}`;

/** Times are Unix seconds (uint40 on-chain). */
export interface SignerState {
  validFrom: number;
  validUntil: number;
  invalidFrom: number;
}
export interface StatusChange {
  ref: Hash;
  at: number;
  by: Address;
  reasonCode: number;
}
export interface Reattest {
  signer: Address;
  at: number;
}
export interface RecordFields {
  batchRef: Hash;
  fileHash: Hash;
  supersedes: Hash;
  recordedAt: number;
  signer: Address;
  kind: number;
  status: number;
  purpose: number;
}
/** The fields effective status depends on. */
export interface RawRecordView {
  kind: number;
  status: number;
  recordedAt: number;
  signer: Address;
  change: StatusChange;
  reattest: Reattest;
}
export type SignerLookup = (signer: Address) => SignerState;

// ---------------------------------------------------------------------------
// 7.3

/** A signer may write at time `t`. */
export function canWrite(s: SignerState, t: number): boolean {
  return (
    s.validFrom !== 0 &&
    s.validFrom <= t &&
    (s.validUntil === 0 || t < s.validUntil) &&
    s.invalidFrom === 0
  );
}

/** An action by `by` at time `t` is void when `by` was invalidated from `t` or earlier. */
export function isVoidAction(signerOf: SignerLookup, by: Address, t: number): boolean {
  const invalidFrom = signerOf(by).invalidFrom;
  return invalidFrom !== 0 && t >= invalidFrom;
}

/** A record is void when its creation is void and no re-attestation that is not void exists. */
export function isVoidRecord(v: RawRecordView, signerOf: SignerLookup): boolean {
  if (!isVoidAction(signerOf, v.signer, v.recordedAt)) return false;
  const re = v.reattest;
  return re.signer === ZERO_ADDRESS || isVoidAction(signerOf, re.signer, re.at);
}

/** Effective status (7.3), by the first rule that applies. */
export function effectiveStatus(v: RawRecordView, signerOf: SignerLookup): EffectiveCode {
  if (v.kind === KIND.None) return EFFECTIVE.None;
  if (isVoidRecord(v, signerOf)) return EFFECTIVE.Void;
  if (v.status === STATUS.Active) return EFFECTIVE.Active;
  if (isVoidAction(signerOf, v.change.by, v.change.at)) return EFFECTIVE.Active;
  return v.status as EffectiveCode;
}

// ---------------------------------------------------------------------------
// Events (7.4)

type AbiType = "uint64" | "uint40" | "uint8" | "address" | "bytes32" | "string";
type Param = readonly [name: string, type: AbiType, indexed: boolean];

const EVENTS = {
  IssuerRegistered: [
    ["issuerId", "uint64", true],
    ["admin", "address", true],
    ["metadataHash", "bytes32", false],
    ["metadataURI", "string", false],
  ],
  IssuerMetadataUpdated: [
    ["issuerId", "uint64", true],
    ["metadataHash", "bytes32", false],
    ["metadataURI", "string", false],
  ],
  IssuerAdminTransferStarted: [
    ["issuerId", "uint64", true],
    ["newAdmin", "address", true],
  ],
  IssuerAdminTransferred: [
    ["issuerId", "uint64", true],
    ["previousAdmin", "address", true],
    ["newAdmin", "address", true],
  ],
  SignerSet: [
    ["issuerId", "uint64", true],
    ["signer", "address", true],
    ["validFrom", "uint40", false],
    ["validUntil", "uint40", false],
  ],
  SignerInvalidated: [
    ["issuerId", "uint64", true],
    ["signer", "address", true],
    ["invalidFrom", "uint40", false],
  ],
  Recorded: [
    ["issuerId", "uint64", true],
    ["recordHash", "bytes32", true],
    ["batchRef", "bytes32", true],
    ["kind", "uint8", false],
    ["purpose", "uint8", false],
    ["fileHash", "bytes32", false],
    ["supersedes", "bytes32", false],
    ["signer", "address", false],
  ],
  Reattested: [
    ["issuerId", "uint64", true],
    ["recordHash", "bytes32", true],
    ["signer", "address", false],
  ],
  Revoked: [
    ["issuerId", "uint64", true],
    ["recordHash", "bytes32", true],
    ["reasonCode", "uint8", false],
    ["reasonHash", "bytes32", false],
    ["by", "address", false],
  ],
} as const satisfies Record<string, readonly Param[]>;

export type EventName = keyof typeof EVENTS;

/** Event signatures as the ABI writes them (enums are uint8). */
export const EVENT_SIGNATURES = Object.fromEntries(
  Object.entries(EVENTS).map(([name, params]) => [
    name,
    `${name}(${params.map((p) => p[1]).join(",")})`,
  ]),
) as Record<EventName, string>;

/** keccak-256 of each signature: the first topic of each event. Fixed constants (6.1). */
export const EVENT_TOPICS: Record<EventName, string> = {
  IssuerRegistered: "c4fb92daead11d6f97f0278882b9559549a22b51ec87fb457a442c3201eb822e",
  IssuerMetadataUpdated: "28863a212bba50880b59627e3a41cc57028fef438f77a3f70bc6ae7d6e8c6176",
  IssuerAdminTransferStarted: "ff84036d4ffd5ca0dbc98956f77d9cb8fafe26845160901e476495c81b728930",
  IssuerAdminTransferred: "24fee4549a570049dcde5a4fb8ef4e833fd029d9823b65869bcde02671e546e1",
  SignerSet: "176175f838ef29621f7b3b157eb9e4e747eca2bfe6b8c3cb5cbe74ec34bd0f47",
  SignerInvalidated: "2e7f6796a7a694cc81dc07a5a1fe9c7834c25629872daf68593072de8083f4e8",
  Recorded: "900b79f1c853d38cfcdb72113bca33f420f977696713147d534837d557502547",
  Reattested: "43eb7b9356f2b8219ae5fd3a8f5b98e128983faf7d3f661e591a3143e99b14fa",
  Revoked: "dc86ddfd704c9f7a29f6f4cb56e6e924dc07155f8b6058dc167f434a8f7ba811",
};

const NAME_BY_TOPIC = new Map(Object.entries(EVENT_TOPICS).map(([n, t]) => [t, n as EventName]));

export type RegistryEvent =
  | {
      name: "IssuerRegistered";
      issuerId: number;
      admin: Address;
      metadataHash: Hash;
      metadataURI: string;
    }
  | { name: "IssuerMetadataUpdated"; issuerId: number; metadataHash: Hash; metadataURI: string }
  | { name: "IssuerAdminTransferStarted"; issuerId: number; newAdmin: Address }
  | {
      name: "IssuerAdminTransferred";
      issuerId: number;
      previousAdmin: Address;
      newAdmin: Address;
    }
  | { name: "SignerSet"; issuerId: number; signer: Address; validFrom: number; validUntil: number }
  | { name: "SignerInvalidated"; issuerId: number; signer: Address; invalidFrom: number }
  | {
      name: "Recorded";
      issuerId: number;
      recordHash: Hash;
      batchRef: Hash;
      kind: number;
      purpose: number;
      fileHash: Hash;
      supersedes: Hash;
      signer: Address;
    }
  | { name: "Reattested"; issuerId: number; recordHash: Hash; signer: Address }
  | {
      name: "Revoked";
      issuerId: number;
      recordHash: Hash;
      reasonCode: number;
      reasonHash: Hash;
      by: Address;
    };

export interface LogPosition {
  blockNumber: number;
  logIndex: number;
  blockTimestamp: number;
}
export type DecodedEvent = RegistryEvent & LogPosition;

const MAX_BITS: Record<Exclude<AbiType, "bytes32" | "string" | "address">, bigint> = {
  uint64: 64n,
  uint40: 40n,
  uint8: 8n,
};

function word(n: bigint): string {
  return n.toString(16).padStart(64, "0");
}

function encodeStatic(type: AbiType, v: unknown): string {
  switch (type) {
    case "bytes32":
      return v as string;
    case "address":
      return (v as string).slice(2).padStart(64, "0");
    default:
      return word(BigInt(v as number));
  }
}

function decodeStatic(type: AbiType, w: string, name: string): string | number {
  const range = (what: string): never => {
    throw new ProtocolError("log.range", `${name}: ${what}`);
  };
  if (type === "bytes32") return w;
  if (type === "address") {
    if (!w.startsWith("0".repeat(24))) range("address has nonzero high bytes");
    return `0x${w.slice(24)}`;
  }
  const n = BigInt(`0x${w}`);
  if (n >> MAX_BITS[type as keyof typeof MAX_BITS] !== 0n) range(`exceeds ${type}`);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) range("exceeds the safe integer range");
  return Number(n);
}

/** ABI-encode a registry event as a log at the given position. For tests and vectors. */
export function encodeRegistryLog(e: RegistryEvent, at: LogPosition): Log {
  const params = EVENTS[e.name] as readonly Param[];
  const values = e as unknown as Record<string, unknown>;
  const topics = [EVENT_TOPICS[e.name]];
  const head: string[] = [];
  const tail: string[] = [];
  const dataParams = params.filter((p) => !p[2]);
  for (const [name, type, indexed] of params) {
    if (indexed) topics.push(encodeStatic(type, values[name]));
  }
  for (const [name, type] of dataParams) {
    if (type === "string") {
      const bytes = utf8Encode(values[name] as string);
      head.push(word(BigInt(32 * dataParams.length + tail.join("").length / 2)));
      const hex = bytesToHex(bytes);
      tail.push(word(BigInt(bytes.length)) + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0"));
    } else {
      head.push(encodeStatic(type, values[name]));
    }
  }
  return { ...at, topics, data: head.join("") + tail.join("") };
}

/**
 * Decode a registry log strictly: known first topic, exact topic count, exact data length,
 * values within their ABI types, canonical string encoding with zero padding.
 */
export function decodeRegistryLog(log: Log): DecodedEvent {
  const shape = (what: string): never => {
    throw new ProtocolError("log.shape", what);
  };
  const name = NAME_BY_TOPIC.get(log.topics[0] ?? "");
  if (name === undefined) throw new ProtocolError("log.unknown", "not a registry event");
  const params = EVENTS[name] as readonly Param[];
  const indexed = params.filter((p) => p[2]);
  const dataParams = params.filter((p) => !p[2]);
  if (log.topics.length !== 1 + indexed.length) shape(`${name}: wrong topic count`);
  const out: { name: EventName; kind?: number; [member: string]: unknown } = { name };
  indexed.forEach(([pname, type], i) => {
    out[pname] = decodeStatic(type, log.topics[i + 1] as string, pname);
  });
  const words =
    log.data.length % 64 === 0 ? (log.data.match(/.{64}/g) ?? []) : shape("ragged data");
  if (words.length < dataParams.length) shape(`${name}: data too short`);
  let used = dataParams.length;
  dataParams.forEach(([pname, type], i) => {
    const w = words[i] as string;
    if (type !== "string") {
      out[pname] = decodeStatic(type, w, pname);
      return;
    }
    if (BigInt(`0x${w}`) !== BigInt(32 * used)) shape(`${pname}: non-canonical offset`);
    const lenWord = words[used] ?? shape(`${pname}: missing length`);
    const len = Number(BigInt(`0x${lenWord}`));
    const nWords = Math.ceil(len / 32);
    const body = words.slice(used + 1, used + 1 + nWords).join("");
    if (body.length !== nWords * 64) shape(`${pname}: data too short`);
    if (!/^0*$/.test(body.slice(len * 2))) shape(`${pname}: nonzero padding`);
    try {
      out[pname] = utf8DecodeStrict(hexToBytes(body.slice(0, len * 2)));
    } catch {
      shape(`${pname}: invalid UTF-8`);
    }
    used += 1 + nWords;
  });
  if (used !== words.length) shape(`${name}: data too long`);
  if (name === "Recorded") {
    const kind = out.kind as number;
    if (kind < KIND.Intake || kind > KIND.Seal) {
      throw new ProtocolError("log.range", `kind ${kind} is not a record kind`);
    }
  }
  return {
    ...(out as RegistryEvent),
    blockNumber: log.blockNumber,
    logIndex: log.logIndex,
    blockTimestamp: log.blockTimestamp,
  };
}

// ---------------------------------------------------------------------------
// Replay (8.5)

export interface IssuerInfo {
  admin: Address;
  pendingAdmin: Address;
  registeredAt: number;
  metadataHash: Hash;
  metadataURI: string;
}

export interface RecordView {
  record: RecordFields;
  change: StatusChange;
  reattest: Reattest;
  effective: EffectiveCode;
}

const NO_CHANGE: StatusChange = { ref: ZERO_HASH, at: 0, by: ZERO_ADDRESS, reasonCode: 0 };
const NO_REATTEST: Reattest = { signer: ZERO_ADDRESS, at: 0 };
const NO_SIGNER: SignerState = { validFrom: 0, validUntil: 0, invalidFrom: 0 };

/** One issuer's state, rebuilt from its event log. */
export class IssuerState {
  readonly issuerId: number;
  issuer!: IssuerInfo;
  private readonly signers = new Map<Address, SignerState>();
  private readonly records = new Map<Hash, RecordFields>();
  private readonly changes = new Map<Hash, StatusChange>();
  private readonly reattests = new Map<Hash, Reattest>();
  private readonly fileIndex = new Map<Hash, Hash>();
  private readonly batchIndex = new Map<Hash, Hash[]>();

  constructor(issuerId: number) {
    this.issuerId = issuerId;
  }

  signer(address: Address): SignerState {
    return this.signers.get(address) ?? NO_SIGNER;
  }

  canWrite(address: Address, t: number): boolean {
    return canWrite(this.signer(address), t);
  }

  getRecord(recordHash: Hash): RecordView | undefined {
    const record = this.records.get(recordHash);
    if (record === undefined) return undefined;
    const change = this.changes.get(recordHash) ?? NO_CHANGE;
    const reattest = this.reattests.get(recordHash) ?? NO_REATTEST;
    const effective = effectiveStatus({ ...record, change, reattest }, (a) => this.signer(a));
    return { record, change, reattest, effective };
  }

  recordHashByFile(fileHash: Hash): Hash | undefined {
    return this.fileIndex.get(fileHash);
  }

  batchRecords(batchRef: Hash): Hash[] {
    return [...(this.batchIndex.get(batchRef) ?? [])];
  }

  recordHashes(): Hash[] {
    return [...this.records.keys()];
  }

  /** Apply one event. Throws if the log could not have come from the contract. */
  apply(e: DecodedEvent): void {
    const bad = (what: string): never => {
      throw new ProtocolError("replay.state", `${e.name} at block ${e.blockNumber}: ${what}`);
    };
    const t = e.blockTimestamp;
    if (e.name !== "IssuerRegistered" && this.issuer === undefined) {
      throw new ProtocolError("replay.unregistered", "the log does not start at registration");
    }
    const supersede = (target: Hash, successor: Hash, by: Address) => {
      const rec = this.records.get(target) ?? bad("supersedes an unknown record");
      rec.status = STATUS.Superseded;
      this.changes.set(target, { ref: successor, at: t, by, reasonCode: 0 });
    };
    switch (e.name) {
      case "IssuerRegistered":
        if (this.issuer !== undefined) bad("registered twice");
        this.issuer = {
          admin: e.admin,
          pendingAdmin: ZERO_ADDRESS,
          registeredAt: t,
          metadataHash: e.metadataHash,
          metadataURI: e.metadataURI,
        };
        return;
      case "IssuerMetadataUpdated":
        this.issuer.metadataHash = e.metadataHash;
        this.issuer.metadataURI = e.metadataURI;
        return;
      case "IssuerAdminTransferStarted":
        this.issuer.pendingAdmin = e.newAdmin;
        return;
      case "IssuerAdminTransferred":
        this.issuer.admin = e.newAdmin;
        this.issuer.pendingAdmin = ZERO_ADDRESS;
        return;
      case "SignerSet":
        this.signers.set(e.signer, {
          validFrom: e.validFrom,
          validUntil: e.validUntil,
          invalidFrom: this.signer(e.signer).invalidFrom,
        });
        return;
      case "SignerInvalidated": {
        const s = this.signers.get(e.signer) ?? bad("unknown signer");
        s.invalidFrom = e.invalidFrom;
        return;
      }
      case "Recorded": {
        if (this.records.has(e.recordHash)) bad("record already exists");
        if (e.supersedes !== ZERO_HASH) supersede(e.supersedes, e.recordHash, e.signer);
        this.records.set(e.recordHash, {
          batchRef: e.batchRef,
          fileHash: e.fileHash,
          supersedes: e.supersedes,
          recordedAt: t,
          signer: e.signer,
          kind: e.kind,
          status: STATUS.Active,
          purpose: e.purpose,
        });
        if (e.kind === KIND.Coa) this.fileIndex.set(e.fileHash, e.recordHash);
        if (e.batchRef !== ZERO_HASH) {
          const list = this.batchIndex.get(e.batchRef) ?? [];
          list.push(e.recordHash);
          this.batchIndex.set(e.batchRef, list);
        }
        return;
      }
      case "Reattested": {
        const rec = this.records.get(e.recordHash) ?? bad("re-attests an unknown record");
        this.reattests.set(e.recordHash, { signer: e.signer, at: t });
        if (rec.supersedes !== ZERO_HASH) supersede(rec.supersedes, e.recordHash, e.signer);
        return;
      }
      case "Revoked": {
        const rec = this.records.get(e.recordHash) ?? bad("revokes an unknown record");
        rec.status = STATUS.Revoked;
        this.changes.set(e.recordHash, {
          ref: e.reasonHash,
          at: t,
          by: e.by,
          reasonCode: e.reasonCode,
        });
        return;
      }
    }
  }
}

/**
 * Rebuild one issuer's state from its registry logs, in (blockNumber, logIndex) order,
 * starting with its registration.
 */
export function replay(logs: readonly Log[], issuerId: number): IssuerState {
  for (let i = 1; i < logs.length; i++) {
    const prev = logs[i - 1] as Log;
    const log = logs[i] as Log;
    const sameBlock = log.blockNumber === prev.blockNumber;
    if (log.blockNumber < prev.blockNumber || (sameBlock && log.logIndex <= prev.logIndex)) {
      throw new ProtocolError("replay.order", "logs are not in (block, log index) order");
    }
    if (
      sameBlock
        ? log.blockTimestamp !== prev.blockTimestamp
        : log.blockTimestamp < prev.blockTimestamp
    ) {
      throw new ProtocolError("replay.order", "block timestamps are inconsistent");
    }
  }
  const state = new IssuerState(issuerId);
  for (const log of logs) {
    const e = decodeRegistryLog(log);
    if (e.issuerId !== issuerId) {
      throw new ProtocolError("replay.issuer", `log for issuer ${e.issuerId}, not ${issuerId}`);
    }
    state.apply(e);
  }
  if (state.issuer === undefined) {
    throw new ProtocolError("replay.unregistered", "no registration in the log");
  }
  return state;
}
