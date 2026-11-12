// The web process's front door (plan P8.2): one Node process serves the API and both sites, each
// on its own host, so the console and its API share an origin, and so do the verifier and the lab's
// public endpoints (spec 9.1, 9.4). A static host cannot do this: the verifier needs /public/* and
// /.well-known/* from its own origin. The rules are the e2e stack's (tests/e2e/lab.ts).
//
//   The console host       /api/* to the API; otherwise the console's files, its single page for
//                          any other path.
//   A lab's verification   /public/* and /.well-known/* to the API; /verifier.json, that lab's
//   host                   configuration with its issuer pinned; otherwise the verifier's files.
//   Any other host         nothing, so a host pointed here by mistake serves no lab's pages.
//
// /healthz answers on every host, for the platform's probes.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { consoleHeaders } from "@vcoa/console/headers";
import { securityHeaders } from "@vcoa/verifier/headers";

export type VerifierConfig = Parameters<typeof securityHeaders>[0];

export interface GatewayOptions {
  /** The API's request handler. */
  api(req: Request): Response | Promise<Response>;
  /** The console's host name, with the port if it is not the default. */
  consoleHost: string;
  consoleDist: string;
  verifierDist: string;
  /** The verifier's configuration for a lab's verification host; undefined for any other host. */
  verifierConfig(host: string): Promise<VerifierConfig | undefined>;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json)|image\/svg)/;

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/** A site's files, read once each: the builds are fixed for the life of the process. */
function site(dist: string) {
  const root = resolve(dist);
  const cache = new Map<string, Uint8Array | null>();
  /** The file at a URL path, or undefined; never anything outside the build. */
  return async (path: string): Promise<{ bytes: Uint8Array; type: string } | undefined> => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return undefined;
    }
    if (decoded === "/" || decoded.includes("\0") || decoded.split(/[/\\]/).includes("..")) {
      return undefined;
    }
    const file = resolve(join(root, decoded));
    if (!file.startsWith(root + sep)) return undefined;
    const type = TYPES[extname(file)];
    if (type === undefined) return undefined;
    if (!cache.has(file)) cache.set(file, await readFile(file).catch(() => null));
    const bytes = cache.get(file);
    return bytes ? { bytes, type } : undefined;
  };
}

export function createGateway(o: GatewayOptions): (req: Request) => Promise<Response> {
  const consoleFiles = site(o.consoleDist);
  const verifierFiles = site(o.verifierDist);
  const consoleIndex = readFileSync(join(o.consoleDist, "index.html"));
  const verifierIndex = readFileSync(join(o.verifierDist, "index.html"));
  const scriptHashes = (
    JSON.parse(readFileSync(join(o.verifierDist, "csp-hashes.json"), "utf8")) as {
      scriptSrc: string[];
    }
  ).scriptSrc;
  const consoleHost = o.consoleHost.toLowerCase();
  const cHeaders = consoleHeaders({ https: true });

  /** A file with its site's headers: hashed assets cached for a year, pages never. */
  const send = (
    req: Request,
    bytes: Uint8Array,
    type: string,
    headers: Record<string, string>,
    path: string,
  ) => {
    const gzip =
      COMPRESSIBLE.test(type) && (req.headers.get("accept-encoding") ?? "").includes("gzip");
    const body = gzip ? gzipSync(bytes) : bytes;
    return new Response(req.method === "HEAD" ? null : (body as Uint8Array<ArrayBuffer>), {
      headers: {
        ...headers,
        "content-type": type,
        "cache-control": path.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
        vary: "accept-encoding",
        ...(gzip ? { "content-encoding": "gzip" } : {}),
      },
    });
  };

  return async (req) => {
    const url = new URL(req.url);
    const host = (req.headers.get("host") ?? url.host).toLowerCase();
    const path = url.pathname;
    if (path === "/healthz") return text(200, "ok");
    const isStatic = req.method === "GET" || req.method === "HEAD";

    if (host === consoleHost) {
      if (path.startsWith("/api/")) return o.api(req);
      if (!isStatic) return text(405, "method not allowed");
      const file = await consoleFiles(path);
      if (file) return send(req, file.bytes, file.type, cHeaders, path);
      return send(req, consoleIndex, TYPES[".html"] as string, cHeaders, "/");
    }

    const config = await o.verifierConfig(host);
    if (config === undefined) return text(404, "unknown host");
    if (path.startsWith("/public/") || path.startsWith("/.well-known/")) return o.api(req);
    if (path.startsWith("/api/")) return text(404, "not found");
    if (!isStatic) return text(405, "method not allowed");
    const vHeaders = securityHeaders(config, scriptHashes);
    if (path === "/verifier.json") {
      return send(
        req,
        new TextEncoder().encode(JSON.stringify(config)),
        TYPES[".json"] as string,
        vHeaders,
        path,
      );
    }
    const file = await verifierFiles(path);
    if (file) return send(req, file.bytes, file.type, vHeaders, path);
    return send(req, verifierIndex, TYPES[".html"] as string, vHeaders, "/");
  };
}
