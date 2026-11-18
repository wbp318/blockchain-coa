// Threats in spec 10.1 whose defences live in core (plan P10.1), the parts no other test reached.
// Each test names its threat; scripts/check-threats.ts checks every threat has one.
import { describe, expect, test } from "vitest";
import {
  type CoaRecord,
  generateNonce,
  KIND,
  recordHash,
  replayedChainAccess,
  replaySeals,
  sha256Hex,
  utf8Encode,
  type VerificationResult,
  verify,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { sealChain, sealsOf } from "./replay-world.ts";
import { ISSUED, S1, S2, World } from "./world.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const outcome = (r: VerificationResult, id: string) =>
  [...r.core, ...r.extended].find((c) => c.id === id)?.outcome;

describe("T1: a COA fabricated in the lab's name", () => {
  test("T19: a file another issuer recorded as its own is not found under the lab", async () => {
    const w = new World();
    // A forger registers an issuer of its own and records its fabricated file there.
    const forged = utf8Encode("%PDF-1.7\n% a COA in Example Lab's name, made elsewhere\n%%EOF\n");
    w.push(
      { name: "IssuerRegistered", admin: S2, metadataHash: "0".repeat(64), metadataURI: "" },
      ISSUED,
      2,
    );
    w.push({ name: "SignerSet", signer: S2, validFrom: ISSUED, validUntil: 0 }, ISSUED, 2);
    w.push(
      {
        name: "Recorded",
        recordHash: "f0".repeat(32),
        batchRef: "0".repeat(64),
        kind: KIND.Coa,
        purpose: 1,
        fileHash: sha256Hex(forged),
        supersedes: "0".repeat(64),
        signer: S2,
      },
      ISSUED + 30,
      2,
    );
    const r = await verify({ mode: "file", file: forged }, w.trust(), w.deps());
    expect(r.verdict).toBe("NOT_FOUND");
    // Under the forger's own issuer it is found: a record names its issuer, and only there.
    const there = await verify(
      { mode: "file", file: forged },
      w.trust({ issuer: { ...issuer, issuerId: 2 } }),
      w.deps(),
    );
    expect(there.recordHash).toBe("f0".repeat(32));
  });
});

describe("T2: a genuine COA edited", () => {
  test("a change to a number, an array, or an object of the record breaks it, not only to text", async () => {
    const w = new World();
    const edits: [string, (r: CoaRecord) => void][] = [
      ["the file's size", (r) => (r.file.size += 1)],
      ["the revision", (r) => (r.report.revision += 1)],
      ["a panel dropped", (r) => r.results.panels.pop()],
      ["a panel added", (r) => r.results.panels.push(clone(r.results.panels[0] as never))],
      ["a member added", (r) => ((r as unknown as Record<string, unknown>)["extra"] = { a: 1 })],
    ];
    for (const [what, edit] of edits) {
      const changed = clone(w.coa);
      edit(changed);
      expect(recordHash(changed), what).not.toBe(w.coaHash);
      // The bundle keeps the genuine hash: the record no longer matches it.
      const r = await verify(w.linkInput(w.bundle({ record: changed })), w.trust(), w.deps());
      expect(r.verdict, what).toBe("INVALID");
      // The shape check catches an unknown member first; the hash check catches the rest.
      expect(
        r.core.some((c) => c.outcome === "fail"),
        what,
      ).toBe(true);
    }
  });
});

describe("T15: business information from the chain", () => {
  test("two identical records hash apart, and a record guessed in every field but its nonce is not found", () => {
    const w = new World();
    const a = { ...clone(w.coa), nonce: generateNonce() };
    const b = { ...clone(w.coa), nonce: generateNonce() };
    expect(a.nonce).not.toBe(b.nonce);
    expect(recordHash(a)).not.toBe(recordHash(b));
    // Someone who knows every value on the COA but not its salt cannot find it on-chain.
    expect(recordHash(a)).not.toBe(w.coaHash);
    expect(recordHash(b)).not.toBe(w.coaHash);
  });
});

describe("T22: the lab's domain hijacked and pointed at another issuer", () => {
  test("a verifier that pins the lab's issuer keeps its verdict whatever the domain now serves", async () => {
    const w = new World();
    const deps = w.deps();
    const hijacked = clone(w.metadata) as unknown as { registries: { issuerId: number }[] };
    for (const r of hijacked.registries) r.issuerId = 99;
    deps.fetchDocument = async () => utf8Encode(JSON.stringify(hijacked));
    const r = await verify(w.linkInput(), w.trust(), deps);
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "issuer.binding")).not.toBe("pass");
    // A record the hijacker's issuer made is still another issuer's, and refused.
    const other = await verify(
      w.linkInput(),
      w.trust({ issuer: { ...issuer, issuerId: 99 } }),
      w.deps(),
    );
    expect(other.verdict).toBe("INVALID");
  });
});

describe("T23: a staged key compromise to make a result disappear", () => {
  test("T14: the voided COA stays in its batch's history, and its original entry is in the seal", async () => {
    const w = new World();
    // The lab invalidates its own key from before the COA, so the COA reads as void.
    w.push({ name: "SignerInvalidated", signer: S1, invalidFrom: ISSUED }, ISSUED + 3000);
    const logs = w.logs();
    const seals = sealsOf(logs, [2]);
    const chain = sealChain(seals.map((s) => s.sealHash));
    const replayed = await replaySeals(seals, {
      issuer,
      sealers: [{ chainId: 1, registry: `0x${"55".repeat(20)}`, issuerId: 9 }],
      sealChain: chain,
    });
    expect(replayed.ok).toBe(true);
    const deps = { ...w.deps(), chain: replayedChainAccess(replayed, issuer, chain) };
    // The COA itself now reads as void, not as a result.
    const coa = await verify(w.linkInput(), w.trust(), deps);
    expect(coa.verdict).not.toBe("VALID");
    // Not removed: the batch's history, as its intake shows it, still lists the COA, marked void
    // and dated from the invalidation, for a reader to ask why.
    const intake = await verify({ mode: "bundle", bundle: w.bundleFor(w.intake) }, w.trust(), deps);
    expect(intake.verdict).toBe("VALID");
    expect(intake.history?.find((h) => h.recordHash === w.coaHash)).toMatchObject({
      status: "void",
      voidFrom: ISSUED,
    });
    // Its original Recorded event, as the chain emitted it, is in a seal's leaf list.
    const sealed = seals.flatMap((s) => s.logs as { topics: string[] }[]);
    expect(sealed.some((l) => l.topics[2] === w.coaHash)).toBe(true);
  });
});
