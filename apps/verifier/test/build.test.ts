// The production build (plans P5.5, P5.6): the BLS code behind batch history and the PDF viewer are
// not in the chunk every visitor downloads; each is fetched only when needed. And pdf.js's
// scripting sandbox, which would run a PDF's JavaScript, is never part of the build.
import { fileURLToPath } from "node:url";
import { build, type Rollup } from "vite";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
// The BLS signature ciphersuite (spec 6.3): present wherever the BLS code is.
const BLS = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_";

test("BLS and the PDF viewer are separate chunks, loaded only when needed", async () => {
  const result = (await build({
    root,
    configFile: `${root}vite.config.ts`,
    logLevel: "silent",
    build: { write: false },
  })) as Rollup.RollupOutput | Rollup.RollupOutput[];
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((r) => r.output)
    .filter((o): o is Rollup.OutputChunk => o.type === "chunk");
  const entry = chunks.find((c) => c.isEntry);
  expect(entry).toBeDefined();
  expect(entry?.code.includes(BLS)).toBe(false);
  const lazy = chunks.filter((c) => c.isDynamicEntry && c.code.includes(BLS));
  expect(lazy).toHaveLength(1);

  // The PDF viewer: its worker is referenced only from a lazy chunk.
  expect(entry?.code.includes("pdf.worker")).toBe(false);
  expect(chunks.filter((c) => c.isDynamicEntry && c.code.includes("pdf.worker"))).toHaveLength(1);
  expect(chunks.some((c) => c.code.includes("pdf.sandbox"))).toBe(false);
}, 60_000);
