// The production images' Dockerfile (plan P8.2): every image it builds from, and the BuildKit
// frontend its syntax line names, is pinned by digest, so the bytes cannot change under a tag
// (docs/security.md).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const dockerfile = readFileSync(fileURLToPath(new URL("../Dockerfile", import.meta.url)), "utf8");
const DIGEST = /@sha256:[0-9a-f]{64}$/;

describe("the Dockerfile", () => {
  test("its syntax line names the frontend by digest", () => {
    const syntax = /^# syntax=(\S+)$/m.exec(dockerfile)?.[1];
    expect(syntax).toMatch(DIGEST);
  });

  test("every external base image is pinned by digest", () => {
    const args = new Map(
      [...dockerfile.matchAll(/^ARG (\w+)=(\S+)$/gm)].map((m) => [m[1], m[2]] as const),
    );
    const stages = new Set([...dockerfile.matchAll(/^FROM \S+ AS (\S+)$/gm)].map((m) => m[1]));
    const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((m) => m[1] as string);
    expect(bases.length).toBeGreaterThan(0);
    const external = bases
      .filter((b) => !stages.has(b))
      .map((b) => b.replace(/^\$\{(\w+)\}$/, (_, name: string) => args.get(name) ?? b));
    expect(external.length).toBeGreaterThan(0);
    for (const image of external) expect(image, image).toMatch(DIGEST);
  });
});
