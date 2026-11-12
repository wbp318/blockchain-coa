// The verifier's Content Security Policy lets the page reach only its own origin, the configured
// RPC endpoints, and in state mode the host serving the authority's issuer metadata (spec 9.4, 14.1).
import { describe, expect, test } from "vitest";
import { securityHeaders } from "../tooling/headers.ts";

const connectSrc = (config: Parameters<typeof securityHeaders>[0]) =>
  /connect-src ([^;]*)/.exec(securityHeaders(config, [])["Content-Security-Policy"] ?? "")?.[1];

describe("connect-src", () => {
  const rpc = { "8453": ["https://rpc-one.example/v1", "https://rpc-two.example"] };
  const authority = { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 3 };

  test("its own origin and the RPC endpoints' origins", () => {
    expect(connectSrc({ rpc })).toBe("'self' https://rpc-one.example https://rpc-two.example");
  });

  test("state mode: the authority's metadata host, when it is another one", () => {
    expect(
      connectSrc({
        rpc,
        state: { authority, name: "A", metadataUrl: "https://regulator.example/issuer.json" },
      }),
    ).toBe("'self' https://rpc-one.example https://rpc-two.example https://regulator.example");
    // Served on the verifier's own host: nothing to add.
    expect(
      connectSrc({ rpc, state: { authority, name: "A", metadataUrl: "/state/issuer.json" } }),
    ).toBe("'self' https://rpc-one.example https://rpc-two.example");
  });
});
