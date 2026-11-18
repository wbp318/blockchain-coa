// The client's address, for rate limits (spec 9.2: the public endpoints, threat T16; spec 9.1:
// sign-in).
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

/**
 * Behind a trusted reverse proxy, the address the proxy appended to X-Forwarded-For: the last
 * entry. Every entry before it came from the client, which can write anything there, so the
 * first is no basis for a limit. Without a trusted proxy, the connection's own address.
 */
export function clientAddress(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const last = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (last) return last;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown"; // not behind the Node server, as in tests
  }
}
