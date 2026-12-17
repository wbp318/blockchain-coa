// Checking one bale (spec 6.4): a bale proof file against the certificate that lists it, and the
// bale's own file against what its leaf commits to. The world is core's test world: a certificate,
// a chain that replays its logs, and an evidence root recorded before the certificate.
import { bytesToHash, hashToBytes, KIND, MerkleTree, recordHash, sha256Hex } from "@vcoa/core";
import { describe, expect, test } from "vitest";
import { evidenceLeaf, issuer } from "../../../packages/core/test/fixtures.ts";
import { BASE_URL, ISSUED, REGISTRY_KEY, World } from "../../../packages/core/test/world.ts";
import {
  baleVerdict,
  type Env,
  fetchBaleProof,
  type Progress,
  readBaleProof,
  verifyBale,
  verifyLink,
} from "../src/verify.ts";

const enc = new TextEncoder();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const BALES = 5;
const baleFile = (i: number) => enc.encode(JSON.stringify({ tag: `BALE-${i}`, weight: 480 + i }));

/** A certificate that lists five bales, the root recorded before it, and an environment for it. */
function world(opts: { supersededBy?: boolean } = {}) {
  const w = new World();
  const leaves = Array.from({ length: BALES }, (_, i) => ({
    ...evidenceLeaf(),
    nonce: `${i}`.padStart(32, "0"),
    kind: "other",
    labSampleIds: [`BALE-${i}`],
    manifest: [
      { path: `bales/BALE-${i}.json`, size: baleFile(i).length, sha256: sha256Hex(baleFile(i)) },
    ],
  }));
  const hashes = leaves.map((l) => recordHash(l));
  const tree = new MerkleTree(hashes.map((h) => hashToBytes(h)));
  const root = bytesToHash(tree.root);
  w.record(root, KIND.EvidenceRoot, { at: ISSUED });
  const rec = clone(w.coa);
  rec.evidence = hashes.map((leaf, i) => ({ leaf, kind: "other" as const, label: `BALE-${i}` }));
  w.events.splice(
    w.events.findIndex((e) => e.body.name === "Recorded" && e.body.kind === KIND.Coa),
    1,
  );
  w.record(recordHash(rec), KIND.Coa, {
    batchRef: w.batchRef,
    fileHash: rec.file.sha256,
    at: ISSUED + 60,
  });
  if (opts.supersededBy) {
    const next = clone(rec);
    next.report.revision = rec.report.revision + 1;
    next.report.supersedes = {
      recordHash: recordHash(rec),
      coaId: rec.coaId,
      reasonCode: "result-correction",
      reason: "Re-class.",
    };
    next.file = { ...rec.file, sha256: "ab".repeat(32) };
    w.record(recordHash(next), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: next.file.sha256,
      supersedes: recordHash(rec),
      at: ISSUED + 120,
    });
  }
  const bundle = w.bundleFor(rec);
  const doc = JSON.stringify(w.metadata);
  const chain = w.deps().chain;
  const env: Env = {
    config: {
      rpc: { [String(issuer.chainId)]: ["https://rpc.invalid"] },
      allowSingleRpc: true,
      pin: issuer,
    },
    base: BASE_URL,
    fetchBytes: async (url) => {
      if (url === `${BASE_URL}/.well-known/coa-issuer.json`)
        return { status: 200, bytes: enc.encode(doc) };
      if (url === `${BASE_URL}/public/v1/coas/${rec.coaId}`)
        return { status: 200, bytes: enc.encode(JSON.stringify(bundle)) };
      return { status: 404, bytes: new Uint8Array() };
    },
    chain: () => chain,
    now: () => w.now,
  };
  const proofFile = (i: number, over: Record<string, unknown> = {}) => ({
    type: "bale-proof",
    v: 1,
    coaId: rec.coaId,
    proof: {
      leaf: leaves[i],
      leafHash: hashes[i],
      root,
      index: i,
      size: BALES,
      path: tree.proof(i).map(bytesToHash),
      ...over,
    },
  });
  return { w, env, rec, proofFile, leaves, hashes, REGISTRY_KEY };
}

async function run(proof: unknown, file: Uint8Array | undefined, env: Env) {
  const parsed = readBaleProof(enc.encode(JSON.stringify(proof)));
  if (typeof parsed === "string") return { parsed };
  const steps: Progress[] = [];
  await verifyBale(parsed, file, env, (p) => steps.push(p));
  const last = steps.at(-1) as Progress;
  return { parsed, steps, last, verdict: baleVerdict(last) };
}

describe("a bale proof file", () => {
  test("is read: its certificate id, and the bale's tag and fingerprint", () => {
    const { proofFile, hashes } = world();
    const parsed = readBaleProof(enc.encode(JSON.stringify(proofFile(2))));
    expect(typeof parsed).toBe("object");
    if (typeof parsed === "string") return;
    expect(parsed.proof.leafHash).toBe(hashes[2]);
  });

  test.each([
    ["not JSON", "this is not json"],
    ["the wrong type", JSON.stringify({ type: "coa-bundle", v: 1 })],
    ["no proof", JSON.stringify({ type: "bale-proof", v: 1, coaId: "0".repeat(26) })],
  ])("is refused when it is %s", (_n, text) => {
    expect(readBaleProof(enc.encode(text))).toBe("unreadable");
  });
});

describe("checking one bale", () => {
  test("a genuine bale, with its own file, is covered by the certificate", async () => {
    const { env, proofFile } = world();
    const r = await run(proofFile(3), baleFile(3), env);
    expect(r.verdict).toBe("OK");
    expect(r.last?.bale?.tag).toBe("BALE-3");
    expect(r.last?.bale?.fileMatches).toBe(true);
    expect(r.last?.full?.extended.find((c) => c.id === "evidence.inclusion")?.outcome).toBe("pass");
  });

  test("a bale without its own file is covered too, and no file is claimed to match", async () => {
    const { env, proofFile } = world();
    const r = await run(proofFile(0), undefined, env);
    expect(r.verdict).toBe("OK");
    expect(r.last?.bale?.fileMatches).toBeUndefined();
  });

  test("the last bale, in a tree whose size is not a power of two, verifies", async () => {
    const { env, proofFile } = world();
    expect((await run(proofFile(BALES - 1), baleFile(BALES - 1), env)).verdict).toBe("OK");
  });

  test("a bale file with one byte changed is not the one recorded", async () => {
    const { env, proofFile } = world();
    const changed = baleFile(1).slice();
    changed[changed.length - 3] = (changed[changed.length - 3] as number) ^ 1;
    const r = await run(proofFile(1), changed, env);
    expect(r.verdict).toBe("FILE_MISMATCH");
    expect(r.last?.bale?.fileMatches).toBe(false);
  });

  test("another bale's file is not this bale's", async () => {
    const { env, proofFile } = world();
    expect((await run(proofFile(1), baleFile(2), env)).verdict).toBe("FILE_MISMATCH");
  });

  test("a forged leaf, with a path to the real root, is not covered", async () => {
    const { env, proofFile, leaves } = world();
    const forged = {
      ...clone(leaves[1]),
      manifest: [{ ...leaves[1]?.manifest[0], sha256: "cd".repeat(32) }],
    };
    const r = await run(
      proofFile(1, { leaf: forged, leafHash: recordHash(forged) }),
      undefined,
      env,
    );
    expect(r.verdict).toBe("NOT_LISTED");
  });

  test("a path that does not lead to the root is not covered", async () => {
    const { env, proofFile } = world();
    expect((await run(proofFile(1, { index: 2 }), undefined, env)).verdict).toBe("NOT_LISTED");
  });

  test("a root that is not on the chain is not covered", async () => {
    const { env, proofFile } = world();
    expect((await run(proofFile(1, { root: "ee".repeat(32) }), undefined, env)).verdict).toBe(
      "NOT_LISTED",
    );
  });

  test("a certificate the lab has not recorded cannot cover a bale", async () => {
    const { env, proofFile } = world();
    const noCert: Env = {
      ...env,
      fetchBytes: async () => ({ status: 404, bytes: new Uint8Array() }),
    };
    const r = await run(proofFile(1), undefined, noCert);
    expect(r.last?.failure).toBe("notFound");
    expect(r.verdict).toBeUndefined();
  });

  test("the bale file never leaves the device: only the lab's own URLs are fetched", async () => {
    const { env, proofFile } = world();
    const urls: string[] = [];
    const watched: Env = {
      ...env,
      fetchBytes: async (u) => {
        urls.push(u);
        return env.fetchBytes(u);
      },
    };
    await run(proofFile(2), baleFile(2), watched);
    expect(urls.every((u) => u.startsWith(BASE_URL))).toBe(true);
    expect(urls.some((u) => u.includes(sha256Hex(baleFile(2))))).toBe(false);
  });
});

describe("a replaced certificate", () => {
  test("still covers the bale, and says the certificate was replaced", async () => {
    const { env, proofFile } = world({ supersededBy: true });
    const r = await run(proofFile(2), baleFile(2), env);
    expect(r.last?.full?.verdict).toBe("VALID_SUPERSEDED");
    expect(r.verdict).toBe("OK_SUPERSEDED");
  });
});

describe("a bale proof from the lab's host (a bale tag's QR)", () => {
  type Answer = { status: number; body?: unknown } | "throws";

  /** One world, with the lab's host answering for bale `i`'s proof URL as `answer` says. */
  function lab(answer: (proof: unknown) => Answer, i = 2) {
    const w = world();
    const leaf = w.hashes[i] as string;
    const url = `${BASE_URL}/public/v1/coas/${w.rec.coaId}/evidence/${leaf}`;
    const asked: string[] = [];
    const env: Env = {
      ...w.env,
      fetchBytes: async (u) => {
        if (u !== url) return w.env.fetchBytes(u);
        asked.push(u);
        const a = answer(w.proofFile(i));
        if (a === "throws") throw new Error("offline");
        return { status: a.status, bytes: enc.encode(JSON.stringify(a.body ?? {})) };
      },
    };
    return { env, coaId: w.rec.coaId, leaf, asked, w };
  }

  test("is fetched from this host, then checked like a dropped file: the bale is covered", async () => {
    const { env, coaId, leaf, asked } = lab((p) => ({ status: 200, body: p }));
    const got = await fetchBaleProof(env, coaId, leaf);
    expect(asked).toHaveLength(1);
    expect(typeof got).toBe("object");
    if (typeof got === "string") return;
    const steps: Progress[] = [];
    await verifyBale(got, undefined, env, (p) => steps.push(p));
    expect(baleVerdict(steps.at(-1) as Progress)).toBe("OK");
  });

  test("the bale's own file can be added afterwards, and is compared", async () => {
    const { env, coaId, leaf } = lab((p) => ({ status: 200, body: p }));
    const got = await fetchBaleProof(env, coaId, leaf);
    if (typeof got === "string") throw new Error("not fetched");
    for (const [file, verdict] of [
      [baleFile(2), "OK"],
      [enc.encode("another bale"), "FILE_MISMATCH"],
    ] as const) {
      const steps: Progress[] = [];
      await verifyBale(got, file, env, (p) => steps.push(p));
      expect(baleVerdict(steps.at(-1) as Progress)).toBe(verdict);
    }
  });

  test("404, 409, and a server that does not answer each have their own reason", async () => {
    for (const [answer, reason] of [
      [{ status: 404 }, "missing"],
      [{ status: 409 }, "waiting"],
      [{ status: 503 }, "unreachable"],
      ["throws", "unreachable"],
      [{ status: 200, body: { not: "a proof" } }, "unreadable"],
    ] as const) {
      const { env, coaId, leaf } = lab(() => answer);
      expect(await fetchBaleProof(env, coaId, leaf), JSON.stringify(answer)).toBe(reason);
    }
  });

  test("a host that answers with another bale's proof, or another certificate's, is not believed", async () => {
    const other = world().proofFile(3);
    const a = lab(() => ({ status: 200, body: other }));
    expect(await fetchBaleProof(a.env, a.coaId, a.leaf)).toBe("unreadable");
    const b = lab((p) => ({
      status: 200,
      body: { ...(p as object), coaId: "0123456789ABCDEFGHJKMNPQRS" },
    }));
    expect(await fetchBaleProof(b.env, b.coaId, b.leaf)).toBe("unreadable");
  });
});

describe("a lot's parties, fetched by the page (state mode, 14.1)", () => {
  /** Two labs and a state under one lot; the state vouches for a list, and this host serves it. */
  async function lotPage(vouched: number[], serve: "list" | "none" | "forged") {
    const { twoLabs, vouch, STATE, LAB_B } = await import(
      "../../../packages/core/test/state-world.ts"
    );
    const s = twoLabs();
    const { doc } = vouch(
      s.w,
      s.batchRef,
      vouched.map((issuerId) => ({ ...issuer, issuerId })),
    );
    const chain = s.w.deps().chain;
    const coaId = s.w.coa.coaId;
    const listUrl = `${BASE_URL}/public/v1/lots/${s.batchRef}/parties`;
    const env: Env = {
      config: {
        rpc: { [String(issuer.chainId)]: ["https://rpc.invalid"] },
        allowSingleRpc: true,
        pin: issuer,
        state: {
          authority: STATE,
          name: "the Demo State",
          metadataUrl: "https://state.example/md.json",
        },
      },
      base: BASE_URL,
      fetchBytes: async (url) => {
        const send = (v: unknown) => ({ status: 200, bytes: enc.encode(JSON.stringify(v)) });
        if (url === `${BASE_URL}/.well-known/coa-issuer.json`) return send(s.w.metadata);
        if (url === `${BASE_URL}/public/v1/coas/${coaId}`) return send(s.bundle);
        if (url === "https://state.example/md.json") return send(s.stateMd);
        if (url === listUrl && serve === "list") return send(doc);
        if (url === listUrl && serve === "forged")
          return send({ ...doc, parties: [...doc.parties, { ...doc.parties[0], issuerId: 99 }] });
        return { status: 404, bytes: new Uint8Array() };
      },
      chain: () => chain,
      now: () => s.w.now,
    };
    const steps: Progress[] = [];
    await verifyLink(coaId, env, (p) => steps.push(p));
    const full = steps.at(-1)?.full;
    return { full, outsiders: LAB_B };
  }
  const outcome = (full: Progress["full"], id: string) =>
    full?.extended.find((c) => c.id === id)?.outcome;

  test("a list naming every lab: pass; one that leaves a lab off: a warning naming it, marked in the history", async () => {
    const all = await lotPage([1, 2], "list");
    expect(all.full?.verdict).toBe("VALID");
    expect(outcome(all.full, "batch.parties")).toBe("pass");
    const some = await lotPage([1], "list");
    expect(outcome(some.full, "batch.parties")).toBe("warn");
    expect(some.full?.history?.filter((h) => h.party === false).map((h) => h.issuerId)).toEqual([
      some.outsiders,
      some.outsiders,
    ]);
  });

  test("no list on the host: no verdict change, and the check is skipped; a forged list fails", async () => {
    const none = await lotPage([1, 2], "none");
    expect(none.full?.verdict).toBe("VALID");
    expect(outcome(none.full, "batch.parties")).toBe("skip");
    const forged = await lotPage([1, 2], "forged");
    expect(forged.full?.verdict).toBe("VALID");
    expect(outcome(forged.full, "batch.parties")).toBe("fail");
  });
});
