// Replay (spec 8.5, "Replay: verifying without the records chain"; plan P9.7), written before the
// code. From an issuer's published seals and their leaf lists alone, each list checked against
// its seal's root and each seal against the seal chain, the issuer's state is rebuilt, and a COA
// verifies against it exactly as against the live records chain. A changed leaf list, a seal the
// seal chain does not hold, a missing or overlapping seal, a seal for another issuer, and a record
// made after the last seal are each caught. Nothing in it reads the records chain.
import { describe, expect, test } from "vitest";
import {
  type Log,
  type PublishedSeal,
  recordHash,
  replayedChainAccess,
  replaySeals,
  type SealDocument,
  verify,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { clone, SEALER, sealChain, sealedLab, sealsOf } from "./replay-world.ts";
import type { World } from "./world.ts";

async function replayed(
  w: World,
  seals: PublishedSeal[],
  chain = sealChain(seals.map((s) => s.sealHash)),
) {
  const r = await replaySeals(seals, { issuer, sealers: [SEALER], sealChain: chain });
  const deps = { ...w.deps(), chain: replayedChainAccess(r, issuer, chain) };
  return { r, deps, trust: w.trust({ sealers: [SEALER] }) };
}

describe("replaying an issuer from its seals", () => {
  test("honest seals rebuild the state: a COA verifies as it does against the live chain", async () => {
    const { w, logs, seals } = sealedLab();
    const { r, deps, trust } = await replayed(w, seals);
    expect(r.ok).toBe(true);
    expect(r.chainProblems).toEqual([]);
    expect(r.seals.map((s) => s.problems)).toEqual([[], [], []]);
    expect(r.seals.every((s) => s.sealedAt !== undefined)).toBe(true);
    expect(r.events).toBe(logs.length);
    expect(r.lastEventAt).toBe(Math.max(...logs.map((l) => l.blockTimestamp)));

    const live = await verify(
      { mode: "bundle", bundle: w.bundle(), file: w.file },
      w.trust(),
      w.deps(),
    );
    const fromSeals = await verify(
      { mode: "bundle", bundle: w.bundle(), file: w.file },
      trust,
      deps,
    );
    expect(live.verdict).toBe("VALID");
    expect(fromSeals.verdict).toBe("VALID");
    expect(fromSeals.status?.recordedAt).toBe(live.status?.recordedAt);
    expect(fromSeals.history?.map((h) => h.recordHash)).toEqual(
      live.history?.map((h) => h.recordHash),
    );
  });

  test("a changed leaf list fails its seal, and its logs are not replayed", async () => {
    const { w, seals } = sealedLab();
    const changed = clone(seals);
    const log = (changed[1] as PublishedSeal).logs as Log[];
    (log[0] as Log).data = `${(log[0] as Log).data}00`;
    const { r, deps, trust } = await replayed(w, changed, sealChain(seals.map((s) => s.sealHash)));
    expect(r.ok).toBe(false);
    expect(r.seals[1]?.problems).toContain("the leaf list: root does not match");
    // The COA's Recorded event was in that seal: the replay does not have it, so its bundle
    // names a record the rebuilt state does not hold.
    const v = await verify({ mode: "bundle", bundle: w.bundle() }, trust, deps);
    expect(v.verdict).toBe("INVALID");
    expect(v.core.find((c) => c.id === "chain.exists")?.outcome).toBe("fail");
  });

  test("a seal the seal chain does not hold, or holds under another sealer, is refused", async () => {
    const { w, seals } = sealedLab();
    const missing = await replayed(
      w,
      seals,
      sealChain([seals[0]?.sealHash as string, seals[2]?.sealHash as string]),
    );
    expect(missing.r.ok).toBe(false);
    expect(missing.r.seals[1]?.problems).toContain(
      "not recorded as a seal on the seal chain by an accepted sealer",
    );
    const elsewhere = await replayed(
      w,
      seals,
      sealChain(
        seals.map((s) => s.sealHash),
        { ...SEALER, issuerId: 10 },
      ),
    );
    expect(elsewhere.r.seals.every((s) => s.problems.length === 1)).toBe(true);
  });

  test("a missing seal leaves a gap, and overlapping seals conflict", async () => {
    const { w, seals } = sealedLab();
    const gap = [seals[0], seals[2]] as PublishedSeal[];
    const a = await replayed(w, gap, sealChain(gap.map((s) => s.sealHash)));
    expect(a.r.ok).toBe(false);
    expect(a.r.chainProblems.join("; ")).toMatch(/are not sealed/);

    const s1 = seals[1]?.seal as SealDocument;
    const overlap = clone(seals[1]) as PublishedSeal & { seal: SealDocument };
    overlap.seal = { ...s1, fromBlock: s1.fromBlock - 1 };
    overlap.sealHash = recordHash(overlap.seal);
    const withOverlap = [...seals, overlap];
    const b = await replayed(w, withOverlap, sealChain(withOverlap.map((s) => s.sealHash)));
    expect(b.r.ok).toBe(false);
  });

  test("the first seal must hold the issuer's registration", async () => {
    const { w, seals } = sealedLab();
    const late = seals.slice(1);
    const r = await replayed(w, late, sealChain(late.map((s) => s.sealHash)));
    expect(r.r.ok).toBe(false);
    expect(r.r.chainProblems.join("; ")).toMatch(/registration/);
  });

  test("a seal for another issuer, or not named by its hash, is refused", async () => {
    const { w, seals } = sealedLab();
    const other = clone(seals);
    (other[0] as PublishedSeal & { seal: SealDocument }).seal.issuer.issuerId += 1;
    const renamed = clone(seals);
    (renamed[2] as PublishedSeal).sealHash = "f".repeat(64);
    const r1 = await replayed(w, other, sealChain(seals.map((s) => s.sealHash)));
    expect(r1.r.seals[0]?.problems).toContain("the seal is for another issuer");
    const r2 = await replayed(w, renamed, sealChain(seals.map((s) => s.sealHash)));
    expect(r2.r.seals[2]?.problems).toContain("the document does not hash to its seal hash");
  });

  test("a record made after the last seal is not in the replay yet", async () => {
    const { w, logs, coaAt } = sealedLab();
    const early = sealsOf(logs.slice(0, coaAt), [2]);
    const { r, deps, trust } = await replayed(w, early);
    expect(r.ok).toBe(true);
    const v = await verify({ mode: "bundle", bundle: w.bundle() }, trust, deps);
    expect(v.verdict).toBe("INVALID");
    expect(v.core.find((c) => c.id === "chain.exists")?.outcome).toBe("fail");
  });

  test("the records chain is never read: any other registry on it is refused", async () => {
    const { w, seals } = sealedLab();
    const { deps } = await replayed(w, seals);
    await expect(deps.chain.snapshot(issuer.chainId, `0x${"22".repeat(20)}`)).rejects.toThrow(
      /records chain/,
    );
  });
});
