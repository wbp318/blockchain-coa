// The production build (plan P5.5): the BLS code behind batch history is not in the chunk every
// visitor downloads; it is fetched only when a COA has a batch to prove.
import { fileURLToPath } from "node:url";
import { build, type Rollup } from "vite";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
// The BLS signature ciphersuite (spec 6.3): present wherever the BLS code is.
const BLS = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_";

test("the BLS code is a separate chunk, loaded only when needed", async () => {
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
}, 60_000);
