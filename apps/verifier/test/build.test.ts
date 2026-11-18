// The production build (plans P5.5, P5.6): the BLS code behind batch history and the PDF viewer are
// not in the chunk every visitor downloads; each is fetched only when needed. And pdf.js's
// scripting sandbox, which would run a PDF's JavaScript, is never part of the build.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Rollup } from "vite";
import { expect, test } from "vitest";
import { buildManifest } from "../tooling/manifest.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
// The BLS signature ciphersuite (spec 6.3): present wherever the BLS code is.
const BLS = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_";

// T17: the PDF viewer ships without its scripting sandbox.
// T18: every chunk carries a subresource integrity hash that matches it.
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
  // The budget (P5.8): what every visitor downloads before a verdict, gzipped as any host serves it.
  // 92 KB when set; the margin is for growth, not for a framework or a library's full API.
  const ENTRY_BUDGET_KB = 110;
  expect(gzipSync(entry?.code ?? "").length / 1024).toBeLessThan(ENTRY_BUDGET_KB);
  const lazy = chunks.filter((c) => c.isDynamicEntry && c.code.includes(BLS));
  expect(lazy).toHaveLength(1);

  // The PDF viewer: its worker is referenced only from a lazy chunk.
  expect(entry?.code.includes("pdf.worker")).toBe(false);
  expect(chunks.filter((c) => c.isDynamicEntry && c.code.includes("pdf.worker"))).toHaveLength(1);
  expect(chunks.some((c) => c.code.includes("pdf.sandbox"))).toBe(false);

  // Subresource Integrity (P5.7): every hash in the page matches the code as finally emitted.
  const all = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  const html = String((all.find((o) => o.fileName === "index.html") as Rollup.OutputAsset).source);
  const sri = (data: string | Uint8Array) =>
    `sha384-${createHash("sha384").update(data).digest("base64")}`;
  const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(html)?.[1] ?? "{}") as {
    integrity: Record<string, string>;
  };
  const scripts = all.filter((o) => /\.m?js$/.test(o.fileName));
  expect(Object.keys(map.integrity).sort()).toEqual(scripts.map((o) => `/${o.fileName}`).sort());
  for (const o of scripts) {
    expect(map.integrity[`/${o.fileName}`], o.fileName).toBe(
      sri(o.type === "chunk" ? o.code : o.source),
    );
  }
  const tags = [...html.matchAll(/(?:src|href)="\/([^"]+)" integrity="([^"]+)"/g)];
  expect(tags.length).toBeGreaterThanOrEqual(2); // the entry script and the stylesheet
  for (const [, file, hash] of tags) {
    const o = all.find((x) => x.fileName === file);
    expect(hash, file).toBe(sri(o?.type === "chunk" ? o.code : (o?.source ?? "")));
  }
}, 60_000);

// T18: the verifier builds reproducibly, so a deployment can be checked against its release.
test("the build is reproducible: two builds, one hash", async () => {
  const hashes: string[] = [];
  for (const n of [1, 2]) {
    const outDir = mkdtempSync(join(tmpdir(), `vcoa-verifier-${n}-`));
    await build({
      root,
      configFile: `${root}vite.config.ts`,
      logLevel: "silent",
      build: { outDir, emptyOutDir: true },
    });
    const m = buildManifest(outDir);
    expect(Object.keys(m.files)).toContain("index.html");
    expect(Object.keys(m.files)).not.toContain("verifier.json"); // the deployment's, not the build's
    hashes.push(m.hash);
  }
  expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(hashes[1]).toBe(hashes[0]);
}, 120_000);
