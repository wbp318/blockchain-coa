// The packaged agent (plan P9.3): one CommonJS file with everything inside, which is what the
// executable carries. Run it with nothing but Node from a folder outside the repository, so a
// dependency left out of the bundle fails here. The executable itself is built and started by
// `pnpm --filter @vcoa/agent package`, which CI runs on Windows.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { bundle } from "../scripts/package.ts";
import { tempDir } from "./helpers.ts";

test("the bundle runs on its own, with the version it was given", async () => {
  const built = await bundle(join(tempDir("bundle"), "out"), "9.9.9-test");
  const alone = tempDir("alone");
  const file = join(alone, "coa-agent.cjs");
  copyFileSync(built, file);
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [file, ...args], { cwd: alone, encoding: "utf8" });
  expect(run("--version").trim()).toBe("9.9.9-test");
  expect(run("--help")).toContain("coa-agent notarize <dir>");

  const data = join(alone, "data");
  mkdirSync(join(data, "run-1"), { recursive: true });
  writeFileSync(join(data, "run-1", "data.raw"), "abc");
  const printed = JSON.parse(run("notarize", data, "--dry-run", "--settle", "0"));
  expect(printed.manifest).toEqual([
    {
      path: "run-1/data.raw",
      size: 3,
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    },
  ]);
  expect(printed.source.software).toBe("coa-agent/9.9.9-test");
}, 120_000);
