// The Spanish review sheet is current, and covers every string (plan P10.5).
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { renderSpanishReview, rows } from "../scripts/spanish-review.ts";

describe("docs/spanish-review.md", () => {
  test("matches the strings; run pnpm --filter @vcoa/verifier gen:spanish-review", () => {
    const file = readFileSync(new URL("../../../docs/spanish-review.md", import.meta.url), "utf8");
    expect(file).toBe(renderSpanishReview());
  });

  test("every string has a Spanish translation, and none is left in English by mistake", () => {
    // Words that are the same in both languages, by design.
    const same = new Set(["THCA", "CBD", "CBDA"]);
    const all = rows();
    expect(all.length).toBeGreaterThan(150);
    for (const r of all) {
      expect(r.es, r.key).toBeTruthy();
      if (!same.has(r.en)) expect(r.es, r.key).not.toBe(r.en);
    }
  });
});
