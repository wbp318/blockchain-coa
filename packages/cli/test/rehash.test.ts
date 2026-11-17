// Threat T8, at the files (spec 9.5, 10; plan P9.6): raw data altered after it was fingerprinted.
// The auditor's `coa-verify audit --files` re-hashes the lab's files against the evidence the
// package proves. For every file of every run, on disk: a changed byte, a changed size, a deleted
// or renamed file is reported at exactly that leaf and that path, every other leaf passing. A
// change that keeps the file's size and modification time, which the lab agent's cache cannot
// see, is caught all the same. A file added to a run later is named as not in the evidence.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AuditPackageReport } from "@vcoa/core";
import { describe, expect, test } from "vitest";
import { hashFile, joinPath, listFiles } from "../src/node-io.ts";
import { type LeafFiles, rehash } from "../src/rehash.ts";

/** An instrument's data folder: two run folders, one with a subfolder and an empty file, and a run that is one file. */
const RUNS: Record<string, Record<string, string>> = {
  "run-1": {
    "data.raw": "absorbance 0.4212 0.4209 0.4215\n",
    "empty.log": "",
    "method/settings.txt": "flow 1.0 mL/min\ncolumn C18\n",
  },
  "run-2": { "data.raw": "absorbance 0.1001 0.1003\n", "sequence.csv": "vial,sample\n1,S-1\n" },
  "single.raw": { "": "one run, one file\n" },
};

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** The folder as the agent left it, and the evidence for each run as a package proves it. */
function lab() {
  const dir = mkdtempSync(join(tmpdir(), "vcoa-t8-"));
  const evidence: AuditPackageReport["evidence"] = [];
  const files: { leaf: string; path: string }[] = [];
  for (const [run, contents] of Object.entries(RUNS)) {
    const manifest = Object.entries(contents)
      .map(([name, text]) => {
        const path = name === "" ? run : `${run}/${name}`;
        const abs = joinPath(dir, path);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, text);
        return { path, size: Buffer.byteLength(text), sha256: sha(text) };
      })
      .sort((a, b) => (a.path < b.path ? -1 : 1));
    const leafHash = sha(JSON.stringify(manifest));
    for (const m of manifest) files.push({ leaf: leafHash, path: m.path });
    evidence.push({
      path: `evidence/${leafHash}.json`,
      leafHash,
      kind: "raw-data",
      outcome: "pass",
      proof: { leaf: { kind: "raw-data", manifest }, leafHash } as never,
    });
  }
  // Not files: a checkpoint of the audit log, and a proof the package itself failed.
  evidence.push({ path: "evidence/cp.json", leafHash: "cp", kind: "audit-log", outcome: "pass" });
  evidence.push({ path: "evidence/bad.json", leafHash: "bad", kind: "raw-data", outcome: "fail" });
  const check = () => rehash(evidence, dir, hashFile, joinPath, listFiles);
  return { dir, files, check, abs: (p: string) => joinPath(dir, p) };
}

/** Only `leaf` fails, with exactly this one problem; every other run's files match. */
function onlyAt(result: LeafFiles[], leaf: string, path: string, problem: string) {
  for (const l of result) {
    if (l.leafHash === leaf) {
      expect(l, `${path}`).toMatchObject({ outcome: "fail", problems: [{ path, problem }] });
      expect(l.problems).toHaveLength(1);
    } else {
      expect(l, `${l.leafHash} while ${path} changed`).toMatchObject({
        outcome: "pass",
        problems: [],
      });
    }
  }
}

describe("T8: a changed raw file is named at its leaf and path", () => {
  test("as fingerprinted, every run's files match; checkpoints and failed proofs are left out", async () => {
    const { check, files } = lab();
    const r = await check();
    expect(r).toHaveLength(3);
    expect(r.every((l) => l.outcome === "pass")).toBe(true);
    expect(r.reduce((n, l) => n + l.files, 0)).toBe(files.length);
  });

  test("a changed byte in any file, at the same size", async () => {
    const { check, files, abs } = lab();
    for (const { leaf, path } of files) {
      const original = readFileSync(abs(path));
      if (original.length === 0) continue; // an empty file has no byte to change: next test
      const changed = Buffer.from(original);
      changed[0] = (changed[0] as number) ^ 0x01;
      writeFileSync(abs(path), changed);
      onlyAt(await check(), leaf, path, "content differs");
      writeFileSync(abs(path), original);
    }
  });

  test("any file grown by a byte, the empty one included", async () => {
    const { check, files, abs } = lab();
    for (const { leaf, path } of files) {
      const original = readFileSync(abs(path));
      appendFileSync(abs(path), "x");
      onlyAt(await check(), leaf, path, "size differs");
      writeFileSync(abs(path), original);
    }
  });

  test("any file deleted, or renamed", async () => {
    const { check, files, abs } = lab();
    for (const { leaf, path } of files) {
      const original = readFileSync(abs(path));
      rmSync(abs(path));
      onlyAt(await check(), leaf, path, "missing");
      writeFileSync(abs(path), original);
      renameSync(abs(path), `${abs(path)}.bak`);
      onlyAt(await check(), leaf, path, "missing");
      renameSync(`${abs(path)}.bak`, abs(path));
    }
  });

  test("a change that keeps the size and the modification time is still caught", async () => {
    const { check, files, abs } = lab();
    const { leaf, path } = files.find((f) => f.path === "run-2/data.raw") as {
      leaf: string;
      path: string;
    };
    const before = statSync(abs(path));
    writeFileSync(abs(path), "absorbance 0.9001 0.1003\n");
    utimesSync(abs(path), before.atime, before.mtime);
    expect(statSync(abs(path)).size).toBe(before.size);
    onlyAt(await check(), leaf, path, "content differs");
  });

  test("a file added to a run later is named as not in the evidence, without failing the run", async () => {
    const { check, abs } = lab();
    writeFileSync(abs("run-1/added-later.raw"), "fabricated after the fact\n");
    mkdirSync(abs("run-1/later"));
    writeFileSync(abs("run-1/later/more.raw"), "and more\n");
    // Files Windows writes by itself are not the lab's data, as the agent leaves them out too.
    writeFileSync(abs("run-2/Thumbs.db"), "thumbnails");
    const r = await check();
    expect(r.every((l) => l.outcome === "pass")).toBe(true);
    expect(r.find((l) => l.unlisted.length > 0)?.unlisted).toEqual([
      "run-1/added-later.raw",
      "run-1/later/more.raw",
    ]);
    expect(r.filter((l) => l.unlisted.length > 0)).toHaveLength(1);
  });
});
