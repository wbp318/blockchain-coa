// `coa-agent notarize` against the real API (spec 9.6, 6.4; plan P9.3): runs once still, manifests
// with paths from the data folder, each run sent once, a changed run sent again, the spool through
// an outage and a lost answer, and a refusal set aside with its reason.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evidenceLeaves } from "@vcoa/db";
import { describe, expect, test } from "vitest";
import { MAX_SAMPLE_IDS, type NotarizeOptions, Notarizer, sampleIdsIn } from "../src/notarize.ts";
import { age, type Lab, lab, tempDir } from "./helpers.ts";

const MIN = 60_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function setup(scopes = ["evidence:write", "read"]) {
  const l = await lab();
  const key = await l.key(scopes);
  const data = tempDir("data");
  const stateDir = tempDir("state");
  const make = (over: Partial<NotarizeOptions> = {}) =>
    new Notarizer({
      dir: data,
      stateDir,
      api: l.api(key),
      kind: "raw-data",
      instrument: "LC-7",
      host: "bench-pc",
      software: "coa-agent/test",
      settleSeconds: 600,
      now: l.now,
      log: l.log,
      ...over,
    });
  const reader = scopes.includes("read") ? key : await l.key(["read"]);
  const leaf = async (hash: string) => {
    const r = await l.env.app.request(`/api/v1/evidence/${hash}`, {
      headers: { authorization: `Bearer ${reader}` },
    });
    return (await r.json()) as { leaf: Record<string, unknown> };
  };
  return { l, data, stateDir, make, leaf };
}

async function write(path: string, text: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

async function leafCount(l: Lab) {
  return (await l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(evidenceLeaves))).length;
}

describe("notarize", () => {
  test("a run still for the settle time becomes an evidence leaf; a run still changing waits", async () => {
    const { l, data, make, leaf } = await setup();
    await write(join(data, "run-1", "data.raw"), "abc");
    await write(join(data, "run-1", "sub", "seq.csv"), "x,y\n");
    await write(join(data, "run-1", "Thumbs.db"), "windows wrote this");
    await write(join(data, "loose.txt"), "one file is a run too");
    await write(join(data, "run-2", "data.raw"), "still being written");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    await age(join(data, "loose.txt"), l.now() - 20 * MIN);
    await age(join(data, "run-2"), l.now() - 1 * MIN);

    const n = make();
    const first = await n.pass();
    expect(first.notarized.map((x) => x.run).sort()).toEqual(["loose.txt", "run-1"]);
    expect(first.settling).toEqual(["run-2"]);
    expect(first.spooled).toBe(0);

    const run1 = first.notarized.find((x) => x.run === "run-1")?.leafHash as string;
    const got = (await leaf(run1)).leaf;
    expect(got).toMatchObject({
      type: "evidence",
      kind: "raw-data",
      source: { instrument: "LC-7", host: "bench-pc", software: "coa-agent/test" },
      createdAt: new Date(l.now()).toISOString().replace(/\.\d{3}Z$/, "Z"),
      manifest: [
        { path: "run-1/data.raw", size: 3, sha256: sha("abc") },
        { path: "run-1/sub/seq.csv", size: 4, sha256: sha("x,y\n") },
      ],
    });

    // Nothing is sent twice.
    expect((await n.pass()).notarized).toEqual([]);
    // Ten minutes later the second run has been still long enough.
    l.env.clock.advance(10 * 60);
    expect((await n.pass()).notarized.map((x) => x.run)).toEqual(["run-2"]);
    expect(await leafCount(l)).toBe(3);
  });

  test("hashes are kept by size and time; touched is not changed, changed is notarized again", async () => {
    const { l, data, stateDir, make, leaf } = await setup();
    const file = join(data, "run-1", "data.raw");
    await write(file, "abc");
    await write(join(data, "run-1", "method.m"), "method");
    const old = l.now() - 20 * MIN;
    await age(join(data, "run-1"), old);
    const n = make();
    const [first] = (await n.pass()).notarized;
    const state = JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"));
    expect(state.hashes["run-1/data.raw"]).toMatchObject({ size: 3, sha256: sha("abc") });

    // Touched: a new modification time, the same contents. No new leaf.
    await age(join(data, "run-1"), old + MIN);
    expect((await n.pass()).notarized).toEqual([]);

    // The cache trusts size and time: contents swapped behind its back, at the same size and
    // time, keep the hash it had. (An auditor re-hashing the files would see it: spec T8.)
    await writeFile(file, "xyz");
    await age(file, old + MIN);
    // A new file changes the run: notarized again, the untouched file from the cache.
    await write(join(data, "run-1", "extra.txt"), "late result");
    await age(join(data, "run-1", "extra.txt"), old + 2 * MIN);
    await utimes(join(data, "run-1"), (old + 2 * MIN) / 1000, (old + 2 * MIN) / 1000);
    const [again] = (await n.pass()).notarized;
    expect(again?.leafHash).not.toBe(first?.leafHash);
    const manifest = (await leaf(again?.leafHash as string)).leaf["manifest"];
    expect(manifest).toEqual([
      { path: "run-1/data.raw", size: 3, sha256: sha("abc") },
      { path: "run-1/extra.txt", size: 11, sha256: sha("late result") },
      { path: "run-1/method.m", size: 6, sha256: sha("method") },
    ]);
    expect(l.logs.some((x) => x.includes("run changed since it was notarized"))).toBe(true);
    // The first leaf still proves what the run held then.
    expect((await leaf(first?.leafHash as string)).leaf["manifest"]).toHaveLength(2);
  });

  test("links are not followed, so nothing outside the folder gets in", async () => {
    const { l, data, make, leaf } = await setup();
    const outside = tempDir("outside");
    await write(join(outside, "secret.txt"), "not part of the run");
    await write(join(data, "run-1", "data.raw"), "abc");
    // A junction on Windows needs no special rights; elsewhere it is a symbolic link.
    await symlink(outside, join(data, "run-1", "linked"), "junction");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    const [done] = (await make().pass()).notarized;
    expect((await leaf(done?.leafHash as string)).leaf["manifest"]).toEqual([
      { path: "run-1/data.raw", size: 3, sha256: sha("abc") },
    ]);
  });

  test("the API out of reach: the manifest waits in the spool, then goes as it was built", async () => {
    const { l, data, stateDir, make, leaf } = await setup();
    await write(join(data, "run-1", "data.raw"), "abc");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    const builtAt = new Date(l.now()).toISOString().replace(/\.\d{3}Z$/, "Z");
    const n = make();

    l.network = "down";
    const down = await n.pass();
    expect(down).toMatchObject({ notarized: [], spooled: 1, unavailable: true });
    expect(readdirSync(join(stateDir, "spool")).filter((f) => f.endsWith(".json"))).toHaveLength(1);
    // Another pass while down spools nothing more.
    l.env.clock.advance(3600);
    expect(await n.pass()).toMatchObject({ spooled: 1, unavailable: true });

    l.network = "up";
    const up = await n.pass();
    expect(up).toMatchObject({ spooled: 0, unavailable: false });
    expect(up.notarized).toHaveLength(1);
    // Sent an hour late, it says when it was built.
    expect((await leaf(up.notarized[0]?.leafHash as string)).leaf["createdAt"]).toBe(builtAt);
  });

  test("an answer lost on the way back: sent again under the same key, the API acts once", async () => {
    const { l, data, make } = await setup();
    await write(join(data, "run-1", "data.raw"), "abc");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    const n = make();
    l.network = "lose";
    expect(await n.pass()).toMatchObject({ spooled: 1, unavailable: true });
    expect(await leafCount(l)).toBe(1);
    l.network = "up";
    expect((await n.pass()).notarized).toHaveLength(1);
    expect(await leafCount(l)).toBe(1);
  });

  test("a refusal is set aside with its reason, and not sent again until the run changes", async () => {
    // A key without evidence:write: the API refuses every leaf.
    const { l, data, stateDir, make } = await setup(["read"]);
    await write(join(data, "run-1", "data.raw"), "abc");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    const n = make();
    const r = await n.pass();
    expect(r.refused).toHaveLength(1);
    expect(r.refused[0]?.run).toBe("run-1");
    const failed = readdirSync(join(stateDir, "spool", "failed"));
    const error = failed.find((f) => f.endsWith(".error.json")) as string;
    expect(
      JSON.parse(readFileSync(join(stateDir, "spool", "failed", error), "utf8")),
    ).toMatchObject({
      status: 403,
    });
    expect((await n.pass()).refused).toEqual([]);
    expect(existsSync(join(stateDir, "spool")) && readdirSync(join(stateDir, "spool"))).toEqual([
      "failed",
    ]);
  });

  test("lab sample IDs in a run's file paths go in its leaf, and the console finds it by sample", async () => {
    const { l, data, make, leaf } = await setup();
    // Instruments name files and folders after samples in their own ways; the lab gives the
    // pattern. Its first group is the ID.
    await write(join(data, "seq-0412", "L000123_inj1.raw"), "a");
    await write(join(data, "seq-0412", "L000123_inj2.raw"), "b");
    await write(join(data, "seq-0412", "L000124_inj1.raw"), "c");
    await write(join(data, "seq-0412", "blank.raw"), "d");
    await write(join(data, "seq-0413", "blank.raw"), "e");
    await age(join(data, "seq-0412"), l.now() - 20 * MIN);
    await age(join(data, "seq-0413"), l.now() - 20 * MIN);
    const r = await make({ sampleIds: /(L\d{6})_inj/ }).pass();
    const hash = (run: string) => r.notarized.find((x) => x.run === run)?.leafHash as string;
    expect((await leaf(hash("seq-0412"))).leaf["labSampleIds"]).toEqual(["L000123", "L000124"]);
    // A run with none says so, and its leaf names no sample.
    expect((await leaf(hash("seq-0413"))).leaf["labSampleIds"]).toBeUndefined();
    expect(l.logs.some((m) => m.includes("no lab sample ID in the run's file paths"))).toBe(true);

    const reader = await l.key(["read"]);
    const found = await l.env.app.request("/api/v1/evidence?labSampleId=L000124", {
      headers: { authorization: `Bearer ${reader}` },
    });
    const body = (await found.json()) as { items: { leafHash: string }[] };
    expect(body.items.map((i) => i.leafHash)).toEqual([hash("seq-0412")]);
  });

  test("sample IDs: the first group or the whole match, distinct and sorted; too many is none", () => {
    const paths = ["run/B-2_x.raw", "run/A-1_x.raw", "run/A-1_y.raw", "run/notes.txt"];
    expect(sampleIdsIn(paths, /[A-Z]-\d/)).toEqual(["A-1", "B-2"]);
    expect(sampleIdsIn(paths, /run\/([A-Z]-\d)_/)).toEqual(["A-1", "B-2"]);
    expect(sampleIdsIn(paths, /Z-\d/)).toBeUndefined();
    const many = Array.from({ length: MAX_SAMPLE_IDS + 1 }, (_, i) => `run/S${i}.raw`);
    expect(sampleIdsIn(many, /S\d+/)).toBe("too many");
    expect(sampleIdsIn(many.slice(0, MAX_SAMPLE_IDS), /S\d+/)).toHaveLength(MAX_SAMPLE_IDS);
  });

  test("a dry run prints the requests and sends and remembers nothing", async () => {
    const { l, data, stateDir, make } = await setup();
    await write(join(data, "run-1", "data.raw"), "abc");
    await age(join(data, "run-1"), l.now() - 20 * MIN);
    const printed: string[] = [];
    const r = await make({ dryRun: true, print: (t) => printed.push(t) }).pass();
    expect(r.notarized).toEqual([]);
    expect(JSON.parse(printed[0] as string).manifest).toEqual([
      { path: "run-1/data.raw", size: 3, sha256: sha("abc") },
    ]);
    expect(existsSync(join(stateDir, "state.json"))).toBe(false);
    expect(await leafCount(l)).toBe(0);
  });
});
