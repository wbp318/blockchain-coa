import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, test } from "vitest";
import {
  type Address,
  decodeRegistryLog,
  EFFECTIVE,
  EVENT_SIGNATURES,
  EVENT_TOPICS,
  effectiveStatus,
  encodeRegistryLog,
  type Hash,
  KIND,
  ProtocolError,
  type RawRecordView,
  type RegistryEvent,
  replay,
  type SignerState,
  STATUS,
  utf8Encode,
  ZERO_ADDRESS,
  ZERO_HASH,
} from "../src/index.ts";

const ISSUER = 1;
const admin: Address = `0x${"aa".repeat(20)}`;
const s1: Address = `0x${"01".repeat(20)}`;
const s2: Address = `0x${"02".repeat(20)}`;
const h = (c: string): Hash => c.repeat(64);

describe("event topic constants", () => {
  test("each topic is keccak-256 of the event signature in spec 7.4", () => {
    for (const [name, sig] of Object.entries(EVENT_SIGNATURES)) {
      const expected = bytesToHex(keccak_256(utf8Encode(sig)));
      expect(EVENT_TOPICS[name as keyof typeof EVENT_TOPICS], name).toBe(expected);
    }
  });
});

describe("effective status (7.3)", () => {
  const signer = (s: Partial<SignerState> = {}): SignerState => ({
    validFrom: 100,
    validUntil: 0,
    invalidFrom: 0,
    ...s,
  });
  const view = (v: Partial<RawRecordView> = {}): RawRecordView => ({
    kind: KIND.Coa,
    status: STATUS.Active,
    recordedAt: 200,
    signer: s1,
    change: { ref: ZERO_HASH, at: 0, by: ZERO_ADDRESS, reasonCode: 0 },
    reattest: { signer: ZERO_ADDRESS, at: 0 },
    ...v,
  });
  const lookup =
    (m: Record<string, SignerState>) =>
    (a: Address): SignerState =>
      m[a] ?? { validFrom: 0, validUntil: 0, invalidFrom: 0 };

  test("1. None when there is no record", () => {
    expect(effectiveStatus(view({ kind: KIND.None }), lookup({}))).toBe(EFFECTIVE.None);
  });

  test("2. Void when created by a key invalidated at or before its time", () => {
    expect(effectiveStatus(view(), lookup({ [s1]: signer({ invalidFrom: 200 }) }))).toBe(
      EFFECTIVE.Void,
    );
    expect(effectiveStatus(view(), lookup({ [s1]: signer({ invalidFrom: 150 }) }))).toBe(
      EFFECTIVE.Void,
    );
    expect(effectiveStatus(view(), lookup({ [s1]: signer({ invalidFrom: 201 }) }))).toBe(
      EFFECTIVE.Active,
    );
  });

  test("ending a key normally (validUntil) voids nothing", () => {
    expect(effectiveStatus(view(), lookup({ [s1]: signer({ validUntil: 150 }) }))).toBe(
      EFFECTIVE.Active,
    );
  });

  test("a void record re-attested by a key that is not void for that time is not void", () => {
    const signers = lookup({ [s1]: signer({ invalidFrom: 150 }), [s2]: signer() });
    expect(effectiveStatus(view({ reattest: { signer: s2, at: 300 } }), signers)).toBe(
      EFFECTIVE.Active,
    );
  });

  test("a re-attestation that is itself void does not restore the record", () => {
    const signers = lookup({
      [s1]: signer({ invalidFrom: 150 }),
      [s2]: signer({ invalidFrom: 300 }),
    });
    expect(effectiveStatus(view({ reattest: { signer: s2, at: 300 } }), signers)).toBe(
      EFFECTIVE.Void,
    );
  });

  test("3. Active when status is Active", () => {
    expect(effectiveStatus(view(), lookup({ [s1]: signer() }))).toBe(EFFECTIVE.Active);
  });

  test("4. Active when the status change is void; 5. otherwise the stored status", () => {
    const revoked = view({
      status: STATUS.Revoked,
      change: { ref: h("9"), at: 400, by: s2, reasonCode: 1 },
    });
    expect(effectiveStatus(revoked, lookup({ [s1]: signer(), [s2]: signer() }))).toBe(
      EFFECTIVE.Revoked,
    );
    expect(
      effectiveStatus(revoked, lookup({ [s1]: signer(), [s2]: signer({ invalidFrom: 400 }) })),
    ).toBe(EFFECTIVE.Active);
    const superseded = view({
      status: STATUS.Superseded,
      change: { ref: h("8"), at: 400, by: s2, reasonCode: 0 },
    });
    expect(effectiveStatus(superseded, lookup({ [s1]: signer(), [s2]: signer() }))).toBe(
      EFFECTIVE.Superseded,
    );
  });

  test("rule order: a void record is Void even when revoked", () => {
    const v = view({
      status: STATUS.Revoked,
      change: { ref: h("9"), at: 400, by: s2, reasonCode: 1 },
    });
    expect(effectiveStatus(v, lookup({ [s1]: signer({ invalidFrom: 100 }), [s2]: signer() }))).toBe(
      EFFECTIVE.Void,
    );
  });
});

// ---------------------------------------------------------------------------
// Replay

type Body = RegistryEvent extends infer T
  ? T extends unknown
    ? Omit<T, "issuerId">
    : never
  : never;

/** Builds an event log for one issuer, one event per block, timestamps 1000 + 10 * block. */
function logBuilder() {
  const events: RegistryEvent[] = [];
  let block = 1;
  const add = (e: Body) => {
    const at = { blockNumber: block, logIndex: 0, blockTimestamp: 1000 + 10 * block };
    events.push({ ...e, issuerId: ISSUER } as RegistryEvent);
    block++;
    return { at: at.blockTimestamp, log: encodeRegistryLog(events.at(-1) as RegistryEvent, at) };
  };
  const logs: ReturnType<typeof encodeRegistryLog>[] = [];
  const push = (e: Body) => {
    const r = add(e);
    logs.push(r.log);
    return r.at;
  };
  return { push, logs };
}

const recorded = (
  recordHash: Hash,
  kind: number,
  more: Partial<{ batchRef: Hash; fileHash: Hash; supersedes: Hash; purpose: number }> = {},
  signer: Address = s1,
) =>
  ({
    name: "Recorded",
    recordHash,
    batchRef: more.batchRef ?? ZERO_HASH,
    kind,
    purpose: more.purpose ?? 1,
    fileHash: more.fileHash ?? ZERO_HASH,
    supersedes: more.supersedes ?? ZERO_HASH,
    signer,
  }) as const;

describe("replay (8.5)", () => {
  test("the walking-skeleton story, step by step", () => {
    const b = logBuilder();
    const regAt = b.push({
      name: "IssuerRegistered",
      admin,
      metadataHash: h("c"),
      metadataURI: "https://verify.examplelab.com/.well-known/coa-issuer.json",
    });
    b.push({ name: "SignerSet", signer: s1, validFrom: 1015, validUntil: 0 });
    const batch = h("b");
    const intake = h("1");
    const coa = h("2");
    const coa2 = h("3");
    const file1 = h("f");
    const file2 = h("e");
    b.push(recorded(intake, KIND.Intake, { batchRef: batch }));
    const coaAt = b.push(recorded(coa, KIND.Coa, { batchRef: batch, fileHash: file1 }));

    let st = replay(b.logs, ISSUER);
    expect(st.issuer).toMatchObject({ admin, registeredAt: regAt, metadataHash: h("c") });
    expect(st.getRecord(coa)?.effective).toBe(EFFECTIVE.Active);
    expect(st.getRecord(coa)?.record.recordedAt).toBe(coaAt);
    expect(st.recordHashByFile(file1)).toBe(coa);
    expect(st.batchRecords(batch)).toEqual([intake, coa]);

    // Supersede.
    const supAt = b.push(
      recorded(coa2, KIND.Coa, { batchRef: batch, fileHash: file2, supersedes: coa }),
    );
    st = replay(b.logs, ISSUER);
    expect(st.getRecord(coa)?.effective).toBe(EFFECTIVE.Superseded);
    expect(st.getRecord(coa)?.change).toEqual({ ref: coa2, at: supAt, by: s1, reasonCode: 0 });
    expect(st.getRecord(coa2)?.effective).toBe(EFFECTIVE.Active);

    // Revoke the successor.
    b.push({ name: "Revoked", recordHash: coa2, reasonCode: 1, reasonHash: h("5"), by: s1 });
    st = replay(b.logs, ISSUER);
    expect(st.getRecord(coa2)?.effective).toBe(EFFECTIVE.Revoked);

    // Invalidate s1 from before the supersession: coa2, its supersession, and its revocation
    // are void; coa is Active again; intake and coa, made earlier, are unaffected.
    b.push({ name: "SignerInvalidated", signer: s1, invalidFrom: supAt });
    st = replay(b.logs, ISSUER);
    expect(st.getRecord(coa2)?.effective).toBe(EFFECTIVE.Void);
    expect(st.getRecord(coa)?.effective).toBe(EFFECTIVE.Active);
    expect(st.getRecord(intake)?.effective).toBe(EFFECTIVE.Active);
    expect(st.batchRecords(batch)).toEqual([intake, coa, coa2]); // void records stay listed

    // A new signer re-attests coa2, which redoes its supersession; coa2 keeps its time.
    b.push({ name: "SignerSet", signer: s2, validFrom: 1080, validUntil: 0 });
    const reAt = b.push({ name: "Reattested", recordHash: coa2, signer: s2 });
    st = replay(b.logs, ISSUER);
    expect(st.getRecord(coa2)?.effective).toBe(EFFECTIVE.Active);
    expect(st.getRecord(coa2)?.record.recordedAt).toBe(supAt);
    expect(st.getRecord(coa2)?.reattest).toEqual({ signer: s2, at: reAt });
    expect(st.getRecord(coa)?.effective).toBe(EFFECTIVE.Superseded);
    expect(st.getRecord(coa)?.change.by).toBe(s2);
    expect(st.signer(s1)).toEqual({ validFrom: 1015, validUntil: 0, invalidFrom: supAt });
    expect(st.canWrite(s1, reAt)).toBe(false);
    expect(st.canWrite(s2, reAt)).toBe(true);
  });

  test("metadata, admin transfer, and signer end", () => {
    const b = logBuilder();
    b.push({ name: "IssuerRegistered", admin, metadataHash: h("c"), metadataURI: "" });
    b.push({ name: "IssuerMetadataUpdated", metadataHash: h("d"), metadataURI: "ipfs://x" });
    b.push({ name: "IssuerAdminTransferStarted", newAdmin: s2 });
    let st = replay(b.logs, ISSUER);
    expect(st.issuer).toMatchObject({ admin, pendingAdmin: s2, metadataHash: h("d") });
    b.push({ name: "IssuerAdminTransferred", previousAdmin: admin, newAdmin: s2 });
    b.push({ name: "SignerSet", signer: s1, validFrom: 1050, validUntil: 2000 });
    st = replay(b.logs, ISSUER);
    expect(st.issuer).toMatchObject({ admin: s2, pendingAdmin: ZERO_ADDRESS });
    expect(st.canWrite(s1, 1999)).toBe(true);
    expect(st.canWrite(s1, 2000)).toBe(false);
    expect(st.canWrite(s1, 1049)).toBe(false);
  });

  test("a COA file index moves to a successor", () => {
    const b = logBuilder();
    b.push({ name: "IssuerRegistered", admin, metadataHash: h("c"), metadataURI: "" });
    b.push({ name: "SignerSet", signer: s1, validFrom: 1000, validUntil: 0 });
    b.push(recorded(h("1"), KIND.Coa, { fileHash: h("f") }));
    b.push(recorded(h("2"), KIND.Coa, { fileHash: h("f"), supersedes: h("1") }));
    expect(replay(b.logs, ISSUER).recordHashByFile(h("f"))).toBe(h("2"));
  });

  test("an unknown record reads as kind None, effective None", () => {
    const b = logBuilder();
    b.push({ name: "IssuerRegistered", admin, metadataHash: h("c"), metadataURI: "" });
    expect(replay(b.logs, ISSUER).getRecord(h("7"))).toBeUndefined();
  });

  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof ProtocolError) return e.code;
      throw e;
    }
    return undefined;
  };

  test("logs out of order, another issuer's logs, or events before registration are refused", () => {
    const b = logBuilder();
    b.push({ name: "IssuerRegistered", admin, metadataHash: h("c"), metadataURI: "" });
    b.push({ name: "SignerSet", signer: s1, validFrom: 1000, validUntil: 0 });
    expect(code(() => replay([...b.logs].reverse(), ISSUER))).toBe("replay.order");
    expect(code(() => replay(b.logs, 2))).toBe("replay.issuer");
    expect(code(() => replay(b.logs.slice(1), ISSUER))).toBe("replay.unregistered");
  });
});

describe("log encoding and strict decoding", () => {
  const at = { blockNumber: 5, logIndex: 3, blockTimestamp: 1234 };
  const samples: RegistryEvent[] = [
    {
      name: "IssuerRegistered",
      issuerId: 7,
      admin,
      metadataHash: h("c"),
      metadataURI: `https://x.example/${"long".repeat(20)}/caf${String.fromCodePoint(0xe9)}`,
    },
    { name: "IssuerMetadataUpdated", issuerId: 7, metadataHash: h("d"), metadataURI: "" },
    { name: "IssuerAdminTransferStarted", issuerId: 7, newAdmin: s1 },
    { name: "IssuerAdminTransferred", issuerId: 7, previousAdmin: admin, newAdmin: s1 },
    { name: "SignerSet", issuerId: 7, signer: s1, validFrom: 2 ** 40 - 1, validUntil: 0 },
    { name: "SignerInvalidated", issuerId: 7, signer: s1, invalidFrom: 99 },
    { ...recorded(h("1"), KIND.Seal), issuerId: 7, purpose: 0 },
    { name: "Reattested", issuerId: 7, recordHash: h("1"), signer: s2 },
    {
      name: "Revoked",
      issuerId: 7,
      recordHash: h("1"),
      reasonCode: 255,
      reasonHash: h("5"),
      by: s2,
    },
  ];

  const registered = samples[0] as Extract<RegistryEvent, { name: "IssuerRegistered" }>;

  test.each(samples.map((s) => [s.name, s] as const))("%s round-trips", (_, e) => {
    const log = encodeRegistryLog(e, at);
    expect(log.topics[0]).toBe(EVENT_TOPICS[e.name]);
    expect(decodeRegistryLog(log)).toEqual({ ...e, ...at });
  });

  test("IssuerRegistered data layout is standard ABI: hash, offset 0x40, length, padded bytes", () => {
    const log = encodeRegistryLog({ ...registered, metadataURI: "abc" }, at);
    expect(log.data).toBe(
      h("c") + "40".padStart(64, "0") + "3".padStart(64, "0") + "616263".padEnd(64, "0"),
    );
  });

  const decodeCode = (log: ReturnType<typeof encodeRegistryLog>) =>
    code(() => decodeRegistryLog(log));
  function code(fn: () => unknown) {
    try {
      fn();
    } catch (e) {
      if (e instanceof ProtocolError) return e.code;
      throw e;
    }
    return undefined;
  }

  test("strictness", () => {
    const rec = encodeRegistryLog(samples[6] as RegistryEvent, at);
    expect(decodeCode({ ...rec, topics: [h("0"), ...rec.topics.slice(1)] })).toBe("log.unknown");
    expect(decodeCode({ ...rec, topics: rec.topics.slice(0, 3) })).toBe("log.shape");
    expect(decodeCode({ ...rec, data: rec.data.slice(0, -64) })).toBe("log.shape");
    // issuerId topic with a bit set above uint64
    const badId = `01${(rec.topics[1] as string).slice(2)}`;
    expect(
      decodeCode({ ...rec, topics: [rec.topics[0] as string, badId, ...rec.topics.slice(2)] }),
    ).toBe("log.range");
    // kind word above uint8
    const words = rec.data.match(/.{64}/g) as string[];
    const badKind = [`${"0".repeat(62)}0102`.slice(-64), ...words.slice(1)].join("");
    expect(decodeCode({ ...rec, data: badKind })).toBe("log.range");
    // kind 9 is not a Kind
    const kind9 = ["9".padStart(64, "0"), ...words.slice(1)].join("");
    expect(decodeCode({ ...rec, data: kind9 })).toBe("log.range");
    const reg = encodeRegistryLog({ ...registered, metadataURI: "abc" }, at);
    const regWords = reg.data.match(/.{64}/g) as string[];
    const badOffset = [regWords[0], "60".padStart(64, "0"), ...regWords.slice(2)].join("");
    expect(decodeCode({ ...reg, data: badOffset })).toBe("log.shape");
    const dirtyPad = `${reg.data.slice(0, -2)}01`;
    expect(decodeCode({ ...reg, data: dirtyPad })).toBe("log.shape");
  });
});
