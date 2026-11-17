// `coa-agent watch-coas <dir>` (spec 9.6; plan P9.3). A LIMS or a person drops a COA's PDF in the
// folder with a JSON sidecar of the same name (`R-2026-001.pdf` and `R-2026-001.json`). Once both
// have been still for the settle time, the agent uploads them as a draft COA, then moves them to
// `processed/` with the API's answer beside them (`R-2026-001.result.json`: the COA's id, link, and
// state). A pair the API refuses goes to `failed/` with the reason (`R-2026-001.error.json`), so
// someone can fix it and drop it in again. While the API cannot be reached, files stay where they
// are and are tried on the next pass: the folder itself is the queue.
//
// The sidecar holds what the API's draft form takes besides the file: `draft` (required), and
// optionally `intakeId`, `coaId` (a reserved id), and `stamp`.
import { lstat, mkdir, readdir, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { type AgentApi, ApiError } from "./api.ts";
import { sha256Text, writeJsonAtomic } from "./files.ts";
import type { Log } from "./log.ts";

export interface WatchCoasOptions {
  dir: string;
  api: AgentApi;
  settleSeconds: number;
  now: () => number;
  log: Log;
}

export interface CoaPassResult {
  uploaded: { pdf: string; coaId: string }[];
  failed: { pdf: string; error: string }[];
  /** PDFs without a sidecar yet, or not yet still for the settle time. */
  waiting: string[];
  unavailable: boolean;
}

interface Sidecar {
  draft: Record<string, unknown>;
  intakeId?: string;
  coaId?: string;
  stamp?: string;
}

const SIDECAR_KEYS = new Set(["draft", "intakeId", "coaId", "stamp"]);

/** The sidecar's fields, or the reason it cannot be used. */
export function readSidecar(text: string): Sidecar | string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return "the sidecar is not JSON";
  }
  if (v === null || typeof v !== "object" || Array.isArray(v))
    return "the sidecar is not an object";
  const o = v as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !SIDECAR_KEYS.has(k));
  if (unknown.length > 0) return `unknown sidecar fields: ${unknown.join(", ")}`;
  if (o["draft"] === null || typeof o["draft"] !== "object" || Array.isArray(o["draft"])) {
    return "the sidecar needs a draft object";
  }
  for (const k of ["intakeId", "coaId", "stamp"]) {
    if (o[k] !== undefined && typeof o[k] !== "string") return `${k} must be text`;
  }
  return o as unknown as Sidecar;
}

export class CoaWatcher {
  readonly #o: WatchCoasOptions;
  /** PDFs already reported as waiting for a sidecar, so the log says it once. */
  readonly #noted = new Set<string>();
  constructor(o: WatchCoasOptions) {
    this.#o = o;
  }

  async pass(): Promise<CoaPassResult> {
    const o = this.#o;
    const result: CoaPassResult = { uploaded: [], failed: [], waiting: [], unavailable: false };
    const files = (await readdir(o.dir, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name);
    const byLower = new Map(files.map((n) => [n.toLowerCase(), n]));
    for (const pdf of files.filter((n) => n.toLowerCase().endsWith(".pdf")).sort()) {
      const stem = pdf.slice(0, -4);
      const sidecar = byLower.get(`${stem.toLowerCase()}.json`);
      if (sidecar === undefined) {
        if (!this.#noted.has(pdf)) o.log("info", "waiting for a sidecar", { pdf });
        this.#noted.add(pdf);
        result.waiting.push(pdf);
        continue;
      }
      this.#noted.delete(pdf);
      const [a, b] = await Promise.all([stat(join(o.dir, pdf)), stat(join(o.dir, sidecar))]);
      if (o.now() - Math.max(a.mtimeMs, b.mtimeMs) < o.settleSeconds * 1000) {
        result.waiting.push(pdf);
        continue;
      }
      const outcome = await this.#upload(pdf, sidecar, stem, result);
      if (outcome === "unavailable") {
        result.unavailable = true;
        return result;
      }
    }
    return result;
  }

  async #upload(
    pdf: string,
    sidecarName: string,
    stem: string,
    result: CoaPassResult,
  ): Promise<"done" | "unavailable"> {
    const o = this.#o;
    const bytes = await readFile(join(o.dir, pdf));
    const sidecarText = await readFile(join(o.dir, sidecarName), "utf8");
    const sidecar = readSidecar(sidecarText);
    if (typeof sidecar === "string") {
      await this.#fail(pdf, sidecarName, stem, { error: sidecar }, result);
      return "done";
    }
    const fileSha = sha256Text(bytes);
    const form = new FormData();
    form.set("draft", JSON.stringify(sidecar.draft));
    form.set(
      "file",
      new File([bytes as Uint8Array<ArrayBuffer>], pdf, { type: "application/pdf" }),
    );
    form.set("sha256", fileSha);
    if (sidecar.intakeId !== undefined) form.set("intakeId", sidecar.intakeId);
    if (sidecar.coaId !== undefined) form.set("coaId", sidecar.coaId);
    if (sidecar.stamp !== undefined) form.set("stamp", sidecar.stamp);
    const key = `coa-agent-${sha256Text(`${fileSha}:${sha256Text(sidecarText)}`)}`;
    try {
      const r = await o.api.post("/api/v1/coas", form, key);
      const processed = join(o.dir, "processed");
      const moved = await this.#movePair(pdf, sidecarName, stem, processed);
      await writeJsonAtomic(join(processed, `${moved}.result.json`), r);
      result.uploaded.push({ pdf, coaId: String(r.coaId) });
      o.log("info", "uploaded as a draft COA", { pdf, coa: r.coaId, link: r.link });
      return "done";
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.failure === "unavailable") {
        o.log("warn", "the API cannot be reached; the files stay for the next pass", {
          pdf,
          error: e.message,
        });
        return "unavailable";
      }
      await this.#fail(
        pdf,
        sidecarName,
        stem,
        { status: e.status, error: e.message, problem: e.problem ?? null },
        result,
      );
      return "done";
    }
  }

  async #fail(
    pdf: string,
    sidecarName: string,
    stem: string,
    why: { error: string; status?: number | null; problem?: unknown },
    result: CoaPassResult,
  ) {
    const o = this.#o;
    const failed = join(o.dir, "failed");
    const moved = await this.#movePair(pdf, sidecarName, stem, failed);
    await writeJsonAtomic(join(failed, `${moved}.error.json`), why);
    result.failed.push({ pdf, error: why.error });
    o.log("error", "not uploaded; moved to failed", { pdf, error: why.error });
  }

  /**
   * Move a PDF and its sidecar into `target` under one name, adding `-2`, `-3`, ... when a file
   * there already has it, so the pair stays together. Returns the name they now share.
   */
  async #movePair(pdf: string, sidecar: string, stem: string, target: string): Promise<string> {
    const o = this.#o;
    await mkdir(target, { recursive: true });
    const exts = [pdf.slice(stem.length), sidecar.slice(stem.length)];
    for (let n = 1; ; n++) {
      const name = n === 1 ? stem : `${stem}-${n}`;
      const taken = await Promise.all(
        [...exts, ".result.json", ".error.json"].map((e) => exists(join(target, name + e))),
      );
      if (taken.some(Boolean)) continue;
      await rename(join(o.dir, pdf), join(target, name + exts[0]));
      await rename(join(o.dir, sidecar), join(target, name + exts[1]));
      return name;
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
