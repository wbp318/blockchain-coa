// Generates packages/core/test-vectors/. Deterministic: fixed keys, nonces, and times.
//   node scripts/gen-vectors.ts
// Vectors are part of the protocol. Regenerate only on purpose, review the diff, and update
// pyverify and docs/protocol.md with them (ground rule 4). test/vectors.test.ts checks that
// core reproduces every committed vector.
import { mkdirSync, writeFileSync } from "node:fs";
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  batchRefMessage,
  bytesToId26,
  type CoaRecord,
  canonicalBytes,
  canonicalize,
  KIND,
  type Log,
  MerkleTree,
  normalizeId26,
  normalizeTrackingId,
  ProtocolError,
  parseJsonBytes,
  recordHash,
  type SealDocument,
  sealLeafHash,
  sealRoot,
  sha256,
  sha256Hex,
  signBatchRef,
  type Tracking,
  utf8Encode,
  verifyBatchProof,
  vrfPublicKey,
} from "../src/index.ts";
import {
  coaRecord,
  evidenceLeaf,
  intakeRecord,
  issuer,
  issuerMetadata,
  revocationNotice,
  sealDocument,
} from "../test/fixtures.ts";
import { Moved, NEW, OLD } from "../test/moved.ts";
import { runScenario, type Scenario } from "../test/scenario.ts";
import { BASE_URL, ISSUED, REGISTRY_KEY, S1, S2, SK, World } from "../test/world.ts";

const out = new URL("../test-vectors/", import.meta.url);
mkdirSync(new URL("verdicts/", out), { recursive: true });
const write = (name: string, v: unknown) =>
  writeFileSync(new URL(name, out), `${JSON.stringify(v, null, 2)}\n`);
const hex = (s: string) => bytesToHex(utf8Encode(s));
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ProtocolError) return e.code;
    throw e;
  }
  throw new Error("expected a ProtocolError");
};

// ---------------------------------------------------------------------------
// canonical-json.json

const valid: [string, string][] = [
  ["members sorted, whitespace removed", '{ "b" : 1 , "a" : [ true , false ] }'],
  ["nested objects sorted at every level", '{"z":{"y":1,"x":{"w":2,"v":3}},"a":0}'],
  ["sort by UTF-16 code units: uppercase before lowercase", '{"ab":1,"aB":2,"a":3,"a0":4}'],
  ["escaped non-ASCII is written raw", '{"a":"caf\\u00e9"}'],
  ["surrogate pair escape becomes the raw character", '{"a":"\\ud83c\\udf3f"}'],
  [
    "control characters escaped as RFC 8785 requires",
    '{"a":"\\b\\f\\n\\r\\t\\u0000\\u001f\\u007f"}',
  ],
  ["slash and U+2028 are not escaped", '{"a":"\\/\\u2028"}'],
  ["-0 is 0", '{"a":-0}'],
  ["safe integer limits", "[9007199254740991,-9007199254740991]"],
  ["empty object and array", '{"a":{},"b":[]}'],
  ["a bare string", '"x"'],
];
const invalid: [string, string, string][] = [
  ["fraction", hex('{"a":1.0}'), "json.number"],
  ["exponent", hex('{"a":1e2}'), "json.number"],
  ["integer above 2^53 - 1", hex('{"a":9007199254740992}'), "json.number"],
  ["duplicate member", hex('{"a":1,"a":2}'), "json.duplicate"],
  ["null", hex('{"a":null}'), "json.null"],
  ["string not in NFC (e + combining acute)", hex('{"a":"e\\u0301"}'), "json.nfc"],
  ["lone surrogate", hex('{"a":"\\ud800"}'), "json.surrogate"],
  ["member name with underscore", hex('{"a_b":1}'), "json.name"],
  ["member name starting uppercase", hex('{"A":1}'), "json.name"],
  ["nesting 65 deep", hex(`${"[".repeat(65)}${"]".repeat(65)}`), "json.depth"],
  ["byte order mark", `efbbbf${hex('{"a":1}')}`, "json.syntax"],
  ["invalid UTF-8", "22ff22", "json.utf8"],
  ["trailing comma", hex('{"a":1,}'), "json.syntax"],
];
write("canonical-json.json", {
  valid: valid.map(([name, text]) => {
    const value = parseJsonBytes(utf8Encode(text));
    return {
      name,
      inputHex: hex(text),
      canonicalHex: bytesToHex(canonicalBytes(value)),
      canonical: canonicalize(value),
      sha256: sha256Hex(canonicalBytes(value)),
    };
  }),
  invalid: invalid.map(([name, inputHex, error]) => {
    const got = code(() => parseJsonBytes(hexToBytes(inputHex)));
    if (got !== error) throw new Error(`${name}: ${got} != ${error}`);
    return { name, inputHex, error };
  }),
});

// ---------------------------------------------------------------------------
// ids.json

const idBytes = [
  "00000000000000000000000000000000",
  "ffffffffffffffffffffffffffffffff",
  "00000000000000000000000000000001",
  "80000000000000000000000000000000",
  "0123456789abcdef0123456789abcdef",
];
const normalizeCases: [string, string | null][] = [
  ["3N8KQ2T7VWXYZ0123456789ABC", "3N8KQ2T7VWXYZ0123456789ABC"],
  ["3n8kq2t7vwxyz0123456789abc", "3N8KQ2T7VWXYZ0123456789ABC"],
  ["3N8KQ2T7VWXYZO123456789ABC", "3N8KQ2T7VWXYZ0123456789ABC"],
  ["3N8KQ2T7VWXYZ0I23456789ABC", "3N8KQ2T7VWXYZ0123456789ABC"],
  ["3N8KQ2T7VWXYZ0L23456789ABC", "3N8KQ2T7VWXYZ0123456789ABC"],
  ["8N8KQ2T7VWXYZ0123456789ABC", null],
  ["3N8KQ2T7VWXYZ0123456789ABU", null],
  ["3N8KQ2T7VWXYZ0123456789AB", null],
  ["3N8KQ2T7-WXYZ0123456789ABC", null],
  [`3N8KQ2T7VWXYZ0${String.fromCodePoint(0x131)}23456789ABC`, null],
];
write("ids.json", {
  id26: idBytes.map((b) => ({ bytesHex: b, id: bytesToId26(hexToBytes(b)) })),
  normalize: normalizeCases.map(([input, output]) => {
    if ((normalizeId26(input) ?? null) !== output) throw new Error(`normalize ${input}`);
    return { inputHex: hex(input), output };
  }),
});

// ---------------------------------------------------------------------------
// record-hashes.json

const docs: [string, unknown][] = [
  ["coa record", coaRecord()],
  ["intake record", intakeRecord()],
  ["evidence leaf", evidenceLeaf()],
  ["issuer metadata", issuerMetadata()],
  ["revocation notice", revocationNotice()],
  ["seal document", sealDocument()],
];
write("record-hashes.json", {
  cases: docs.map(([name, doc]) => ({
    name,
    document: doc,
    canonical: canonicalize(doc),
    recordHash: recordHash(doc),
  })),
});

// ---------------------------------------------------------------------------
// batch-refs.json

const trackings: Tracking[] = [
  { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
  { scheme: "lot", jurisdiction: "US-TX", id: "hemp 9 | lot 42" },
  { scheme: "metrc", jurisdiction: "US-CA", id: "1a4ff0300000029000000123" },
  { scheme: "biotrack", jurisdiction: "US-FL", id: "ab_12/34" },
  {
    scheme: "lot",
    jurisdiction: "US-TX",
    id: `${String.fromCodePoint(0xff28, 0xff25)}9${String.fromCodePoint(0xff5c)}L1`,
  },
  // A cotton bale: its Permanent Bale Identification number, as printed with spaces.
  { scheme: "pbi", jurisdiction: "US-MS", id: "23012 3456789" },
];
const lot = trackings[0] as Tracking;
const good = signBatchRef(SK, lot);
const fp = bls12_381.fields.Fp.ORDER;
const nonCanonical =
  good.sigma.slice(0, 96) +
  (BigInt(`0x${good.sigma.slice(96)}`) + fp).toString(16).padStart(96, "0");
const pk = vrfPublicKey(SK);
const rejected: [string, string, string][] = [
  ["identity public key", `c0${"0".repeat(94)}`, good.sigma],
  ["identity signature", pk, `c0${"0".repeat(190)}`],
  ["non-canonical signature (c0 + p)", pk, nonCanonical],
  ["another key", vrfPublicKey(hexToBytes(`${"0".repeat(62)}07`)), good.sigma],
  ["signature for another tracking key", pk, signBatchRef(SK, trackings[2] as Tracking).sigma],
];
write("batch-refs.json", {
  ciphersuite: "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_",
  secretKeyHex: bytesToHex(SK),
  publicKey: pk,
  cases: trackings.map((t) => {
    const r = signBatchRef(SK, t);
    return {
      tracking: { scheme: t.scheme, jurisdiction: t.jurisdiction, idHex: hex(t.id) },
      normalizedId: normalizeTrackingId(t.scheme, t.id),
      messageHex: bytesToHex(batchRefMessage(t)),
      sigma: r.sigma,
      batchRef: r.batchRef,
    };
  }),
  invalidTrackingIds: (
    [
      ["metrc", `1A4F${String.fromCodePoint(0xe9)}`],
      ["metrc", "AB|12"],
      ["metrc", " - . "],
      ["lot", "HEMP9LOT42"],
      ["lot", "A|B|C"],
      ["lot", "|LOT42"],
      ["pbi", "12345678901"],
      ["pbi", "1234567890123"],
      ["pbi", "23012A456789"],
    ] as const
  ).map(([scheme, id]) => {
    code(() => normalizeTrackingId(scheme, id));
    return { scheme, idHex: hex(id) };
  }),
  rejectedProofs: rejected.map(([name, publicKey, sigma]) => {
    if (verifyBatchProof(publicKey, lot, sigma).ok) throw new Error(name);
    return { name, publicKey, tracking: lot, sigma };
  }),
});

// ---------------------------------------------------------------------------
// merkle.json

const sizes = [1, 2, 3, 4, 5, 6, 7, 8, 16, 17];
write("merkle.json", {
  note: "Leaf data is SHA-256 of the one byte i. Leaf node = SHA-256(0x00 || data); interior = SHA-256(0x01 || left || right).",
  trees: sizes.map((n) => {
    const data = Array.from({ length: n }, (_, i) => sha256(new Uint8Array([i])));
    const tree = new MerkleTree(data);
    return {
      size: n,
      leaves: data.map(bytesToHex),
      root: bytesToHex(tree.root),
      proofs: data.map((_, i) => ({ index: i, path: tree.proof(i).map(bytesToHex) })),
    };
  }),
});

// ---------------------------------------------------------------------------
// seal.json

{
  const w = new World();
  const logs = w.logs();
  const seal: SealDocument = {
    type: "seal",
    v: 1,
    issuer: { ...issuer },
    fromBlock: (logs[0] as Log).blockNumber,
    toBlock: (logs.at(-1) as Log).blockNumber,
    count: logs.length,
    root: sealRoot(logs),
  };
  const tree = new MerkleTree(logs.map((l) => hexToBytes(sealLeafHash(l))));
  write("seal.json", {
    logs: logs.map((l) => ({ ...l, leafHash: sealLeafHash(l) })),
    seal,
    sealHash: recordHash(seal),
    proofs: logs.map((_, i) => ({ index: i, path: tree.proof(i).map(bytesToHex) })),
  });
}

// ---------------------------------------------------------------------------
// verdicts/

function scenario(
  description: string,
  w: World,
  input: Scenario["input"],
  over: Partial<Scenario> = {},
): Scenario {
  return {
    description,
    now: w.now,
    trust: w.trust(),
    chain: { finalizedTimestamp: w.finalized, registries: { [REGISTRY_KEY]: w.logs() } },
    documents: { [`${BASE_URL}/.well-known/coa-issuer.json`]: JSON.stringify(w.metadata) },
    input,
    expected: { verdict: "ERROR", checks: {} },
    ...over,
  };
}

async function finish(name: string, s: Scenario) {
  const r = await runScenario(s);
  s.expected = {
    verdict: r.verdict,
    checks: Object.fromEntries([...r.core, ...r.extended].map((c) => [c.id, c.outcome])),
    ...(r.recordHash ? { recordHash: r.recordHash } : {}),
    ...(r.status ? { status: r.status } : {}),
    ...(r.history ? { history: r.history } : {}),
  };
  write(`verdicts/${name}.json`, s);
  return r.verdict;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const linkInput = (w: World, bundle: unknown) => ({
  mode: "link" as const,
  id: w.coa.coaId,
  baseUrl: BASE_URL,
  bundle,
});

const results: string[] = [];
{
  const w = new World();
  results.push(
    await finish(
      "VALID",
      scenario("Link mode: an intake and a COA, every check passes.", w, linkInput(w, w.bundle())),
    ),
  );
}
{
  const w = new World();
  results.push(
    await finish(
      "VALID-file-only",
      scenario("File-only mode: the exact PDF bytes are found by their hash.", w, {
        mode: "file",
        fileHex: bytesToHex(w.file),
      }),
    ),
  );
}
{
  const w = new World();
  const coa2 = clone(w.coa);
  coa2.coaId = "0ABCDEFGHJKMNPQRSTVWXYZ012";
  coa2.report.revision = 1;
  coa2.report.supersedes = {
    recordHash: w.coaHash,
    coaId: w.coa.coaId,
    reasonCode: "minor-correction",
    reason: "Corrected the client address.",
  };
  w.record(recordHash(coa2), KIND.Coa, {
    batchRef: w.batchRef,
    fileHash: coa2.file.sha256,
    supersedes: w.coaHash,
    at: ISSUED + 600,
  });
  results.push(
    await finish(
      "VALID_SUPERSEDED",
      scenario("The original COA after a corrected reissue.", w, linkInput(w, w.bundle())),
    ),
  );
}
{
  const w = new World();
  const notice = { ...revocationNotice(), recordHash: w.coaHash };
  w.push(
    {
      name: "Revoked",
      recordHash: w.coaHash,
      reasonCode: 1,
      reasonHash: recordHash(notice),
      by: S1,
    },
    ISSUED + 900,
  );
  results.push(
    await finish(
      "REVOKED",
      scenario(
        "Revoked with a notice whose hash is on-chain.",
        w,
        linkInput(w, w.bundle({ revocation: notice })),
      ),
    ),
  );
}
{
  const w = new World();
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.now = ISSUED + 120;
  const { anchor: _a, ...b } = w.bundle();
  results.push(
    await finish(
      "PENDING",
      scenario(
        "Link mode, issued two minutes ago, not yet on-chain, no anchor.",
        w,
        linkInput(w, b),
      ),
    ),
  );
}
{
  const w = new World();
  const b = w.bundle();
  (b.record as CoaRecord).report.result = "fail";
  results.push(
    await finish(
      "INVALID",
      scenario("The record was altered after it was hashed.", w, linkInput(w, b)),
    ),
  );
}
{
  const w = new World();
  w.push({ name: "SignerInvalidated", signer: S1, invalidFrom: ISSUED }, ISSUED + 1000);
  results.push(
    await finish(
      "INVALID-void",
      scenario(
        "The COA's signer was invalidated from before it was recorded.",
        w,
        linkInput(w, w.bundle()),
      ),
    ),
  );
}
{
  const w = new World();
  w.push({ name: "SignerInvalidated", signer: S1, invalidFrom: ISSUED }, ISSUED + 1000);
  w.push({ name: "SignerSet", signer: S2, validFrom: ISSUED + 1100, validUntil: 0 }, ISSUED + 1100);
  w.push({ name: "Reattested", recordHash: w.coaHash, signer: S2 }, ISSUED + 1200);
  w.finalized = ISSUED + 5000;
  results.push(
    await finish(
      "VALID-reattested",
      scenario(
        "Re-attested by a new signer; keeps its original time.",
        w,
        linkInput(w, w.bundle()),
      ),
    ),
  );
}
{
  const w = new World();
  const copy = new Uint8Array([...w.file, 0x0a]);
  results.push(
    await finish(
      "NOT_FOUND",
      scenario("File-only mode: a copy with one extra byte.", w, {
        mode: "file",
        fileHex: bytesToHex(copy),
      }),
    ),
  );
}
{
  const w = new World();
  results.push(
    await finish(
      "ERROR",
      scenario("The chain cannot be read.", w, linkInput(w, w.bundle()), { chain: null }),
    ),
  );
}
// Paths the scenarios above leave open, each found by running pyverify and core side by side
// (plan P10.2).
{
  const w = new World();
  results.push(
    await finish(
      "VALID-domain",
      scenario(
        "The issuer resolved from its domain: issuer.binding is a core check, after chain.status.",
        w,
        linkInput(w, w.bundle()),
        { trust: { ...w.trust(), resolvedFromDomain: true } },
      ),
    ),
  );
}
{
  const w = new World();
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.now = ISSUED + 120;
  const { anchor: _a, ...b } = w.bundle();
  results.push(
    await finish(
      "ERROR-domain",
      scenario(
        "Resolved from its domain, which does not answer: ERROR, even for a record not yet on-chain.",
        w,
        linkInput(w, b),
        { trust: { ...w.trust(), resolvedFromDomain: true }, documents: {} },
      ),
    ),
  );
}
{
  const w = new World();
  const copy = new Uint8Array([...w.file, 0x0a]);
  results.push(
    await finish(
      "INVALID-file",
      scenario(
        "A genuine bundle with another file: the record is on-chain, but a core check fails, so no extended check runs.",
        w,
        { mode: "bundle", bundle: w.bundle(), fileHex: bytesToHex(copy) },
      ),
    ),
  );
}
{
  const w = new World();
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.now = ISSUED + 120;
  const { anchor: _a, ...b } = w.bundle();
  results.push(
    await finish(
      "INVALID-wrong-link",
      scenario("Not yet on-chain, but the link names another COA: INVALID, never PENDING.", w, {
        ...linkInput(w, b),
        id: "0ABCDEFGHJKMNPQRSTVWXYZ012",
      }),
    ),
  );
}
{
  const w = new World();
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.now = ISSUED - 120;
  const { anchor: _a, ...b } = w.bundle();
  results.push(
    await finish(
      "PENDING-clock-skew",
      scenario(
        "Issued two minutes ahead of the verifier's clock, within the five minutes allowed for skew.",
        w,
        linkInput(w, b),
      ),
    ),
  );
}
{
  const w = new World();
  const notice = { ...revocationNotice(), recordHash: w.coaHash };
  w.push(
    {
      name: "Revoked",
      recordHash: w.coaHash,
      reasonCode: 1,
      reasonHash: recordHash(notice),
      by: S1,
    },
    ISSUED + 900,
  );
  results.push(
    await finish(
      "REVOKED-no-notice",
      scenario(
        "Revoked with a notice on-chain that the bundle does not carry: the notice is absent.",
        w,
        linkInput(w, w.bundle()),
      ),
    ),
  );
}
{
  const w = new World();
  const stale = { ...w.metadata, name: "An Earlier Name Laboratory LLC" };
  results.push(
    await finish(
      "VALID-stale-metadata",
      scenario(
        "The bundle's issuer metadata is not the one on record; the document on the verification host is, and the batch proof is checked against it.",
        w,
        linkInput(w, w.bundle({ issuerMetadata: stale })),
      ),
    ),
  );
}
// A lab that moved its records to another chain (spec 8.7, plan P10.7): the trusted issuer is the
// new registry, and the lab's metadata lists both; each registry has recorded its link (6.5).
const movedScenario = (description: string, m: Moved, input: Scenario["input"]): Scenario =>
  scenario(description, m.w, input, {
    trust: { issuer: { ...NEW }, resolvedFromDomain: false },
    chain: { finalizedTimestamp: m.w.finalized, registries: m.logs() },
    documents: { [`${BASE_URL}/.well-known/coa-issuer.json`]: JSON.stringify(m.metadata) },
  });
{
  const m = new Moved();
  results.push(
    await finish(
      "VALID-linked-registry",
      movedScenario(
        "A COA recorded before the lab moved to another chain, verified under the new registry: the old one is listed in the lab's metadata and has recorded its link, so record.issuer passes, the chain checks read the old registry, and the batch history spans both.",
        m,
        m.link(m.w.coa, OLD),
      ),
    ),
  );
}
{
  const m = new Moved();
  results.push(
    await finish(
      "VALID-linked-intake",
      movedScenario(
        "A COA recorded after the move, on the new registry, naming an intake recorded on the old one: intake.exists finds it there.",
        m,
        m.link(m.coaB, NEW),
      ),
    ),
  );
}
{
  const m = new Moved({ linkOld: false });
  results.push(
    await finish(
      "INVALID-unlinked-registry",
      movedScenario(
        "The lab's metadata lists the old registry, but the old registry has recorded no link to the new one: its records are not the lab's, and record.issuer fails.",
        m,
        m.link(m.w.coa, OLD),
      ),
    ),
  );
}
console.log(results.join(" "));
