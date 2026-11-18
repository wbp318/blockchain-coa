// The lab's accent colour from /verifier.json: used only when it is exactly #rrggbb, so nothing
// else from the configuration ever reaches the page's CSS.
import { describe, expect, test } from "vitest";
import { accentColor, withVisitorEndpoints } from "../src/config.ts";

describe("accent colour", () => {
  test("exactly #rrggbb, or nothing", () => {
    expect(accentColor({ branding: { accentColor: "#0b6b2e" } })).toBe("#0b6b2e");
    expect(accentColor({ branding: { accentColor: "#0B6B2E" } })).toBe("#0B6B2E");
    expect(accentColor({})).toBeUndefined();
    for (const bad of ["red", "#0b6b2", "#0b6b2e;background:url(x)", "#gggggg", "", 42]) {
      expect(accentColor({ branding: { accentColor: bad as string } })).toBeUndefined();
    }
  });
});

describe("T12: a visitor's own RPC endpoints", () => {
  const cfg = {
    rpc: {
      "8453": ["https://base-a.example", "https://base-b.example"],
      "1": ["https://eth-a.example", "https://eth-b.example"],
    },
  };

  test("are added to every chain's configured ones, never in their place", () => {
    const r = withVisitorEndpoints(cfg, "?rpc=https://mine.example&rpc=https://base-a.example");
    expect(r.rpc).toEqual({
      "8453": ["https://base-a.example", "https://base-b.example", "https://mine.example"],
      "1": [
        "https://eth-a.example",
        "https://eth-b.example",
        "https://mine.example",
        "https://base-a.example",
      ],
    });
    // A link that names only an attacker's endpoints still checks against the lab's configured
    // ones too, and every endpoint must agree: it can make the check fail, never pass.
    const attacker = withVisitorEndpoints(
      cfg,
      "?rpc=https://evil-1.example&rpc=https://evil-2.example",
    );
    expect(attacker.rpc["8453"]?.slice(0, 2)).toEqual(cfg.rpc["8453"]);
  });

  test("only http(s) URLs count, and none leaves the configuration as it was", () => {
    expect(withVisitorEndpoints(cfg, "?rpc=javascript:alert(1)&rpc=ftp://x").rpc).toEqual(cfg.rpc);
    expect(withVisitorEndpoints(cfg, "")).toBe(cfg);
  });
});
