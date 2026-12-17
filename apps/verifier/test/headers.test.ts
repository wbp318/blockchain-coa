// The verifier's Content Security Policy lets the page reach its own origin, the configured RPC
// endpoints, any HTTPS endpoint a visitor adds (T12), and in state mode the host serving the
// authority's issuer metadata (spec 9.4, 14.1); and it allows nothing else that matters (T17).
import { describe, expect, test } from "vitest";
import { securityHeaders } from "../tooling/headers.ts";

const connectSrc = (config: Parameters<typeof securityHeaders>[0]) =>
  /connect-src ([^;]*)/.exec(securityHeaders(config, [])["Content-Security-Policy"] ?? "")?.[1];

describe("connect-src", () => {
  const rpc = { "8453": ["https://rpc-one.example/v1", "https://rpc-two.example"] };
  const authority = { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 3 };

  test("its own origin and the RPC endpoints' origins", () => {
    expect(connectSrc({ rpc })).toBe(
      "'self' https://rpc-one.example https://rpc-two.example https:",
    );
  });

  test("state mode: the authority's metadata host, when it is another one", () => {
    expect(
      connectSrc({
        rpc,
        state: { authority, name: "A", metadataUrl: "https://regulator.example/issuer.json" },
      }),
    ).toBe(
      "'self' https://rpc-one.example https://rpc-two.example https://regulator.example https:",
    );
    // Served on the verifier's own host: nothing to add.
    expect(
      connectSrc({ rpc, state: { authority, name: "A", metadataUrl: "/state/issuer.json" } }),
    ).toBe("'self' https://rpc-one.example https://rpc-two.example https:");
  });

  test("a brand's host is allowed, for its acknowledgments", () => {
    expect(
      connectSrc({
        rpc,
        brands: [{ issuer: authority, name: "B", baseUrl: "https://brand.example/x" }],
      }),
    ).toBe("'self' https://rpc-one.example https://rpc-two.example https://brand.example https:");
  });

  test("a regulator's list of licensed labs: its host is allowed", () => {
    expect(
      connectSrc({
        rpc,
        regulator: { issuer: authority, name: "R", baseUrl: "https://lists.example/x" },
      }),
    ).toBe("'self' https://rpc-one.example https://rpc-two.example https://lists.example https:");
  });
});

describe("T17: the rest of the policy keeps hostile content inert", () => {
  test("no plugins, frames, forms, or base; scripts only the page's own; no framing of it", () => {
    const csp = securityHeaders({ rpc: { "8453": ["https://rpc-one.example"] } }, ["sha256-abc="])[
      "Content-Security-Policy"
    ] as string;
    const directives = Object.fromEntries(
      csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1).join(" ")]),
    );
    expect(directives).toMatchObject({
      "default-src": "'none'",
      "script-src": "'self' 'sha256-abc='",
      "object-src": "'none'",
      "base-uri": "'none'",
      "form-action": "'none'",
      "frame-ancestors": "'none'",
    });
    expect(directives["script-src"]).not.toMatch(/unsafe|https:|\*/);
  });
});
