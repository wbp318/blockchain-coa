// `coa-agent notarize <dir>` (spec 9.6, 6.4; plan P9.3). Each entry directly in the instrument's
// data folder is a run: a folder (most instruments write one per run or sequence) or a single file.
// Once a run has been still for the settle time, its files are hashed and its manifest (path,
// size, SHA-256; paths relative to the data folder) goes to the API as an evidence leaf. File
// contents never leave the computer.
//
// Every submission is written to the spool first and sent from there, so a crash or a network
// outage loses nothing: the next pass sends what is waiting, oldest first, under the same
// Idempotency-Key. The state file remembers each file's hash by size and modification time, so
// unchanged data is not hashed again, and each run's last manifest, so it is sent once. A run that
// changes after it was notarized is notarized again; the earlier leaf still proves what it held.
//
// With a sample-ID pattern, the lab sample IDs in the run's file paths go in the leaf too (6.4
// `labSampleIds`), so the console finds the evidence by sample. Instruments name files and folders
// after samples in their own ways, so the lab gives the pattern.
import { lstat, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { compareCodePoints } from "@vcoa/core";
import { type AgentApi, ApiError } from "./api.ts";
import {
  type FileStat,
  ignored,
  moveInto,
  readJson,
  sha256File,
  sha256Text,
  walk,
  writeJsonAtomic,
} from "./files.ts";
import type { Log } from "./log.ts";

/** The API's limit on one leaf's manifest (spec 9.2). */
const MAX_ENTRIES = 100_000;
/** The most lab sample IDs one leaf names; a pattern that finds more is too broad. */
export const MAX_SAMPLE_IDS = 1000;

export interface ManifestEntry {
  path: string;
  size: number;
  sha256: string;
}

/** What `POST /api/v1/evidence` takes: the leaf without its envelope. */
export interface LeafBody {
  kind: string;
  createdAt: string;
  source: { instrument?: string; host: string; software: string };
  labSampleIds?: string[];
  manifest: ManifestEntry[];
}

/**
 * The lab sample IDs in a run's file paths: each match of `pattern` in each path, its first group
 * if it has one, else the whole match. Distinct, in code-point order. Undefined when there are none,
 * or more than `MAX_SAMPLE_IDS`.
 */
export function sampleIdsIn(
  paths: readonly string[],
  pattern: RegExp,
): string[] | "too many" | undefined {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const ids = new Set<string>();
  for (const p of paths) {
    for (const m of p.matchAll(re)) {
      const id = (m[1] ?? m[0]).trim();
      if (id !== "") ids.add(id);
    }
  }
  if (ids.size === 0) return undefined;
  if (ids.size > MAX_SAMPLE_IDS) return "too many";
  return [...ids].sort(compareCodePoints);
}

interface RunState {
  /** The run's files by path, size, and modification time when it was last handled. */
  statHash: string;
  manifestHash: string;
  /** Waiting in the spool under this name. */
  spooled?: string;
  leafHash?: string;
  notarizedAt?: string;
  /** The API refused it; it is sent again only once the run changes. */
  refused?: string;
}

interface State {
  v: 1;
  dir: string;
  hashes: Record<string, { size: number; mtimeMs: number; sha256: string }>;
  runs: Record<string, RunState>;
}

interface Spooled {
  run: string;
  statHash: string;
  manifestHash: string;
  idempotencyKey: string;
  body: LeafBody;
}

export interface NotarizeOptions {
  /** The instrument's data folder. */
  dir: string;
  /** This folder's own state: state.json, and spool/ with spool/failed/. */
  stateDir: string;
  /** Absent for a dry run. */
  api?: AgentApi;
  kind: string;
  instrument?: string;
  /** Finds the lab sample IDs in each file path of a run; see `sampleIdsIn`. */
  sampleIds?: RegExp;
  host: string;
  software: string;
  settleSeconds: number;
  now: () => number;
  log: Log;
  /** Build the manifests and print the requests; send and remember nothing. */
  dryRun?: boolean;
  print?: (text: string) => void;
}

export interface PassResult {
  notarized: { run: string; leafHash: string }[];
  /** Waiting in the spool for the API. */
  spooled: number;
  refused: { run: string; error: string }[];
  /** Runs still changing, or not yet still for the settle time. */
  settling: string[];
  /** The API could not be reached; what is spooled goes on a later pass. */
  unavailable: boolean;
}

const iso = (ms: number) => `${new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19)}Z`;

export class Notarizer {
  readonly #o: NotarizeOptions;
  readonly #statePath: string;
  readonly #spool: string;
  constructor(o: NotarizeOptions) {
    this.#o = o;
    this.#statePath = join(o.stateDir, "state.json");
    this.#spool = join(o.stateDir, "spool");
  }

  async pass(): Promise<PassResult> {
    const o = this.#o;
    const result: PassResult = {
      notarized: [],
      spooled: 0,
      refused: [],
      settling: [],
      unavailable: false,
    };
    const state: State = (await readJson<State>(this.#statePath)) ?? {
      v: 1,
      dir: o.dir,
      hashes: {},
      runs: {},
    };
    const hashes: State["hashes"] = {};
    for (const entry of await readdir(o.dir, { withFileTypes: true })) {
      if (ignored(entry.name) || entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      await this.#run(entry.name, state, hashes, result);
    }
    if (o.dryRun) return result;
    state.hashes = hashes;
    await writeJsonAtomic(this.#statePath, state);
    await this.#drain(state, result);
    await writeJsonAtomic(this.#statePath, state);
    result.spooled = (await this.#waiting()).length;
    return result;
  }

  async #run(name: string, state: State, hashes: State["hashes"], result: PassResult) {
    const o = this.#o;
    const w = await walk(join(o.dir, name), name);
    for (const p of w.skipped)
      o.log("warn", "file name is not valid Unicode; left out", { path: p });
    // Keep the cache for every file still there, whether or not it is hashed this pass.
    for (const f of w.files) {
      const c = state.hashes[f.path];
      if (c && c.size === f.size && c.mtimeMs === f.mtimeMs) hashes[f.path] = c;
    }
    if (w.files.length === 0) return;
    const statHash = sha256Text(JSON.stringify(w.files.map((f) => [f.path, f.size, f.mtimeMs])));
    const prev = state.runs[name];
    if (prev?.statHash === statHash) return;
    if (o.now() - w.newestMs < o.settleSeconds * 1000) {
      result.settling.push(name);
      return;
    }
    if (w.files.length > MAX_ENTRIES) {
      const error = `${w.files.length} files; one leaf takes at most ${MAX_ENTRIES}`;
      o.log("error", "run too large to notarize", { run: name, files: w.files.length });
      state.runs[name] = { statHash, manifestHash: "", refused: error };
      result.refused.push({ run: name, error });
      return;
    }
    const manifest = await this.#manifest(w.files, hashes);
    if (manifest === undefined) {
      // A file changed while it was being hashed: still being written.
      result.settling.push(name);
      return;
    }
    const manifestHash = sha256Text(JSON.stringify(manifest));
    if (prev?.manifestHash === manifestHash) {
      // Touched, not changed: the same contents as last time.
      if (!o.dryRun) state.runs[name] = { ...prev, statHash };
      return;
    }
    const ids =
      o.sampleIds === undefined
        ? undefined
        : sampleIdsIn(
            manifest.map((f) => f.path),
            o.sampleIds,
          );
    if (ids === "too many")
      o.log("warn", "the sample-ID pattern finds too many IDs in the run; none are sent", {
        run: name,
        most: MAX_SAMPLE_IDS,
      });
    else if (o.sampleIds !== undefined && ids === undefined)
      o.log("warn", "no lab sample ID in the run's file paths", { run: name });
    const body: LeafBody = {
      kind: o.kind,
      createdAt: iso(o.now()),
      source: {
        ...(o.instrument === undefined ? {} : { instrument: o.instrument }),
        host: o.host,
        software: o.software,
      },
      ...(Array.isArray(ids) ? { labSampleIds: ids } : {}),
      manifest,
    };
    if (o.dryRun) {
      o.print?.(JSON.stringify(body, null, 1));
      return;
    }
    if (prev?.leafHash) {
      o.log("warn", "run changed since it was notarized; notarizing it again", {
        run: name,
        earlier: prev.leafHash,
      });
    }
    const json = JSON.stringify(body);
    const spooled: Spooled = {
      run: name,
      statHash,
      manifestHash,
      idempotencyKey: `coa-agent-${sha256Text(json)}`,
      body,
    };
    const file = `${body.createdAt.replace(/[-:]/g, "")}-${sha256Text(json).slice(0, 12)}.json`;
    await writeJsonAtomic(join(this.#spool, file), spooled);
    state.runs[name] = { statHash, manifestHash, spooled: file };
    o.log("info", "manifest built", {
      run: name,
      files: manifest.length,
      bytes: manifest.reduce((s, f) => s + f.size, 0),
    });
  }

  /** The manifest in code-point order, or undefined if a file changed while it was read. */
  async #manifest(
    files: FileStat[],
    hashes: State["hashes"],
  ): Promise<ManifestEntry[] | undefined> {
    const out: ManifestEntry[] = [];
    for (const f of files) {
      let sha256 = hashes[f.path]?.sha256;
      if (sha256 === undefined) {
        sha256 = await sha256File(f.abs);
        hashes[f.path] = { size: f.size, mtimeMs: f.mtimeMs, sha256 };
      }
      out.push({ path: f.path, size: f.size, sha256 });
    }
    for (const f of files) {
      const now = await statOrUndefined(f.abs);
      if (now === undefined || now.size !== f.size || now.mtimeMs !== f.mtimeMs) return undefined;
    }
    return out.sort((a, b) => compareCodePoints(a.path, b.path));
  }

  async #waiting(): Promise<string[]> {
    try {
      return (await readdir(this.#spool, { withFileTypes: true }))
        .filter((e) => e.isFile() && e.name.endsWith(".json"))
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
  }

  /** Send what is spooled, oldest first; stop at the first sign the API cannot be reached. */
  async #drain(state: State, result: PassResult) {
    const o = this.#o;
    const api = o.api;
    if (api === undefined) return;
    for (const file of await this.#waiting()) {
      const path = join(this.#spool, file);
      const s = await readJson<Spooled>(path);
      if (s === undefined) continue;
      const run = state.runs[s.run];
      const current = run?.manifestHash === s.manifestHash;
      try {
        const r = await api.post("/api/v1/evidence", s.body, s.idempotencyKey);
        const leafHash = String(r.leafHash);
        if (current) {
          state.runs[s.run] = {
            statHash: s.statHash,
            manifestHash: s.manifestHash,
            leafHash,
            notarizedAt: s.body.createdAt,
          };
        }
        await unlink(path);
        result.notarized.push({ run: s.run, leafHash });
        o.log("info", "notarized", { run: s.run, leaf: leafHash, files: s.body.manifest.length });
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (e.failure === "unavailable") {
          result.unavailable = true;
          o.log("warn", "the API cannot be reached; the manifest waits in the spool", {
            run: s.run,
            error: e.message,
          });
          return;
        }
        const failed = join(this.#spool, "failed");
        await moveInto(path, failed, file);
        await writeJsonAtomic(join(failed, file.replace(/\.json$/, ".error.json")), {
          status: e.status,
          error: e.message,
          problem: e.problem ?? null,
        });
        if (current) {
          state.runs[s.run] = {
            statHash: s.statHash,
            manifestHash: s.manifestHash,
            refused: e.message,
          };
        }
        result.refused.push({ run: s.run, error: e.message });
        o.log("error", "the API refused the manifest", { run: s.run, error: e.message });
      }
    }
  }
}

async function statOrUndefined(abs: string) {
  try {
    return await lstat(abs);
  } catch {
    return undefined;
  }
}
