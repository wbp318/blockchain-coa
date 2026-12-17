import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, test } from "vitest";
import {
  batchAuthorityPolicy,
  brandAck,
  type Check,
  type CoaRecord,
  type IssuerRef,
  KIND,
  MerkleTree,
  outcomeFlags,
  type RegistrySnapshot,
  recordHash,
  sha256Hex,
  signBatchRef,
  type TransparencyLeaf,
  transparencyProof,
  transparencyReport,
  transparencyReportHash,
  utf8Encode,
  type VerificationResult,
  verify,
} from "../src/index.ts";
import { evidenceLeaf, issuer, revocationNotice } from "./fixtures.ts";
import { acknowledge, LAB_B, license, STATE, twoLabs, vouch } from "./state-world.ts";
import { BASE_URL, ISSUED, RECEIVED, S1, S2, SK, World } from "./world.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const check = (r: VerificationResult, id: string): Check | undefined =>
  [...r.core, ...r.extended].find((c) => c.id === id);
const outcome = (r: VerificationResult, id: string) => check(r, id)?.outcome;
const outcomes = (r: VerificationResult) =>
  Object.fromEntries([...r.core, ...r.extended].map((c) => [c.id, c.outcome]));

describe("VALID", () => {
  test("link mode: every core and extended check passes", async () => {
    const w = new World();
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(outcomes(r)).toEqual({
      "bundle.schema": "pass",
      "record.schema": "pass",
      "record.hash": "pass",
      "record.id": "pass",
      "record.issuer": "pass",
      "chain.exists": "pass",
      "chain.fields": "pass",
      "chain.status": "pass",
      "chain.finality": "pass",
      "time.issue": "pass",
      "intake.exists": "pass",
      "intake.batch": "pass",
      "intake.timing": "pass",
      "batch.proof": "pass",
      "batch.history": "pass",
      "results.consistency": "pass",
      "evidence.inclusion": "skip",
      "seal.inclusion": "skip",
      "issuer.binding": "pass",
    });
    expect(r.status).toEqual({ effective: "active", recordedAt: ISSUED + 60 });
    expect(r.history?.map((h) => [h.recordHash, h.kind, h.status])).toEqual([
      [w.intakeHash, KIND.Intake, "active"],
      [w.coaHash, KIND.Coa, "active"],
    ]);
  });

  test("bundle mode with the file", async () => {
    const w = new World();
    const r = await verify(
      { mode: "bundle", bundle: w.bundle(), file: w.file },
      w.trust(),
      w.deps(),
    );
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "file.hash")).toBe("pass");
    expect(check(r, "record.id")).toBeUndefined();
  });

  test("the link id is normalized (lowercase, O for 0)", async () => {
    const w = new World();
    const input = { ...w.linkInput(), id: w.coa.coaId.toLowerCase().replace(/0/g, "o") };
    expect((await verify(input, w.trust(), w.deps())).verdict).toBe("VALID");
  });

  test("an intake bundle verifies with kind Intake", async () => {
    const w = new World();
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(w.intake) }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(check(r, "intake.exists")).toBeUndefined();
    expect(check(r, "results.consistency")).toBeUndefined();
    expect(outcome(r, "batch.proof")).toBe("pass");
    expect(outcome(r, "time.issue")).toBe("pass");
  });
});

describe("INVALID", () => {
  // T2: a COA changed by one byte no longer matches its record.
  test("a file that differs by one byte", async () => {
    const w = new World();
    const file = w.file.slice();
    file[3] = (file[3] as number) ^ 1;
    const r = await verify({ mode: "bundle", bundle: w.bundle(), file }, w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "file.hash")).toBe("fail");
  });

  // T2: a record changed after it was hashed no longer matches its hash.
  test("a record altered after hashing", async () => {
    const w = new World();
    const b = w.bundle();
    (b.record as CoaRecord).report.result = "fail";
    const r = await verify(w.linkInput(b), w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.hash")).toBe("fail");
  });

  test("a forged record with a consistent hash is not on-chain", async () => {
    const w = new World();
    const forged = clone(w.coa);
    forged.report.result = "fail";
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(forged) }, w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(check(r, "chain.exists")).toMatchObject({ outcome: "fail", detail: "not found" });
  });

  test("a link whose id is not the record's", async () => {
    const w = new World();
    const r = await verify(
      { ...w.linkInput(), id: "7ZZZZZZZZZZZZZZZZZZZZZZZZZ" },
      w.trust(),
      w.deps(),
    );
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.id")).toBe("fail");
  });

  // T19: a record names its issuer, and is refused under any other.
  // T22: a verifier that pins the issuer refuses another issuer's record.
  test("a record issued under another issuer than the trusted one", async () => {
    const w = new World();
    const r = await verify(
      w.linkInput(),
      w.trust({ issuer: { ...issuer, issuerId: 2 } }),
      w.deps(),
    );
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.issuer")).toBe("fail");
  });

  test("on-chain fields that disagree with the record", async () => {
    const w = new World();
    const other = clone(w.coa);
    other.report.number = "OTHER";
    const otherHash = recordHash(other);
    w.record(otherHash, KIND.Coa, { fileHash: "1".repeat(64), purpose: 2, at: ISSUED + 120 });
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(other) }, w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(check(r, "chain.fields")?.outcome).toBe("fail");
  });

  test("a COA bundle whose hash is on-chain as an intake", async () => {
    const w = new World();
    const other = clone(w.coa);
    other.report.number = "AS-INTAKE";
    w.record(recordHash(other), KIND.Intake, { at: ISSUED + 120 });
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(other) }, w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(check(r, "chain.exists")?.detail).toMatch(/wrong kind/);
  });

  test("something that is not a bundle", async () => {
    const w = new World();
    for (const bundle of [null, 42, { type: "coa-bundle" }, { ...w.bundle(), extra: 1 }]) {
      const r = await verify({ mode: "bundle", bundle }, w.trust(), w.deps());
      expect(r.verdict).toBe("INVALID");
      expect(outcome(r, "bundle.schema")).toBe("fail");
    }
  });

  test("a record that fails its schema", async () => {
    const w = new World();
    const b = w.bundle();
    (b.record as { v: number }).v = 2;
    const r = await verify({ mode: "bundle", bundle: b }, w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.schema")).toBe("fail");
  });
});

describe("supersession, revocation, invalidation, re-attestation", () => {
  function superseded(w: World) {
    const coa2 = clone(w.coa);
    coa2.coaId = "0ABCDEFGHJKMNPQRSTVWXYZ012";
    coa2.report.revision = 1;
    coa2.report.supersedes = {
      recordHash: w.coaHash,
      coaId: w.coa.coaId,
      reasonCode: "minor-correction",
      reason: "Corrected the client address.",
    };
    const hash = recordHash(coa2);
    w.record(hash, KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: coa2.file.sha256,
      supersedes: w.coaHash,
      at: ISSUED + 600,
    });
    return { coa2, hash };
  }

  test("the original is VALID_SUPERSEDED, naming its successor; the successor is VALID", async () => {
    const w = new World();
    const { coa2, hash } = superseded(w);
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID_SUPERSEDED");
    expect(r.status).toMatchObject({ effective: "superseded", successor: hash });
    const r2 = await verify({ mode: "bundle", bundle: w.bundleFor(coa2) }, w.trust(), w.deps());
    expect(r2.verdict).toBe("VALID");
    expect(r2.history?.map((h) => h.status)).toEqual(["active", "superseded", "active"]);
  });

  test("revoked, with the notice checked against the on-chain reason hash", async () => {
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
    const r = await verify(w.linkInput(w.bundle({ revocation: notice })), w.trust(), w.deps());
    expect(r.verdict).toBe("REVOKED");
    expect(r.status).toMatchObject({
      effective: "revoked",
      reasonCode: 1,
      reason: "issued-in-error",
      notice: "verified",
    });
    const tampered = { ...notice, reason: "Something else." };
    const r2 = await verify(w.linkInput(w.bundle({ revocation: tampered })), w.trust(), w.deps());
    expect(r2.status?.notice).toBe("mismatch");
    const r3 = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r3.status?.notice).toBe("absent");
  });

  test("a record made by a key invalidated from before it is INVALID, and NOT_FOUND by file", async () => {
    const w = new World();
    w.push({ name: "SignerInvalidated", signer: S1, invalidFrom: ISSUED }, ISSUED + 1000);
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(check(r, "chain.exists")?.detail).toBe("the record is void");
    const f = await verify({ mode: "file", file: w.file }, w.trust(), w.deps());
    expect(f.verdict).toBe("NOT_FOUND");
  });

  test("re-attested by a new signer, it is VALID again with its original time", async () => {
    const w = new World();
    w.push({ name: "SignerInvalidated", signer: S1, invalidFrom: ISSUED }, ISSUED + 1000);
    w.push(
      { name: "SignerSet", signer: S2, validFrom: ISSUED + 1100, validUntil: 0 },
      ISSUED + 1100,
    );
    w.push({ name: "Reattested", recordHash: w.coaHash, signer: S2 }, ISSUED + 1200);
    w.finalized = ISSUED + 5000;
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.status?.recordedAt).toBe(ISSUED + 60);
  });

  test("by file: a void successor is followed back to the record before it", async () => {
    const w = new World();
    // A successor with the same file, made by a key later invalidated from that moment.
    const coa2 = clone(w.coa);
    coa2.coaId = "0ABCDEFGHJKMNPQRSTVWXYZ012";
    coa2.report.revision = 1;
    coa2.report.supersedes = {
      recordHash: w.coaHash,
      coaId: w.coa.coaId,
      reasonCode: "other",
      reason: "x",
    };
    w.push({ name: "SignerSet", signer: S2, validFrom: ISSUED + 100, validUntil: 0 }, ISSUED + 100);
    w.record(recordHash(coa2), KIND.Coa, {
      fileHash: w.coa.file.sha256,
      supersedes: w.coaHash,
      at: ISSUED + 700,
      signer: S2,
    });
    w.push({ name: "SignerInvalidated", signer: S2, invalidFrom: ISSUED + 700 }, ISSUED + 800);
    const f = await verify({ mode: "file", file: w.file }, w.trust(), w.deps());
    expect(f.verdict).toBe("VALID");
    expect(f.recordHash).toBe(w.coaHash);
  });
});

describe("spec 6 MUSTs not covered elsewhere", () => {
  test("ext is covered by the hash and otherwise ignored", async () => {
    const w = new World();
    const rec = clone(w.coa);
    (rec as { ext?: unknown }).ext = { labSystem: { batchNo: 7, notes: ["anything"] } };
    w.events.pop();
    w.record(recordHash(rec), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: rec.file.sha256,
      at: ISSUED + 60,
    });
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(rec) }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
  });

  test("by file: a walk that lands on a record for another file is NOT_FOUND", async () => {
    const w = new World();
    // A void successor holds this file; the record it supersedes is for a different file.
    const coa2 = clone(w.coa);
    coa2.coaId = "0ABCDEFGHJKMNPQRSTVWXYZ012";
    coa2.report.revision = 1;
    coa2.report.supersedes = {
      recordHash: w.coaHash,
      coaId: w.coa.coaId,
      reasonCode: "other",
      reason: "x",
    };
    coa2.file = { ...coa2.file, sha256: sha256Hex(utf8Encode("another pdf")) };
    w.push({ name: "SignerSet", signer: S2, validFrom: ISSUED + 100, validUntil: 0 }, ISSUED + 100);
    w.record(recordHash(coa2), KIND.Coa, {
      fileHash: coa2.file.sha256,
      supersedes: w.coaHash,
      at: ISSUED + 700,
      signer: S2,
    });
    w.push({ name: "SignerInvalidated", signer: S2, invalidFrom: ISSUED + 700 }, ISSUED + 800);
    const r = await verify({ mode: "file", file: utf8Encode("another pdf") }, w.trust(), w.deps());
    expect(r.verdict).toBe("NOT_FOUND");
  });

  test("a plain-HTTP verification host is refused unless development hosts are allowed", async () => {
    const w = new World();
    const input = { ...w.linkInput(), baseUrl: "http://localhost:5173" };
    const deps = w.deps();
    deps.fetchDocument = async () => utf8Encode(JSON.stringify({ ...w.metadata }));
    const prod = await verify(input, w.trust({ resolvedFromDomain: true }), deps);
    expect(prod.verdict).toBe("INVALID");
    expect(prod.core.find((c) => c.id === "issuer.binding")?.detail).toMatch(/development only/);
    const dev = await verify(
      input,
      w.trust({ resolvedFromDomain: true, allowDevelopmentHosts: true }),
      deps,
    );
    expect(dev.core.find((c) => c.id === "issuer.binding")?.detail).not.toMatch(/development only/);
  });
});

describe("file-only mode", () => {
  test("finds the record by the file's hash", async () => {
    const w = new World();
    const r = await verify({ mode: "file", file: w.file }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.recordHash).toBe(w.coaHash);
  });

  // T1: a file with no record under the lab's issuer is NOT_FOUND.
  test("a re-saved copy is NOT_FOUND", async () => {
    const w = new World();
    const copy = new Uint8Array([...w.file, 0x0a]);
    const r = await verify({ mode: "file", file: copy }, w.trust(), w.deps());
    expect(r.verdict).toBe("NOT_FOUND");
  });

  test("tries every records registry of the issuer", async () => {
    const w = new World();
    const elsewhere = { chainId: 10, registry: `0x${"33".repeat(20)}`, issuerId: 4 };
    const deps = w.deps();
    const real = deps.chain;
    deps.chain = {
      snapshot: async (chainId, registry) => {
        if (chainId === 10) return emptySnapshot(chainId, registry);
        return real.snapshot(chainId, registry);
      },
    };
    const r = await verify(
      { mode: "file", file: w.file },
      w.trust({ recordsRegistries: [elsewhere, issuer] }),
      deps,
    );
    expect(r.verdict).toBe("VALID");
  });
});

function emptySnapshot(chainId: number, registry: string): RegistrySnapshot {
  return {
    chainId,
    registry,
    blockNumber: 1,
    getRecord: async () => undefined,
    getSigner: async () => ({ validFrom: 0, validUntil: 0, invalidFrom: 0 }),
    getIssuer: async () => undefined,
    recordHashByFile: async () => undefined,
    batchRecords: async () => [],
    finalizedTimestamp: async () => 0,
  };
}

describe("PENDING", () => {
  function pendingWorld() {
    const w = new World();
    w.events.splice(
      w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
      1,
    );
    w.now = ISSUED + 120;
    const { anchor: _anchor, ...b } = w.bundle();
    return { w, b };
  }

  test("link mode, no anchor, issued in the last 24 hours, not yet on-chain", async () => {
    const { w, b } = pendingWorld();
    const r = await verify(w.linkInput(b), w.trust(), w.deps());
    expect(r.verdict).toBe("PENDING");
  });

  test("never for a bundle the user supplies", async () => {
    const { w, b } = pendingWorld();
    expect((await verify({ mode: "bundle", bundle: b }, w.trust(), w.deps())).verdict).toBe(
      "INVALID",
    );
  });

  test("not when the bundle claims an anchor, or the COA is older than 24 hours", async () => {
    const { w, b } = pendingWorld();
    expect((await verify(w.linkInput(w.bundle()), w.trust(), w.deps())).verdict).toBe("INVALID");
    w.now = ISSUED + 25 * 3600;
    expect((await verify(w.linkInput(b), w.trust(), w.deps())).verdict).toBe("INVALID");
  });

  test("not when the record is malformed or for another issuer", async () => {
    const { w, b } = pendingWorld();
    expect(
      (await verify({ ...w.linkInput(b), id: "7ZZZZZZZZZZZZZZZZZZZZZZZZZ" }, w.trust(), w.deps()))
        .verdict,
    ).toBe("INVALID");
  });
});

describe("ERROR", () => {
  test("the chain cannot be read", async () => {
    const w = new World();
    const deps = {
      ...w.deps(),
      chain: { snapshot: async () => Promise.reject(new Error("endpoints disagree")) },
    };
    const r = await verify(w.linkInput(), w.trust(), deps);
    expect(r.verdict).toBe("ERROR");
    expect(r.error).toMatch(/endpoints disagree/);
  });

  test("the chain reports an effective status its raw fields do not support", async () => {
    const w = new World();
    const deps = w.deps();
    const real = deps.chain;
    deps.chain = {
      snapshot: async (c, reg) => {
        const s = await real.snapshot(c, reg);
        return {
          ...s,
          getRecord: async (id, h) => {
            const v = await s.getRecord(id, h);
            return v === undefined ? v : { ...v, effective: 3 as const };
          },
        };
      },
    };
    const r = await verify(w.linkInput(), w.trust(), deps);
    expect(r.verdict).toBe("ERROR");
    expect(r.error).toMatch(/raw fields/);
  });

  test("the issuer's domain is unreachable when the issuer was resolved from it", async () => {
    const w = new World();
    w.fetchable = false;
    const r = await verify(w.linkInput(), w.trust({ resolvedFromDomain: true }), w.deps());
    expect(r.verdict).toBe("ERROR");
  });
});

describe("issuer.binding", () => {
  test("core when resolved from a domain: pass gives VALID", async () => {
    const w = new World();
    const r = await verify(w.linkInput(), w.trust({ resolvedFromDomain: true }), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.core.find((c) => c.id === "issuer.binding")?.outcome).toBe("pass");
  });

  test("core when resolved from a domain: an inconsistent document gives INVALID", async () => {
    const w = new World();
    const deps = w.deps();
    const md = { ...w.metadata, name: "Someone Else" };
    deps.fetchDocument = async () => utf8Encode(JSON.stringify(md));
    const r = await verify(w.linkInput(), w.trust({ resolvedFromDomain: true }), deps);
    expect(r.verdict).toBe("INVALID");
    expect(r.core.find((c) => c.id === "issuer.binding")?.detail).toMatch(/metadataHash/);
  });

  // T3: a look-alike host does not bind to the lab's issuer.
  test("a domain that is not the verification host's parent is inconsistent", async () => {
    const w = new World();
    w.registerWith({ ...w.metadata, domain: "otherlab.com" });
    const r = await verify(w.linkInput(), w.trust({ resolvedFromDomain: true }), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(r.core.find((c) => c.id === "issuer.binding")?.detail).toMatch(/otherlab\.com/);
  });

  test("extended when pinned: unreachable is a warning and the verdict stands", async () => {
    const w = new World();
    w.fetchable = false;
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "issuer.binding")).toBe("warn");
  });
});

describe("batch.proof and batch.history", () => {
  test("a missing proof fails the check and is never hidden; the verdict stands", async () => {
    const w = new World();
    const { batch: _b, ...b } = w.bundle();
    const r = await verify(w.linkInput(b), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(check(r, "batch.proof")).toMatchObject({ outcome: "fail" });
    expect(check(r, "batch.proof")?.detail).toMatch(/missing proof for key k1/);
    expect(outcome(r, "batch.history")).toBe("skip");
  });

  test("an invalid proof fails", async () => {
    const w = new World();
    const { sigma } = signBatchRef(SK, { ...w.tracking, id: "OTHER|LOT" });
    const b = w.bundle({ batch: { proofs: [{ authority: { ...issuer }, keyId: "k1", sigma }] } });
    const r = await verify(w.linkInput(b), w.trust(), w.deps());
    expect(outcome(r, "batch.proof")).toBe("fail");
  });

  test("a proof from an authority the policy does not accept is ignored, so the required one is missing", async () => {
    const w = new World();
    const state = { ...issuer, issuerId: 500 };
    const b = w.bundle({ batch: { proofs: [{ authority: state, keyId: "k1", sigma: w.sigma }] } });
    const r = await verify(w.linkInput(b), w.trust(), w.deps());
    expect(check(r, "batch.proof")?.detail).toMatch(/missing proof/);
  });

  test("no tracking key: skipped when the on-chain reference is zero", async () => {
    const w = new World();
    const rec = clone(w.coa);
    delete rec.sample.tracking;
    rec.report.number = "NO-TRACKING";
    w.record(recordHash(rec), KIND.Coa, { fileHash: rec.file.sha256, at: ISSUED + 100 });
    const { batch: _b, ...b } = w.bundleFor(rec);
    const r = await verify({ mode: "bundle", bundle: b }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(check(r, "batch.proof")).toMatchObject({ outcome: "skip" });
  });

  test("stale metadata in the bundle cannot vouch for a key", async () => {
    const w = new World();
    const updated = { ...w.metadata, updatedAt: "2026-11-09T20:00:00Z" };
    w.push(
      { name: "IssuerMetadataUpdated", metadataHash: recordHash(updated), metadataURI: "" },
      ISSUED + 100,
    );
    w.fetchable = false;
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(check(r, "batch.proof")?.detail).toMatch(/no verified issuer metadata/);
  });

  test("a lost key is a warning, and its stored proof still links history", async () => {
    const w = new World();
    const k1 = w.metadata.vrfKeys[0] as (typeof w.metadata.vrfKeys)[0];
    const md = {
      ...w.metadata,
      vrfKeys: [{ ...k1, status: "lost" as const, lostAt: "2026-11-09T18:00:00Z" }],
    };
    w.push(
      { name: "IssuerMetadataUpdated", metadataHash: recordHash(md), metadataURI: "" },
      ISSUED + 100,
    );
    w.metadata = md;
    const r = await verify(w.linkInput(w.bundle()), w.trust(), w.deps());
    expect(check(r, "batch.proof")).toMatchObject({ outcome: "warn" });
    expect(outcome(r, "batch.history")).toBe("pass");
  });

  // T6: void records stay in the batch history.
  // T23: a voided record is never removed, only marked, with the time.
  test("a void record stays in the history, marked with the time its key was invalidated from", async () => {
    const w = new World();
    w.push({ name: "SignerSet", signer: S2, validFrom: ISSUED + 100, validUntil: 0 }, ISSUED + 100);
    const voided = "ab".repeat(32);
    w.record(voided, KIND.Intake, { batchRef: w.batchRef, at: ISSUED + 200, signer: S2 });
    w.push({ name: "SignerInvalidated", signer: S2, invalidFrom: ISSUED + 150 }, ISSUED + 400);
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.history?.find((h) => h.recordHash === voided)).toMatchObject({
      kind: KIND.Intake,
      status: "void",
      voidFrom: ISSUED + 150,
    });
    expect(r.history?.filter((h) => h.voidFrom !== undefined)).toHaveLength(1);
  });
});

describe("state mode: one batch authority for every lab (14.1)", () => {
  test("a state verifier checks the state's proof and shows the batch at both labs", async () => {
    const { w, bundle, deps } = twoLabs();
    const trust = w.trust({ policy: batchAuthorityPolicy([STATE]), batchAcrossIssuers: true });
    const r = await verify(w.linkInput(bundle), trust, deps);
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "batch.proof")).toBe("pass");
    expect(r.history?.map((h) => [h.issuerId, h.kind])).toEqual([
      [1, KIND.Intake],
      [1, KIND.Coa],
      [LAB_B, KIND.Intake],
      [LAB_B, KIND.Coa],
    ]);
  });

  describe("the lot's parties, vouched for by the state", () => {
    const labA = { ...issuer, issuerId: 1 };
    const labB = { ...issuer, issuerId: LAB_B };
    const run = async (
      serve: (s: ReturnType<typeof twoLabs>) => unknown,
      vouched = [labA, labB],
    ) => {
      const s = twoLabs();
      const { doc } = vouch(s.w, s.batchRef, vouched);
      const trust = s.w.trust({ policy: batchAuthorityPolicy([STATE]), batchAcrossIssuers: true });
      const deps = {
        ...s.w.deps(),
        authorityMetadata: s.deps.authorityMetadata,
        lotParties: async () => serve({ ...s, doc } as never),
      };
      const r = await verify(s.w.linkInput(s.bundle), trust, deps);
      return { r, doc };
    };
    const check = (r: VerificationResult) => r.extended.find((c) => c.id === "batch.parties");

    test("every issuer in the history is a party: pass, and each entry says so", async () => {
      const { r } = await run((s) => (s as unknown as { doc: unknown }).doc);
      expect(r.verdict).toBe("VALID");
      expect(check(r)?.outcome).toBe("pass");
      expect(r.history?.filter((h) => h.issuerId !== undefined).every((h) => h.party)).toBe(true);
      expect(
        r.history?.some((h) => h.kind === KIND.Statement && h.issuerId === STATE.issuerId),
      ).toBe(true);
    });

    test("an issuer that recorded under the lot but is not on the list is named, and marked", async () => {
      const { r } = await run((s) => (s as unknown as { doc: unknown }).doc, [labA]);
      expect(r.verdict).toBe("VALID");
      expect(check(r)).toMatchObject({ outcome: "warn", values: { outsiders: [LAB_B] } });
      expect(check(r)?.detail).toContain(`issuer ${LAB_B}`);
      expect(r.history?.filter((h) => h.party === false).map((h) => h.issuerId)).toEqual([
        LAB_B,
        LAB_B,
      ]);
    });

    test("no list published: skipped, and no entry is marked", async () => {
      const { r } = await run(() => undefined);
      expect(check(r)).toMatchObject({ outcome: "skip" });
      expect(r.history?.some((h) => h.party !== undefined)).toBe(false);
    });

    test("a list the state did not record, or for another lot, is not believed", async () => {
      const { doc } = await run(() => undefined);
      const forged = { ...doc, parties: [...doc.parties, { ...issuer, issuerId: 99 }] };
      expect(check((await run(() => forged)).r)?.outcome).toBe("fail");
      const elsewhere = { ...doc, batchRef: "ab".repeat(32) };
      expect(check((await run(() => elsewhere)).r)?.outcome).toBe("fail");
      expect(check((await run(() => ({ not: "a list" }))).r)?.outcome).toBe("fail");
    });

    test("a list the state has revoked is not believed", async () => {
      const s = twoLabs();
      const { doc, hash } = vouch(s.w, s.batchRef, [labA, labB]);
      s.w.push(
        { name: "Revoked", recordHash: hash, reasonCode: 1, reasonHash: "cd".repeat(32), by: S1 },
        ISSUED + 20_000,
        STATE.issuerId,
      );
      const trust = s.w.trust({ policy: batchAuthorityPolicy([STATE]), batchAcrossIssuers: true });
      const r = await verify(s.w.linkInput(s.bundle), trust, {
        ...s.w.deps(),
        authorityMetadata: s.deps.authorityMetadata,
        lotParties: async () => doc,
      });
      expect(check(r)).toMatchObject({ outcome: "fail" });
    });

    test("a fetcher that fails is a list not fetched: the verdict stands, the check is skipped", async () => {
      const s = twoLabs();
      vouch(s.w, s.batchRef, [labA, labB]);
      const trust = s.w.trust({ policy: batchAuthorityPolicy([STATE]), batchAcrossIssuers: true });
      const r = await verify(s.w.linkInput(s.bundle), trust, {
        ...s.w.deps(),
        authorityMetadata: s.deps.authorityMetadata,
        lotParties: async () => {
          throw new Error("network down");
        },
      });
      expect(r.verdict).toBe("VALID");
      expect(check(r)).toMatchObject({ outcome: "skip" });
      expect(check(r)?.detail).toContain("could not be fetched");
    });

    test("a verifier that cannot fetch lists emits no such check, as before", async () => {
      const s = twoLabs();
      vouch(s.w, s.batchRef, [labA, labB]);
      const trust = s.w.trust({ policy: batchAuthorityPolicy([STATE]), batchAcrossIssuers: true });
      const r = await verify(s.w.linkInput(s.bundle), trust, {
        ...s.w.deps(),
        authorityMetadata: s.deps.authorityMetadata,
      });
      expect(check(r)).toBeUndefined();
    });
  });

  test("without reading across issuers, only the lab's own records", async () => {
    const { w, bundle, deps } = twoLabs();
    const r = await verify(
      w.linkInput(bundle),
      w.trust({ policy: batchAuthorityPolicy([STATE]) }),
      deps,
    );
    expect(r.history?.map((h) => h.issuerId)).toEqual([undefined, undefined]);
  });

  test("a verifier that does not accept the state's authority cannot check the reference", async () => {
    const { w, bundle, deps } = twoLabs();
    const r = await verify(w.linkInput(bundle), w.trust(), deps);
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "batch.proof")).toBe("fail");
    expect(r.history).toBeUndefined();
  });
});

describe("state mode: the regulator's list of licensed labs (14.1)", () => {
  const labA = { ...issuer, issuerId: 1 };
  const labB = { ...issuer, issuerId: LAB_B };
  const run = async (
    serve: (doc: unknown) => unknown,
    licensed = [labA, labB],
    regulators = [STATE],
  ) => {
    const s = twoLabs();
    const { doc } = license(s.w, licensed);
    const trust = s.w.trust({
      policy: batchAuthorityPolicy([STATE]),
      batchAcrossIssuers: true,
      regulators,
    });
    const r = await verify(s.w.linkInput(s.bundle), trust, {
      ...s.w.deps(),
      authorityMetadata: s.deps.authorityMetadata,
      licensedLabs: async () => serve(doc),
    });
    return { r, doc };
  };
  const check = (r: VerificationResult) => r.extended.find((c) => c.id === "issuer.licensed");

  test("an issuer on the regulator's list passes", async () => {
    const { r } = await run((d) => d);
    expect(r.verdict).toBe("VALID");
    expect(check(r)).toMatchObject({ outcome: "pass", values: { regulator: STATE.issuerId } });
  });

  test("an issuer not on the list is a warning, and the verdict stands", async () => {
    const { r } = await run((d) => d, [labB]);
    expect(r.verdict).toBe("VALID");
    expect(check(r)).toMatchObject({ outcome: "warn" });
  });

  test("no list published: skipped", async () => {
    expect(check((await run(() => undefined)).r)).toMatchObject({ outcome: "skip" });
  });

  test("a list the regulator did not record, or that is not a list, is not believed", async () => {
    const { doc } = await run(() => undefined);
    const forged = { ...doc, labs: [...doc.labs, { ...issuer, issuerId: 99 }] };
    expect(check((await run(() => forged)).r)?.outcome).toBe("fail");
    expect(check((await run(() => ({ not: "a list" }))).r)?.outcome).toBe("fail");
    // A list under another regulator's name is not this regulator's.
    expect(
      check((await run(() => ({ ...doc, regulator: { ...issuer, issuerId: 9 } }))).r)?.outcome,
    ).toBe("fail");
  });

  test("a list the regulator has revoked is not believed", async () => {
    const s = twoLabs();
    const { doc, hash } = license(s.w, [labA, labB]);
    s.w.push(
      { name: "Revoked", recordHash: hash, reasonCode: 1, reasonHash: "cd".repeat(32), by: S1 },
      ISSUED + 20_000,
      STATE.issuerId,
    );
    const trust = s.w.trust({
      policy: batchAuthorityPolicy([STATE]),
      batchAcrossIssuers: true,
      regulators: [STATE],
    });
    const r = await verify(s.w.linkInput(s.bundle), trust, {
      ...s.w.deps(),
      authorityMetadata: s.deps.authorityMetadata,
      licensedLabs: async () => doc,
    });
    expect(check(r)).toMatchObject({ outcome: "fail" });
  });

  test("a fetcher that fails is a list not fetched: the verdict stands", async () => {
    const { r } = await run(() => {
      throw new Error("network down");
    });
    expect(r.verdict).toBe("VALID");
    expect(check(r)?.outcome).toBe("skip");
    expect(check(r)?.detail).toContain("could not be fetched");
  });

  test("with no regulator configured, or no fetcher, there is no such check", async () => {
    expect(check((await run((d) => d, [labA], [])).r)).toBeUndefined();
    const s = twoLabs();
    license(s.w, [labA]);
    const r = await verify(s.w.linkInput(s.bundle), s.w.trust({ regulators: [STATE] }), s.w.deps());
    expect(check(r)).toBeUndefined();
  });
});

describe("a brand's acknowledgment of this COA (14.2)", () => {
  const brand = STATE; // any issuer that is not the lab
  const run = async (
    serve: (ack: ReturnType<typeof brandAck>) => unknown,
    over: { record?: boolean; brands?: IssuerRef[]; lot?: string } = {},
  ) => {
    const s = twoLabs();
    const ack = brandAck(
      brand,
      1,
      { issuer: issuer, recordHash: s.w.coaHash },
      over.lot ?? "LOT-42",
      "Hemp Gummies 25mg",
    );
    if (over.record !== false) acknowledge(s.w, ack);
    const r = await verify(s.w.linkInput(s.bundle), s.w.trust({ brands: over.brands ?? [brand] }), {
      ...s.w.deps(),
      authorityMetadata: s.deps.authorityMetadata,
      brandAck: async () => serve(ack),
    });
    return { r, ack };
  };
  const check = (r: VerificationResult) => r.extended.find((c) => c.id === "brand.ack");

  test("a brand that recorded its acknowledgment: pass, with the lot and product it says", async () => {
    const { r } = await run((a) => a);
    expect(r.verdict).toBe("VALID");
    expect(check(r)).toMatchObject({
      outcome: "pass",
      values: { acks: [{ brand: brand.issuerId, lot: "LOT-42", product: "Hemp Gummies 25mg" }] },
    });
  });

  test("none published: skipped. Not a verdict, and not a failure", async () => {
    expect(check((await run(() => undefined)).r)).toMatchObject({ outcome: "skip" });
  });

  test("an acknowledgment the brand did not record, that is for another COA, or that is not one: fail", async () => {
    expect(check((await run((a) => a, { record: false })).r)?.outcome).toBe("fail");
    const other = (a: ReturnType<typeof brandAck>) => ({
      ...a,
      coa: { ...a.coa, recordHash: "ab".repeat(32) },
    });
    expect(check((await run(other)).r)?.outcome).toBe("fail");
    const forged = (a: ReturnType<typeof brandAck>) => ({ ...a, lot: "LOT-99" });
    expect(check((await run(forged)).r)?.outcome).toBe("fail");
    expect(check((await run(() => ({ not: "an acknowledgment" }))).r)?.outcome).toBe("fail");
    const asOther = (a: ReturnType<typeof brandAck>) => ({
      ...a,
      brand: { ...a.brand, issuerId: 9 },
    });
    expect(check((await run(asOther)).r)?.outcome).toBe("fail");
  });

  test("a brand revoked its acknowledgment: not believed", async () => {
    const s = twoLabs();
    const ack = brandAck(
      brand,
      1,
      { issuer: issuer, recordHash: s.w.coaHash },
      "LOT-42",
      "Hemp Gummies 25mg",
    );
    const hash = acknowledge(s.w, ack);
    s.w.push(
      { name: "Revoked", recordHash: hash, reasonCode: 1, reasonHash: "cd".repeat(32), by: S1 },
      ISSUED + 20_000,
      brand.issuerId,
    );
    const r = await verify(s.w.linkInput(s.bundle), s.w.trust({ brands: [brand] }), {
      ...s.w.deps(),
      authorityMetadata: s.deps.authorityMetadata,
      brandAck: async () => ack,
    });
    expect(check(r)?.outcome).toBe("fail");
  });

  test("a fetcher that fails, no brands configured, or no fetcher: the verdict stands, nothing is emitted unless asked", async () => {
    const s = twoLabs();
    const down = await verify(s.w.linkInput(s.bundle), s.w.trust({ brands: [brand] }), {
      ...s.w.deps(),
      authorityMetadata: s.deps.authorityMetadata,
      brandAck: async () => {
        throw new Error("network down");
      },
    });
    expect(down.verdict).toBe("VALID");
    expect(check(down)).toMatchObject({ outcome: "skip" });
    expect(check(down)?.detail).toContain("could not be fetched");
    expect(check((await run((a) => a, { brands: [] })).r)).toBeUndefined();
    expect(
      check(await verify(s.w.linkInput(s.bundle), s.w.trust({ brands: [brand] }), s.w.deps())),
    ).toBeUndefined();
  });
});

describe("the transparency report counted this COA (14.3)", () => {
  const PERIOD = "2026-11";
  const AFTER = Date.UTC(2026, 11, 5) / 1000;
  const other = (n: number): TransparencyLeaf => ({
    recordHash: String(n).repeat(64).slice(0, 64),
    flags: { result: "pass", purpose: "compliance", matrix: "flower", reissue: false, panels: [] },
  });
  /** A world whose lab recorded a report for November, and serves what `serve` says. */
  function setup(opts: { counted?: boolean; record?: boolean; leaves?: TransparencyLeaf[] } = {}) {
    const w = new World();
    w.now = AFTER;
    const mine: TransparencyLeaf = { recordHash: w.coaHash, flags: outcomeFlags(w.coa) };
    const leaves = opts.leaves ?? [other(1), ...(opts.counted === false ? [] : [mine]), other(2)];
    const report = transparencyReport(issuer, PERIOD, leaves);
    if (opts.record !== false)
      w.record(transparencyReportHash(report), KIND.Statement, { at: ISSUED + 200 });
    return { w, report, leaves, mine };
  }
  const run = async (
    s: ReturnType<typeof setup>,
    serve: (s: ReturnType<typeof setup>) => { report?: unknown; proof?: unknown } | undefined = (
      x,
    ) => ({
      report: x.report,
      proof: transparencyProof(PERIOD, x.leaves, x.w.coaHash),
    }),
  ) =>
    verify(s.w.linkInput(), s.w.trust(), {
      ...s.w.deps(),
      transparency: async () => serve(s),
    });
  const check = (r: VerificationResult) => r.extended.find((c) => c.id === "transparency.counted");

  test("a COA the report counts, as what it is, passes", async () => {
    const r = await run(setup());
    expect(r.verdict).toBe("VALID");
    expect(check(r)).toMatchObject({ outcome: "pass", values: { period: PERIOD } });
  });

  test("a COA the report leaves out is a warning, and the verdict stands", async () => {
    const s = setup({ counted: false });
    const r = await run(s);
    expect(r.verdict).toBe("VALID");
    expect(check(r)).toMatchObject({ outcome: "warn" });
    expect(check(r)?.detail).toContain("not counted");
  });

  test("counted as something else is a warning", async () => {
    const s = setup();
    const flipped = s.leaves.map((l) =>
      l.recordHash === s.w.coaHash
        ? {
            ...l,
            flags: {
              ...l.flags,
              result: l.flags.result === "pass" ? ("fail" as const) : ("pass" as const),
            },
          }
        : l,
    );
    const report = transparencyReport(issuer, PERIOD, flipped);
    s.w.record(transparencyReportHash(report), KIND.Statement, { at: ISSUED + 300 });
    const r = await run(s, () => ({
      report,
      proof: transparencyProof(PERIOD, flipped, s.w.coaHash),
    }));
    expect(check(r)).toMatchObject({ outcome: "warn" });
    expect(check(r)?.detail).toContain("something other");
  });

  test("a report the issuer did not record, a proof to another root or for another COA: fail", async () => {
    expect(check(await run(setup({ record: false })))?.outcome).toBe("fail");
    const s = setup();
    const elsewhere = transparencyProof(
      PERIOD,
      [other(1), other(2), { ...(s.leaves[1] as TransparencyLeaf), recordHash: s.w.coaHash }],
      s.w.coaHash,
    );
    const r = await run(s, (x) => ({
      report: x.report,
      proof: { ...elsewhere, root: "ab".repeat(32) },
    }));
    expect(check(r)?.outcome).toBe("fail");
    const forOther = transparencyProof(PERIOD, s.leaves, other(1).recordHash);
    expect(check(await run(s, (x) => ({ report: x.report, proof: forOther })))?.outcome).toBe(
      "fail",
    );
    expect(check(await run(s, () => ({ report: { not: "a report" } })))?.outcome).toBe("fail");
  });

  test("nothing published, a month not over, a fetcher that fails, or no fetcher: no verdict change, no failure", async () => {
    expect(check(await run(setup(), () => undefined))).toMatchObject({ outcome: "skip" });
    const early = setup();
    early.w.now = Date.UTC(2026, 10, 20) / 1000;
    expect(check(await run(early))).toMatchObject({ outcome: "skip" });
    const down = setup();
    const r = await verify(down.w.linkInput(), down.w.trust(), {
      ...down.w.deps(),
      transparency: async () => {
        throw new Error("network down");
      },
    });
    expect(r.verdict).toBe("VALID");
    expect(check(r)?.outcome).toBe("skip");
    const bare = setup();
    expect(check(await verify(bare.w.linkInput(), bare.w.trust(), bare.w.deps()))).toBeUndefined();
  });
});

describe("intake checks", () => {
  test("a record that names no intake is a warning", async () => {
    const w = new World();
    const rec = clone(w.coa);
    delete rec.sample.intake;
    w.events.pop();
    w.record(recordHash(rec), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: rec.file.sha256,
      at: ISSUED + 60,
    });
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(rec) }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "intake.exists")).toBe("warn");
    expect(outcome(r, "intake.batch")).toBe("skip");
  });

  test("an intake that is not on-chain fails; a revoked intake warns", async () => {
    const w = new World();
    w.events.splice(2, 1); // drop the intake
    let r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(outcome(r, "intake.exists")).toBe("fail");
    const w2 = new World();
    w2.push(
      {
        name: "Revoked",
        recordHash: w2.intakeHash,
        reasonCode: 1,
        reasonHash: "0".repeat(64),
        by: S1,
      },
      ISSUED + 30,
    );
    r = await verify(w2.linkInput(), w2.trust(), w2.deps());
    expect(outcome(r, "intake.exists")).toBe("warn");
  });

  test("an intake with another batch reference fails intake.batch", async () => {
    const w = new World();
    w.events.splice(2, 1);
    w.record(w.intakeHash, KIND.Intake, { batchRef: "4".repeat(64), at: RECEIVED + 600 });
    const r = await verify(w.linkInput(), w.trust(), w.deps());
    expect(outcome(r, "intake.batch")).toBe("fail");
  });

  test("an intake recorded after the COA, or hours after receipt, is a warning", async () => {
    const w = new World();
    w.events.splice(2, 1);
    w.record(w.intakeHash, KIND.Intake, { batchRef: w.batchRef, at: ISSUED + 61 });
    expect(outcome(await verify(w.linkInput(), w.trust(), w.deps()), "intake.timing")).toBe("warn");
    const w2 = new World();
    w2.events.splice(2, 1);
    w2.record(w2.intakeHash, KIND.Intake, { batchRef: w2.batchRef, at: RECEIVED + 5 * 3600 });
    expect(outcome(await verify(w2.linkInput(), w2.trust(), w2.deps()), "intake.timing")).toBe(
      "warn",
    );
  });
});

describe("timing, finality, consistency, seals", () => {
  // T7: late recording is flagged; the chain, not the lab, set the time.
  test("recorded two days after issue: time.issue warns", async () => {
    const w = new World();
    w.events.pop();
    w.record(w.coaHash, KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: w.coa.file.sha256,
      at: ISSUED + 2 * 86400,
    });
    w.now = ISSUED + 3 * 86400;
    w.finalized = w.now;
    expect(outcome(await verify(w.linkInput(), w.trust(), w.deps()), "time.issue")).toBe("warn");
  });

  test("a record in the latest finalized block is final: chain.finality passes", async () => {
    const w = new World();
    w.finalized = ISSUED + 60; // the COA's own block
    expect(outcome(await verify(w.linkInput(), w.trust(), w.deps()), "chain.finality")).toBe(
      "pass",
    );
  });

  test("not yet finalized: chain.finality warns", async () => {
    const w = new World();
    w.finalized = ISSUED;
    expect(outcome(await verify(w.linkInput(), w.trust(), w.deps()), "chain.finality")).toBe(
      "warn",
    );
  });

  test("an inconsistent total: results.consistency warns and the verdict stands", async () => {
    const w = new World();
    const rec = clone(w.coa);
    rec.results.summary = { ...rec.results.summary, totalDelta9Thc: { value: "0.40", unit: "%" } };
    w.events.pop();
    w.record(recordHash(rec), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: rec.file.sha256,
      at: ISSUED + 60,
    });
    const r = await verify({ mode: "bundle", bundle: w.bundleFor(rec) }, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(check(r, "results.consistency")).toMatchObject({ outcome: "warn" });
  });

  test("over 48 hours old with no seal: seal.inclusion warns", async () => {
    const w = new World();
    w.now = ISSUED + 49 * 3600;
    w.finalized = w.now;
    expect(outcome(await verify(w.linkInput(), w.trust(), w.deps()), "seal.inclusion")).toBe(
      "warn",
    );
  });
});

describe("evidence.inclusion", () => {
  function withEvidence(rootAt: number) {
    const w = new World();
    const leaves = [0, 1, 2].map((i) => ({ ...evidenceLeaf(), nonce: `${i}`.padStart(32, "0") }));
    const hashes = leaves.map((l) => recordHash(l));
    const tree = new MerkleTree(hashes.map((h) => hexToBytes(h)));
    const root = bytesToHex(tree.root);
    w.record(root, KIND.EvidenceRoot, { at: rootAt });
    const rec = clone(w.coa);
    rec.evidence = [{ leaf: hashes[1] as string, kind: "raw-data" }];
    w.events.splice(
      w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
      1,
    );
    w.record(recordHash(rec), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: rec.file.sha256,
      at: ISSUED + 60,
    });
    const proof = {
      leaf: leaves[1],
      leafHash: hashes[1],
      root,
      index: 1,
      size: 3,
      path: tree.proof(1).map(bytesToHex),
    };
    return { w, rec, proof };
  }

  test("a proof to a recorded evidence root passes", async () => {
    const { w, rec, proof } = withEvidence(ISSUED);
    const r = await verify(
      { mode: "bundle", bundle: w.bundleFor(rec), evidenceProofs: [proof] },
      w.trust(),
      w.deps(),
    );
    expect(outcome(r, "evidence.inclusion")).toBe("pass");
  });

  test("a root recorded after the COA warns", async () => {
    const { w, rec, proof } = withEvidence(ISSUED + 120);
    const r = await verify(
      { mode: "bundle", bundle: w.bundleFor(rec), evidenceProofs: [proof] },
      w.trust(),
      w.deps(),
    );
    expect(outcome(r, "evidence.inclusion")).toBe("warn");
  });

  test("an invalid proof, or a leaf the record does not list, fails", async () => {
    const { w, rec, proof } = withEvidence(ISSUED);
    const bad = { ...proof, index: 2 };
    let r = await verify(
      { mode: "bundle", bundle: w.bundleFor(rec), evidenceProofs: [bad] },
      w.trust(),
      w.deps(),
    );
    expect(outcome(r, "evidence.inclusion")).toBe("fail");
    const unlisted = clone(rec);
    unlisted.evidence = [{ leaf: "d".repeat(64), kind: "raw-data" }];
    w.events.pop();
    w.record(recordHash(unlisted), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: rec.file.sha256,
      at: ISSUED + 60,
    });
    r = await verify(
      { mode: "bundle", bundle: w.bundleFor(unlisted), evidenceProofs: [proof] },
      w.trust(),
      w.deps(),
    );
    expect(outcome(r, "evidence.inclusion")).toBe("fail");
  });
});

test("the base URL is the verification host", () => {
  expect(BASE_URL).toBe("https://verify.examplelab.com");
});
