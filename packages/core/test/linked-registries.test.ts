// A lab that moved its records to another chain (spec 8.7): its records on the old registry keep
// verifying under the new one, and the new ones under the old, when each registry is listed in the
// lab's verified metadata and has recorded a registry link naming the other (6.5). Without both,
// another registry's records are not the lab's: a lab cannot claim another's records by listing
// its registry, nor push its records onto another by recording a link alone.
import { describe, expect, test } from "vitest";
import {
  type Address,
  type IssuerRef,
  type Log,
  recordHash,
  registryLinkHash,
  replayedRegistriesAccess,
  replaySeals,
  type TrustConfig,
  type VerificationResult,
  verify,
} from "../src/index.ts";
import { Moved, NEW, OLD, registryKey } from "./moved.ts";
import { SEALER, sealChain, sealsOf } from "./replay-world.ts";
import { ISSUED, S1 } from "./world.ts";

const outcome = (r: VerificationResult, id: string) =>
  [...r.core, ...r.extended].find((c) => c.id === id)?.outcome;

const trusting = (t: IssuerRef, over: Partial<TrustConfig> = {}): TrustConfig => ({
  issuer: { ...t },
  resolvedFromDomain: false,
  ...over,
});

test("a registry link is the hash of its document, and names its two registries in order", () => {
  expect(registryLinkHash(OLD, NEW)).toBe(
    recordHash({ type: "registry-link", v: 1, issuer: OLD, linked: NEW }),
  );
  expect(registryLinkHash(OLD, NEW)).not.toBe(registryLinkHash(NEW, OLD));
});

describe("a lab that moved its records to another chain", () => {
  test("a COA on the old registry verifies under the new one, read from where it is recorded", async () => {
    const m = new Moved();
    const r = await verify(m.link(m.w.coa, OLD), trusting(NEW), m.deps());
    expect(r.verdict).toBe("VALID");
    const issuerCheck = r.core.find((c) => c.id === "record.issuer");
    expect(issuerCheck?.outcome).toBe("pass");
    expect(issuerCheck?.values).toMatchObject({ record: OLD, trusted: NEW, linked: true });
    for (const id of [
      "chain.exists",
      "chain.status",
      "intake.exists",
      "batch.proof",
      "issuer.binding",
    ])
      expect(outcome(r, id), id).toBe("pass");
    // The batch's history spans both registries, in time order.
    expect(r.history?.map((h) => h.recordHash)).toEqual([m.w.intakeHash, m.w.coaHash, m.coaBHash]);
  });

  test("a COA on the new registry finds its intake on the old one", async () => {
    const m = new Moved();
    const r = await verify(m.link(m.coaB, NEW), trusting(NEW), m.deps());
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "intake.exists")).toBe("pass");
    expect(outcome(r, "intake.timing")).toBe("pass");
    expect(r.history?.map((h) => h.recordHash)).toEqual([m.w.intakeHash, m.w.coaHash, m.coaBHash]);
  });

  test("resolved from the lab's domain, the same", async () => {
    const m = new Moved();
    const r = await verify(
      m.link(m.w.coa, OLD),
      trusting(NEW, { resolvedFromDomain: true }),
      m.deps(),
    );
    expect(r.verdict).toBe("VALID");
    expect(outcome(r, "issuer.binding")).toBe("pass");
  });

  test("T1: without the old registry's link, its records are not the lab's", async () => {
    const m = new Moved({ linkOld: false });
    const r = await verify(m.link(m.w.coa, OLD), trusting(NEW), m.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.issuer")).toBe("fail");
    // Nor is an intake there found for a COA on the new registry.
    const b = await verify(m.link(m.coaB, NEW), trusting(NEW), m.deps());
    expect(b.verdict).toBe("VALID");
    expect(outcome(b, "intake.exists")).toBe("fail");
    expect(b.history?.map((h) => h.recordHash)).toEqual([m.coaBHash]);
  });

  test("T1: a registry the lab's metadata does not list is not the lab's, link or no link", async () => {
    const m = new Moved({ listOld: false });
    const r = await verify(m.link(m.w.coa, OLD), trusting(NEW), m.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.issuer")).toBe("fail");
  });

  test("a link recorded by a key invalidated before it is void, and links nothing", async () => {
    const m = new Moved();
    m.oldEvents.push({
      body: { name: "SignerInvalidated", signer: S1 as Address, invalidFrom: ISSUED + 500 },
      at: ISSUED + 800,
    });
    const r = await verify(m.link(m.w.coa, OLD), trusting(NEW), m.deps());
    expect(r.verdict).toBe("INVALID");
    expect(outcome(r, "record.issuer")).toBe("fail");
  });

  test("pinned to the old registry, a COA on the new one verifies once the old one carries the metadata", async () => {
    const m = new Moved();
    // The old registry still holds the metadata it was registered with, which lists only itself.
    expect((await verify(m.link(m.coaB, NEW), trusting(OLD), m.deps())).verdict).toBe("INVALID");
    m.oldEvents.push({
      body: {
        name: "IssuerMetadataUpdated",
        metadataHash: recordHash(m.metadata),
        metadataURI: "",
      },
      at: ISSUED + 900,
    });
    expect((await verify(m.link(m.coaB, NEW), trusting(OLD), m.deps())).verdict).toBe("VALID");
  });

  test("file only: every records registry of the trust configuration that is linked", async () => {
    const m = new Moved();
    const trust = trusting(NEW, { recordsRegistries: [NEW, OLD] });
    expect((await verify({ mode: "file", file: m.w.file }, trust, m.deps())).verdict).toBe("VALID");
    const unlinked = new Moved({ linkOld: false });
    expect((await verify({ mode: "file", file: m.w.file }, trust, unlinked.deps())).verdict).toBe(
      "NOT_FOUND",
    );
  });
});

test("replayed registry by registry, each from its own seals, the records chains never read (8.5)", async () => {
  const m = new Moved();
  const logs = m.logs();
  const oldSeals = sealsOf(logs[registryKey(OLD)] as Log[], [2], OLD);
  const newSeals = sealsOf(logs[registryKey(NEW)] as Log[], [2], NEW);
  const chain = sealChain([...oldSeals, ...newSeals].map((s) => s.sealHash));
  const parts = [];
  for (const [seals, sealed] of [
    [oldSeals, OLD],
    [newSeals, NEW],
  ] as const) {
    const r = await replaySeals(seals, { issuer: sealed, sealers: [SEALER], sealChain: chain });
    expect(r.ok).toBe(true);
    parts.push({ replayed: r, issuer: sealed });
  }
  const deps = { ...m.deps(), chain: replayedRegistriesAccess(parts, chain) };
  expect((await verify(m.link(m.w.coa, OLD), trusting(NEW), deps)).verdict).toBe("VALID");
  expect((await verify(m.link(m.coaB, NEW), trusting(NEW), deps)).verdict).toBe("VALID");
});
