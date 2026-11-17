// An audit package around a core test World (spec 9.5): a COA with a raw-data leaf behind it,
// its intake, and a checkpointed run of the audit log. Shared by core's and the CLI's tests.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  AUDIT_GENESIS,
  type AuditLogEntry,
  auditEntryHash,
  type CoaRecord,
  KIND,
  MerkleTree,
  recordHash,
  sha256Hex,
  utf8DecodeStrict,
  utf8Encode,
} from "../src/index.ts";
import { evidenceLeaf, issuer } from "./fixtures.ts";
import { ISSUED, World } from "./world.ts";

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const json = (v: unknown) => utf8Encode(`${JSON.stringify(v, null, 1)}\n`);
export const text = (b: Uint8Array) => utf8DecodeStrict(b);

/** An audit log of `n` entries, hash-chained from the genesis (spec 9.7). */
export function auditLog(n: number): AuditLogEntry[] {
  const out: AuditLogEntry[] = [];
  let prev = AUDIT_GENESIS;
  for (let seq = 1; seq <= n; seq++) {
    const base = {
      seq,
      at: `2026-11-09T14:${String(seq).padStart(2, "0")}:00Z`,
      actor: seq % 2 === 0 ? "user:approver" : "user:publisher",
      action: seq === n ? "coa.approve" : "coa.edit",
      subject: "coa:01KA0000000000000000000000",
      data: { n: seq },
      prevHash: prev,
    };
    const e = { ...base, hash: auditEntryHash(base) };
    out.push(e);
    prev = e.hash;
  }
  return out;
}

/**
 * A lab that issued its COA with a raw-data leaf behind it, and checkpointed its audit log: one
 * evidence batch holds the raw-data leaf and the checkpoint, its root recorded before the COA.
 */
export function auditPackage() {
  const w = new World();
  const log = auditLog(6);
  const last = log.at(-1) as AuditLogEntry;
  const raw = { ...evidenceLeaf(), nonce: `${"0".repeat(31)}1` };
  const checkpoint = {
    ...evidenceLeaf(),
    nonce: `${"0".repeat(31)}2`,
    kind: "audit-log",
    source: undefined,
    labSampleIds: undefined,
    manifest: [{ path: `audit-log/1-${last.seq}`, size: last.seq, sha256: last.hash }],
  };
  const leaves = [raw, clone(checkpoint)].map((l) => JSON.parse(JSON.stringify(l)));
  const hashes = leaves.map((l) => recordHash(l));
  const tree = new MerkleTree(hashes.map((h) => hexToBytes(h)));
  const root = bytesToHex(tree.root);
  w.record(root, KIND.EvidenceRoot, { at: ISSUED - 600 });
  const proofs = leaves.map((leaf, index) => ({
    leaf,
    leafHash: hashes[index] as string,
    root,
    index,
    size: leaves.length,
    path: tree.proof(index).map(bytesToHex),
  }));

  // The COA names the raw-data leaf; the chain holds that record in place of the plain one.
  const rec = clone(w.coa) as CoaRecord;
  rec.evidence = [{ leaf: hashes[0] as string, kind: "raw-data", label: "HPLC-1, run1" }];
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.record(recordHash(rec), KIND.Coa, {
    batchRef: w.batchRef,
    fileHash: rec.file.sha256,
    at: ISSUED + 60,
  });

  const files = new Map<string, Uint8Array>();
  files.set("issuer.json", json(w.metadata));
  files.set(`coas/${rec.coaId}/bundle.json`, json(w.bundleFor(rec)));
  files.set(`coas/${rec.coaId}/${rec.file.name}`, w.file);
  files.set(`intakes/${w.intake.intakeId}/bundle.json`, json(w.bundleFor(w.intake)));
  for (const p of proofs) files.set(`evidence/${p.leafHash}.json`, json(p));
  files.set(
    `audit-log/1-${last.seq}.jsonl`,
    utf8Encode(log.map((e) => `${JSON.stringify(e)}\n`).join("")),
  );
  const seal = (fs: Map<string, Uint8Array>, issuerRef: unknown = issuer) => {
    const listed = [...fs.keys()]
      .filter((p) => p !== "manifest.json")
      .sort()
      .map((path) => ({ path, sha256: sha256Hex(fs.get(path) as Uint8Array) }));
    fs.set(
      "manifest.json",
      json({
        type: "audit-package",
        v: 1,
        createdAt: "2026-11-10T09:00:00Z",
        issuer: issuerRef,
        files: listed,
      }),
    );
    return fs;
  };
  return {
    w,
    rec,
    log,
    proofs,
    files: seal(files),
    seal,
    raw: hashes[0] as string,
    cp: hashes[1] as string,
  };
}
