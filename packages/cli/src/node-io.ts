// The file system as the audit command reads it, when the caller gives nothing else: a package
// unpacked into a folder, and raw data hashed in pieces, since instrument files can be large.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/** Every regular file under `dir`, by its path relative to `dir` with `/`. Links are not followed. */
export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (abs: string, rel: string) => {
    for (const e of await readdir(abs, { withFileTypes: true })) {
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(join(abs, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  await walk(dir, "");
  return out.sort();
}

export async function hashFile(
  path: string,
): Promise<{ size: number; sha256: string } | undefined> {
  let size: number;
  try {
    const s = await stat(path);
    if (!s.isFile()) return undefined;
    size = s.size;
  } catch {
    return undefined;
  }
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return { size, sha256: h.digest("hex") };
}

/**
 * A manifest path (always `/`) under a folder, in this system's form. Manifest paths have no
 * `..` or empty segments (spec 6.4), so the result is always inside the folder.
 */
export const joinPath = (dir: string, relative: string) => join(dir, ...relative.split("/"));
