import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { NetworkReport } from "@vcoa/core";
import { afterAll, describe, expect, test } from "vitest";
import { checkPassword, createConsoleHandler, hashPassword } from "../src/console.ts";
import type { ReportContext } from "../src/report.ts";

const PASSWORD = "correct horse battery";
const report = (n: number): NetworkReport => ({
  type: "network-report",
  v: 1,
  source: { labs: 1, events: n },
  labs: [
    {
      issuerId: 1,
      name: "Lab <One>",
      records: { intakes: n, coas: n, evidenceRoots: 0, statements: 0, seals: 0 },
      byMonth: [],
      silentMonths: [],
      coas: {
        total: n,
        byPurpose: {},
        retests: 0,
        retestRate: null,
        superseded: 0,
        supersessionRate: null,
        revoked: 0,
        revocationRate: null,
      },
      intakeToReport: { matched: 0, unmatched: 0, medianSeconds: null, p90Seconds: null },
    },
  ],
  batches: { withReference: 0, atMoreThanOneLab: 0, shared: [] },
});

const servers: Server[] = [];
afterAll(() => {
  for (const s of servers) s.close();
});

async function start(over: {
  read?: () => Promise<{ report: NetworkReport; ctx: ReportContext }>;
  requireTls?: boolean;
  refreshSeconds?: number;
  clock?: { t: number };
}) {
  const hash = await hashPassword(PASSWORD);
  let reads = 0;
  const clock = over.clock ?? { t: 1_800_000_000 };
  const handler = createConsoleHandler({
    passwordHash: hash,
    refreshSeconds: over.refreshSeconds ?? 600,
    ...(over.requireTls ? { requireTls: true } : {}),
    now: () => clock.t,
    read:
      over.read ??
      (async () => {
        reads++;
        return { report: report(reads), ctx: { regulator: "State", generatedAt: clock.t } };
      }),
  });
  const server = createServer((req, res) => void handler(req, res));
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, password: string | null = PASSWORD, headers = {}) =>
    fetch(`${base}${path}`, {
      headers: {
        ...(password === null
          ? {}
          : { authorization: `Basic ${Buffer.from(`regulator:${password}`).toString("base64")}` }),
        ...headers,
      },
    });
  return { get, clock, reads: () => reads, base };
}

describe("the console's password", () => {
  test("is kept as a salted hash that only that password opens", async () => {
    const a = await hashPassword(PASSWORD);
    const b = await hashPassword(PASSWORD);
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(a).not.toBe(b); // salted
    expect(a).not.toContain(PASSWORD);
    expect(await checkPassword(PASSWORD, a)).toBe(true);
    expect(await checkPassword("wrong horse battery", a)).toBe(false);
    expect(await checkPassword(PASSWORD, "not a hash")).toBe(false);
    expect(await checkPassword(PASSWORD, "scrypt$1$1$1$AAAA$AAAA")).toBe(false);
    await expect(hashPassword("short")).rejects.toThrow(/12 characters/);
  });
});

describe("the live console", () => {
  test("asks for a login, shows the report to the password, and is read-only", async () => {
    const { get, base } = await start({});
    const none = await get("/", null);
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain("Basic");
    expect((await get("/", "wrong password!!")).status).toBe(401);
    const ok = await get("/");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-frame-options")).toBe("DENY");
    const html = await ok.text();
    expect(html).toContain("Licensed labs: what the chain shows");
    expect(html).toContain("Lab &#60;One&#62;"); // escaped
    const json = (await (await get("/report.json")).json()) as { type: string; stale: unknown };
    expect(json).toMatchObject({ type: "network-report", stale: null });
    expect((await get("/nope")).status).toBe(404);
    expect((await fetch(base, { method: "POST" })).status).toBe(405);
    expect((await get("/healthz", null)).status).toBe(200); // no login, no data
    expect(await (await get("/healthz", null)).text()).toBe("ok\n");
  });

  test("five wrong passwords in a quarter hour lock an address out, even for the right one; then it passes", async () => {
    const { get, clock } = await start({});
    for (let i = 0; i < 5; i++) expect((await get("/", `wrong password ${i}!`)).status).toBe(401);
    const locked = await get("/");
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("900");
    clock.t += 901;
    expect((await get("/")).status).toBe(200);
  });

  test("the browser's first, empty request is not counted as a wrong guess", async () => {
    const { get } = await start({});
    for (let i = 0; i < 8; i++) expect((await get("/", null)).status).toBe(401);
    expect((await get("/")).status).toBe(200);
  });

  test("behind a TLS proxy it refuses what the proxy did not mark as https", async () => {
    const { get } = await start({ requireTls: true });
    expect((await get("/")).status).toBe(403);
    const ok = await get("/", PASSWORD, { "x-forwarded-proto": "https" });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("strict-transport-security")).toContain("max-age");
  });

  test("the report is read again only when it is older than the refresh period, by one request at a time", async () => {
    const { get, reads, clock } = await start({ refreshSeconds: 60 });
    await Promise.all([get("/"), get("/"), get("/report.json")]);
    expect(reads()).toBe(1);
    clock.t += 30;
    await get("/");
    expect(reads()).toBe(1);
    clock.t += 31;
    await get("/");
    expect(reads()).toBe(2);
  });

  test("a refresh that fails shows the last good report with a banner that says so; with none yet, it says it has none", async () => {
    const clock = { t: 1_800_000_000 };
    let fail = false;
    const { get } = await start({
      clock,
      refreshSeconds: 60,
      read: async () => {
        if (fail) throw new Error("the chain did not answer");
        return { report: report(3), ctx: { regulator: "State", generatedAt: clock.t } };
      },
    });
    expect((await get("/")).status).toBe(200);
    fail = true;
    clock.t += 120;
    const stale = await get("/");
    expect(stale.status).toBe(200);
    const html = await stale.text();
    expect(html).toContain("This report is not current");
    expect(html).toContain("the chain did not answer");
    expect(((await (await get("/report.json")).json()) as { stale: string }).stale).toContain(
      "did not answer",
    );

    const never = await start({
      read: async () => {
        throw new Error("no endpoints");
      },
    });
    const r = await never.get("/");
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("no endpoints");
  });
});
