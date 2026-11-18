// The production front door (plan P8.2): each host gets its own site and only its own part of the
// API, with that site's security headers; a host that is no lab's gets nothing; no path leaves the
// builds.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, test } from "vitest";
import { createGateway, type VerifierConfig } from "../src/gateway.ts";

const CONSOLE = "console.verifiedcoa.example";
const LAB = "verify.demolab.example";
const RPC = ["https://rpc-one.example", "https://rpc-two.example"];

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vcoa-gw-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

let gateway: (req: Request) => Promise<Response>;
const apiCalls: string[] = [];
beforeAll(() => {
  // A secret beside the builds, which no path may reach.
  const root = mkdtempSync(join(tmpdir(), "vcoa-gw-root-"));
  writeFileSync(join(root, "secret.txt"), "do not serve");
  const consoleDist = build({
    "index.html": "<!doctype html><title>Console</title>",
    "assets/app-abc.js": "console.log('console')",
  });
  const verifierDist = build({
    "index.html": "<!doctype html><title>Verifier</title>",
    "assets/main-def.js": "console.log('verifier')",
    "csp-hashes.json": JSON.stringify({ scriptSrc: ["sha384-abc"] }),
  });
  const config: VerifierConfig = {
    rpc: { "8453": RPC },
    pin: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 7 },
  };
  gateway = createGateway({
    api: (req) => {
      apiCalls.push(`${new URL(req.url).host} ${new URL(req.url).pathname}`);
      return Response.json({ from: "api" });
    },
    consoleHost: CONSOLE,
    consoleDist,
    verifierDist,
    verifierConfig: async (host) => (host === LAB ? config : undefined),
  });
});

const get = (host: string, path: string, init: RequestInit = {}) =>
  gateway(new Request(`https://${host}${path}`, { ...init, headers: { host, ...init.headers } }));

describe("the console host", () => {
  test("its pages, with the console's headers; any route is the single page", async () => {
    for (const path of ["/", "/coas/3N8KQ2T7VWXYZ0123456789ABC"]) {
      const r = await get(CONSOLE, path);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain("<title>Console</title>");
      expect(r.headers.get("content-security-policy")).toContain("connect-src 'self'");
      expect(r.headers.get("x-frame-options")).toBe("DENY");
      expect(r.headers.get("strict-transport-security")).toMatch(/max-age=/);
      expect(r.headers.get("cache-control")).toBe("no-cache");
    }
    const asset = await get(CONSOLE, "/assets/app-abc.js");
    expect(asset.headers.get("content-type")).toBe("text/javascript");
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test("/api/* goes to the API; the public endpoints do not live here", async () => {
    apiCalls.length = 0;
    const from = async (r: Promise<Response>) =>
      ((await (await r).json()) as { from: string }).from;
    expect(await from(get(CONSOLE, "/api/v1/auth/me"))).toBe("api");
    expect(await from(get(CONSOLE, "/api/v1/coas", { method: "POST", body: "x" }))).toBe("api");
    expect(await (await get(CONSOLE, "/public/v1/coas/X")).text()).toContain(
      "<title>Console</title>",
    );
    expect(apiCalls).toEqual([`${CONSOLE} /api/v1/auth/me`, `${CONSOLE} /api/v1/coas`]);
    expect((await get(CONSOLE, "/", { method: "POST" })).status).toBe(405);
  });
});

describe("a lab's verification host", () => {
  test("the verifier's pages, with a CSP that allows only this origin and the RPC endpoints", async () => {
    const r = await get(LAB, "/v/3N8KQ2T7VWXYZ0123456789ABC");
    expect(await r.text()).toContain("<title>Verifier</title>");
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'self' https://rpc-one.example https://rpc-two.example");
    expect(csp).toContain("'sha384-abc'");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  // T22: the deployed verifier pins the lab's issuer, whatever its domain later serves.
  test("its configuration pins the lab's issuer", async () => {
    const r = await get(LAB, "/verifier.json");
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(await r.json()).toMatchObject({
      rpc: { "8453": RPC },
      pin: { chainId: 8453, issuerId: 7 },
    });
  });

  test("/public/* and /.well-known/* go to the API; the console's API does not", async () => {
    apiCalls.length = 0;
    await get(LAB, "/public/v1/coas/3N8KQ2T7VWXYZ0123456789ABC");
    await get(LAB, "/.well-known/coa-issuer.json");
    expect((await get(LAB, "/api/v1/auth/me")).status).toBe(404);
    expect(apiCalls).toEqual([
      `${LAB} /public/v1/coas/3N8KQ2T7VWXYZ0123456789ABC`,
      `${LAB} /.well-known/coa-issuer.json`,
    ]);
  });
});

describe("everywhere", () => {
  test("a host that is no lab's gets nothing; /healthz answers on any host", async () => {
    apiCalls.length = 0;
    expect((await get("elsewhere.example", "/")).status).toBe(404);
    expect((await get("elsewhere.example", "/public/v1/coas/X")).status).toBe(404);
    expect(apiCalls).toEqual([]);
    expect(await (await get("10.0.0.4:8787", "/healthz")).text()).toBe("ok");
  });

  test("no path leaves the build", async () => {
    for (const path of [
      "/%2e%2e/secret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "/..%5csecret.txt",
      "/%00",
    ]) {
      const r = await get(LAB, path);
      // The single page, never the file.
      expect(await r.text()).toContain("<title>Verifier</title>");
    }
  });

  test("text is gzipped when the browser accepts it", async () => {
    const r = await get(LAB, "/assets/main-def.js", { headers: { "accept-encoding": "gzip, br" } });
    expect(r.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await r.arrayBuffer())).toString()).toBe(
      "console.log('verifier')",
    );
    const plain = await get(LAB, "/assets/main-def.js");
    expect(plain.headers.get("content-encoding")).toBeNull();
  });
});
