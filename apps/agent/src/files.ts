// Walking a folder, hashing its files, and keeping what the agent knows on disk (spec 9.6).
//
// Paths are relative and use `/`, whatever the operating system. Symbolic links and junctions are
// not followed, so a link can never pull files from outside the folder into a manifest. A few files
// that Windows and macOS write on their own are ignored, so they cannot make a run look changed.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Files the operating system writes by itself; never part of a manifest. */
const IGNORED = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

export function ignored(name: string): boolean {
  // `~$name` is the lock file an Office program keeps while a document is open.
  return IGNORED.has(name.toLowerCase()) || name.startsWith("~$");
}

export interface FileStat {
  /** Relative to the walked root, `/`-separated. */
  path: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

export interface Walk {
  files: FileStat[];
  /** The newest modification time of anything in it, folders included: a file created changes its folder's. */
  newestMs: number;
  /** Names that are not well-formed Unicode, skipped: they cannot be written in a manifest. */
  skipped: string[];
}

/** Every regular file under `abs`, with `prefix` before each relative path. */
export async function walk(abs: string, prefix: string): Promise<Walk> {
  const out: Walk = { files: [], newestMs: 0, skipped: [] };
  const top = await lstat(abs);
  out.newestMs = top.mtimeMs;
  if (top.isFile()) {
    out.files.push({ path: prefix, abs, size: top.size, mtimeMs: top.mtimeMs });
    return out;
  }
  if (!top.isDirectory()) return out;
  const stack: [string, string][] = [[abs, prefix]];
  while (stack.length > 0) {
    const [dir, rel] = stack.pop() as [string, string];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = entry.name;
      if (ignored(name)) continue;
      const path = `${rel}/${name}`;
      if (!path.isWellFormed()) {
        out.skipped.push(path);
        continue;
      }
      const child = join(dir, name);
      if (entry.isSymbolicLink()) continue;
      const s = await lstat(child);
      out.newestMs = Math.max(out.newestMs, s.mtimeMs);
      if (s.isDirectory()) stack.push([child, path]);
      else if (s.isFile()) out.files.push({ path, abs: child, size: s.size, mtimeMs: s.mtimeMs });
    }
  }
  return out;
}

export async function sha256File(abs: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer);
  return h.digest("hex");
}

export const sha256Text = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

/** Read JSON, or undefined when the file does not exist. */
export async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

/** Write JSON so that a crash leaves the old file or the new one, never half of either. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 1)}\n`);
  await rename(tmp, path);
}

/** Move a file into `dir`, adding `-2`, `-3`, ... before the extension if the name is taken. */
export async function moveInto(file: string, dir: string, name: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 1; ; n++) {
    const target = join(dir, n === 1 ? name : `${stem}-${n}${ext}`);
    try {
      await lstat(target);
    } catch {
      await rename(file, target);
      return target;
    }
  }
}
