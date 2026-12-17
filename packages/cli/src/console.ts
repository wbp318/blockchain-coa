// The regulator's live console (spec 14.1, item 3): the report of `coa-verify report`, kept fresh
// and served behind a password. It is read-only: it reads the chain and the regulator's published
// list of licensed labs, and holds no key, no database, and no lab's results. It is a process of
// the regulator's own, not a service of a lab or of this project.
//
// - Login. HTTP Basic, one password, kept only as a salted scrypt hash (`hashPassword`). The user
//   name is not checked. Wrong passwords are counted by address, and five of them in fifteen minutes
//   lock that address out for the rest of the quarter hour (429). Every comparison is constant-time.
// - Transport. Basic carries the password in each request, so the console binds to loopback unless
//   told it sits behind a TLS proxy (`requireTls`), and then it refuses a request the proxy did not
//   mark as https (`x-forwarded-proto`), and sets HSTS.
// - Freshness. The report is read again when it is older than the refresh period, by one request at
//   a time. If a refresh fails the last good report is still shown, with a banner that says so and
//   why, never silently; with none yet, the console says it has none (503).
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import type { NetworkReport } from "@vcoa/core";
import { type ReportContext, reportHtml } from "./report.ts";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const N = 16384;
const R = 8;
const P = 1;

/** A password's salted scrypt hash, to keep instead of the password: `scrypt$N$r$p$salt$hash`. */
export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12) throw new Error("a console password is at least 12 characters");
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 32, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

/** Whether `password` is the one `stored` hashes. False for anything that is not such a hash. */
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  if (want.length !== 32) return false;
  const got = await scryptAsync(password, Buffer.from(salt, "base64url"), 32, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(got, want);
}

export interface ConsoleOptions {
  /** Read the chain and make the report. May throw. */
  read(): Promise<{ report: NetworkReport; ctx: ReportContext }>;
  /** `hashPassword`'s output. */
  passwordHash: string;
  /** How old the report may be before it is read again, in seconds. */
  refreshSeconds: number;
  /** Sits behind a TLS proxy that sets x-forwarded-proto: refuse any request that is not https. */
  requireTls?: boolean;
  now?: () => number;
}

const MAX_FAILURES = 5;
const WINDOW = 15 * 60;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type ConsoleHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createConsoleHandler(o: ConsoleOptions): ConsoleHandler {
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const failures = new Map<string, number[]>();
  let last: { report: NetworkReport; ctx: ReportContext; at: number } | undefined;
  let lastError: string | undefined;
  let inFlight: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    inFlight ??= (async () => {
      try {
        const got = await o.read();
        last = { ...got, at: now() };
        lastError = undefined;
      } catch (e) {
        lastError = (e as Error).message;
      } finally {
        inFlight = undefined;
      }
    })();
    return inFlight;
  };

  const send = (
    res: ServerResponse,
    status: number,
    type: string,
    body: string,
    extra: Record<string, string> = {},
  ) => {
    res.writeHead(status, {
      "content-type": `${type}; charset=utf-8`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      ...(o.requireTls ? { "strict-transport-security": "max-age=31536000" } : {}),
      ...extra,
    });
    res.end(body);
  };

  const lockedOut = (who: string, t: number) =>
    (failures.get(who) ?? []).filter((x) => x > t - WINDOW).length >= MAX_FAILURES;

  return async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://console");
      if (url.pathname === "/healthz") return send(res, 200, "text/plain", "ok\n");
      if (o.requireTls && req.headers["x-forwarded-proto"] !== "https")
        return send(res, 403, "text/plain", "this console is served over https only\n");
      if (req.method !== "GET" && req.method !== "HEAD")
        return send(res, 405, "text/plain", "read only\n", { allow: "GET, HEAD" });
      const who = req.socket.remoteAddress ?? "unknown";
      const t = now();
      if (lockedOut(who, t))
        return send(res, 429, "text/plain", "too many wrong passwords; try again later\n", {
          "retry-after": String(WINDOW),
        });
      const header = req.headers.authorization ?? "";
      const password = header.startsWith("Basic ")
        ? Buffer.from(header.slice(6), "base64").toString("utf8").split(":").slice(1).join(":")
        : "";
      if (password === "" || !(await checkPassword(password, o.passwordHash))) {
        // A request with no credentials is the browser asking for the login, not a wrong guess.
        if (password !== "")
          failures.set(who, [...(failures.get(who) ?? []).filter((x) => x > t - WINDOW), t]);
        return send(res, 401, "text/plain", "sign in\n", {
          "www-authenticate": 'Basic realm="Regulator console", charset="UTF-8"',
        });
      }
      failures.delete(who);
      if (url.pathname !== "/" && url.pathname !== "/report.json")
        return send(res, 404, "text/plain", "not found\n");
      if (last === undefined || t - last.at >= o.refreshSeconds) await refresh();
      if (last === undefined)
        return send(res, 503, "text/plain", `no report yet: ${lastError ?? "unknown"}\n`);
      if (url.pathname === "/report.json")
        return send(
          res,
          200,
          "application/json",
          JSON.stringify({
            ...last.report,
            madeAt: last.ctx.generatedAt,
            stale: lastError ?? null,
          }),
        );
      const page = reportHtml(last.report, last.ctx);
      const banner =
        lastError === undefined
          ? ""
          : `<p style="border:2px solid #a00;padding:.5rem"><strong>This report is not current.</strong> It was made ${new Date(last.ctx.generatedAt * 1000).toISOString()}, and the chain could not be read since: ${esc(lastError)}</p>`;
      return send(res, 200, "text/html", page.replace("<body>", `<body>\n${banner}`));
    } catch (e) {
      return send(res, 500, "text/plain", `error: ${(e as Error).message}\n`);
    }
  };
}
