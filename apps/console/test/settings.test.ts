// A first password for a new user: 16 characters, none easily misread, each equally likely.
import { describe, expect, test } from "vitest";
import { newPassword } from "../src/pages/settings.tsx";

describe("first passwords", () => {
  test("16 characters from an alphabet without 0, O, 1, l, or I", () => {
    for (let i = 0; i < 50; i++) {
      const p = newPassword();
      expect(p).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{16}$/);
    }
  });

  test("bytes that would bias the choice are skipped", () => {
    // 54 characters: 256 - 256 % 54 = 216, so 216 and above are rejected.
    const bytes = [255, 216, 0, 1, ...Array.from({ length: 28 }, () => 2)];
    const p = newPassword(() => new Uint8Array(bytes));
    expect(p.slice(0, 3)).toBe("abc");
    expect(p).toHaveLength(16);
  });
});
