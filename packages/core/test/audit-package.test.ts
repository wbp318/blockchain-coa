// The audit package (spec 9.5, S7; plan P9.5), written before the code: a package of bundles, the
// PDF, evidence proofs, and a run of the audit log verifies as a whole, and each way of changing
// it is caught where it was made: a file the manifest does not list or no longer matches, an
// edited log entry, a log rewritten after its checkpoint, a tampered evidence manifest, a root
// never recorded, and an issuer document the chain does not name.
import { describe, expect, test } from "vitest";
import {
  AUDIT_GENESIS,
  type AuditLogEntry,
  auditEntryHash,
  recordHash,
  utf8Encode,
  verifyAuditPackage,
} from "../src/index.ts";
import { auditLog, clone, json, auditPackage as lab, text } from "./audit-world.ts";
import { issuer } from "./fixtures.ts";
import { World } from "./world.ts";

describe("the audit-log entry hash (spec 9.7)", () => {
  test("SHA-256 of the canonical form of every member but the hash, chained from 64 zeros", () => {
    const [first, second] = auditLog(2) as [AuditLogEntry, AuditLogEntry];
    const { hash, ...rest } = first;
    expect(hash).toBe(recordHash(rest));
    expect(first.prevHash).toBe("0".repeat(64));
    expect(second.prevHash).toBe(first.hash);
  });
});

describe("verifying an audit package", () => {
  test("a whole package: every bundle, proof, and log entry checks, tied to the chain's times", async () => {
    const { w, rec, files, raw, cp } = lab();
    const r = await verifyAuditPackage(files, w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.manifest.outcome).toBe("pass");
    expect(r.issuerDocument.outcome).toBe("pass");
    expect(r.coas).toMatchObject([{ coaId: rec.coaId, outcome: "pass" }]);
    expect(r.coas[0]?.result.verdict).toBe("VALID");
    const inclusion = r.coas[0]?.result.extended.find((c) => c.id === "evidence.inclusion");
    expect(inclusion?.outcome).toBe("pass");
    expect(r.intakes).toMatchObject([{ intakeId: w.intake.intakeId, outcome: "pass" }]);
    expect(r.evidence.map((e) => [e.leafHash, e.outcome])).toEqual(
      [
        [raw, "pass"],
        [cp, "pass"],
      ].sort(),
    );
    expect(r.evidence[0]?.recordedAt).toBe("2026-11-09T14:50:00Z");
    expect(r.auditLog).toMatchObject([
      { path: "audit-log/1-6.jsonl", first: 1, last: 6, outcome: "pass", checkpoint: cp },
    ]);
  });

  test("the manifest: a changed file, a file it does not list, and one it lists that is missing", async () => {
    const { w, rec, files, seal } = lab();
    const changed = new Map(files);
    changed.set(`coas/${rec.coaId}/${rec.file.name}`, utf8Encode("%PDF-1.7 a different file"));
    const r1 = await verifyAuditPackage(changed, w.trust(), w.deps());
    expect(r1.verdict).toBe("INVALID");
    expect(r1.manifest).toMatchObject({ outcome: "fail" });
    expect(r1.manifest.detail).toContain(
      `coas/${rec.coaId}/${rec.file.name}: its SHA-256 does not match`,
    );

    const extra = new Map(files);
    extra.set("notes.txt", utf8Encode("added later"));
    expect((await verifyAuditPackage(extra, w.trust(), w.deps())).manifest.detail).toContain(
      "notes.txt: not listed in the manifest",
    );

    const missing = new Map(files);
    missing.delete(`intakes/${w.intake.intakeId}/bundle.json`);
    expect((await verifyAuditPackage(missing, w.trust(), w.deps())).manifest.detail).toContain(
      "is listed but missing",
    );

    // A package that says it is another issuer's.
    const other = seal(new Map(files), { ...issuer, issuerId: issuer.issuerId + 1 });
    const r4 = await verifyAuditPackage(other, w.trust(), w.deps());
    expect(r4.verdict).toBe("INVALID");
    expect(r4.manifest.detail).toContain("names another issuer");
  });

  test("an edited log entry fails at that entry", async () => {
    const { w, files, log, seal } = lab();
    const edited = clone(log);
    (edited[2] as AuditLogEntry).actor = "user:someone-else";
    const fs = new Map(files);
    fs.set("audit-log/1-6.jsonl", utf8Encode(edited.map((e) => `${JSON.stringify(e)}\n`).join("")));
    const r = await verifyAuditPackage(seal(fs), w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(r.auditLog[0]).toMatchObject({ outcome: "fail" });
    expect(r.auditLog[0]?.detail).toContain("entry 3: its hash does not match");
  });

  test("a log rewritten after its checkpoint, every hash recomputed, no longer ends at the checkpoint", async () => {
    const { w, files, log, seal } = lab();
    const forged = clone(log);
    (forged[2] as AuditLogEntry).data = { n: 99 };
    let prev = AUDIT_GENESIS;
    for (const e of forged) {
      e.prevHash = prev;
      const { hash: _, ...rest } = e;
      e.hash = auditEntryHash(rest);
      prev = e.hash;
    }
    const fs = new Map(files);
    fs.set("audit-log/1-6.jsonl", utf8Encode(forged.map((e) => `${JSON.stringify(e)}\n`).join("")));
    const r = await verifyAuditPackage(seal(fs), w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(r.auditLog[0]?.detail).toContain("entry 6 is not the one its checkpoint committed");
  });

  test("entries no checkpoint in the package covers are a warning, not a failure", async () => {
    const { w, files, log, seal, cp } = lab();
    const fs = new Map(files);
    fs.delete(`evidence/${cp}.json`);
    fs.delete("audit-log/1-6.jsonl");
    fs.set(
      "audit-log/1-5.jsonl",
      utf8Encode(
        log
          .slice(0, 5)
          .map((e) => `${JSON.stringify(e)}\n`)
          .join(""),
      ),
    );
    const r = await verifyAuditPackage(seal(fs), w.trust(), w.deps());
    expect(r.verdict).toBe("VALID");
    expect(r.auditLog[0]).toMatchObject({ outcome: "warn", first: 1, last: 5 });
    expect(r.auditLog[0]?.detail).toContain("no checkpoint in the package covers entry 5");
  });

  test("an evidence proof with a changed manifest, or a root the chain never recorded, fails", async () => {
    const { w, files, proofs, seal, raw } = lab();
    const tampered = clone(proofs[0]) as { leaf: { manifest: { size: number }[] } };
    (tampered.leaf.manifest[0] as { size: number }).size += 1;
    const fs = new Map(files);
    fs.set(`evidence/${raw}.json`, json(tampered));
    const r = await verifyAuditPackage(seal(fs), w.trust(), w.deps());
    expect(r.verdict).toBe("INVALID");
    expect(r.evidence.find((e) => e.path === `evidence/${raw}.json`)?.outcome).toBe("fail");

    const lone = new World();
    const r2 = await verifyAuditPackage(files, lone.trust(), lone.deps());
    expect(r2.evidence.every((e) => e.outcome === "fail")).toBe(true);
    expect(r2.evidence[0]?.detail).toContain("root is not recorded as an evidence root");
  });

  test("an issuer document the chain does not name fails", async () => {
    const { w, files, seal } = lab();
    const fs = new Map(files);
    fs.set("issuer.json", json({ ...w.metadata, name: "Somebody Else's Lab" }));
    const r = await verifyAuditPackage(seal(fs), w.trust(), w.deps());
    expect(r.issuerDocument).toMatchObject({ outcome: "fail" });
    expect(r.verdict).toBe("INVALID");
  });

  test("a package that is not one, and a chain that cannot be read", async () => {
    const { w, files } = lab();
    const none = await verifyAuditPackage(new Map(), w.trust(), w.deps());
    expect(none.verdict).toBe("INVALID");
    expect(none.manifest.detail).toContain("no manifest.json");
    const deps = {
      ...w.deps(),
      chain: { snapshot: async () => Promise.reject(new Error("down")) },
    };
    const r = await verifyAuditPackage(files, w.trust(), deps);
    expect(r.verdict).toBe("ERROR");
    expect(text(json(r.error))).toContain("down");
  });
});
