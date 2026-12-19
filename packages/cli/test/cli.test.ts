import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  brandAck,
  type IssuerMetadata,
  KIND,
  licensedLabs,
  outcomeFlags,
  recordHash,
  type TransparencyLeaf,
  transparencyReport,
  transparencyReportHash,
  utf8Encode,
} from "@vcoa/core";
import { zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { auditPackage } from "../../core/test/audit-world.ts";
import { revocationNotice } from "../../core/test/fixtures.ts";
import { Moved, NEW, OLD } from "../../core/test/moved.ts";
import { sealChain, sealedLab } from "../../core/test/replay-world.ts";
import { acknowledge, LAB_B, license, STATE, twoLabs, vouch } from "../../core/test/state-world.ts";
import { BASE_URL, ISSUED, S1, World } from "../../core/test/world.ts";
import { type CliIO, EXIT, type FetchResponse, runCli, USAGE_EXIT } from "../src/index.ts";
import { joinPath } from "../src/node-io.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const json = (v: unknown) => utf8Encode(JSON.stringify(v));

/** An in-memory CLI environment around a core test World. */
function env(
  w: World,
  opts: { files?: Record<string, Uint8Array>; urls?: Record<string, unknown> } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const endpointsSeen: Record<number, string[]>[] = [];
  const files: Record<string, Uint8Array> = {
    "coa.pdf": w.file,
    "bundle.json": json(w.bundle()),
    ...opts.files,
  };
  const urls: Record<string, unknown> = opts.urls ?? {};
  const io: CliIO = {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    readFile: async (p) => {
      const f = files[p];
      if (f === undefined) throw new Error(`ENOENT ${p}`);
      return f;
    },
    fetch: async (url): Promise<FetchResponse> => {
      if (!(url in urls)) return { status: 404, bytes: new Uint8Array() };
      const v = urls[url];
      return { status: 200, bytes: v instanceof Uint8Array ? v : json(v) };
    },
    chain: (endpoints) => {
      endpointsSeen.push(endpoints);
      return w.deps().chain;
    },
    now: () => w.now,
  };
  return { io, out, err, endpointsSeen };
}

const PIN = [
  "--chain",
  "8453",
  "--registry",
  `0x${"11".repeat(20)}`,
  "--issuer",
  "1",
  "--rpc",
  "http://a",
  "--rpc",
  "http://b",
];

describe("basics", () => {
  test("version, help, and usage errors", async () => {
    const e = env(new World());
    expect(await runCli(["--version"], e.io)).toBe(0);
    expect(e.out[0]).toMatch(/^coa-verify .*protocol v1/);
    expect(await runCli(["--help"], e.io)).toBe(0);
    expect(await runCli([], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["--nope"], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["bundle.json", "--chain", "8453"], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["coa.pdf"], e.io)).toBe(USAGE_EXIT); // which lab?
    expect(await runCli(["bundle.json", ...PIN.slice(0, 6)], e.io)).toBe(USAGE_EXIT); // no RPC
    expect(await runCli(["3N8KQ2T7VWXYZ0123456789ABC", ...PIN], e.io)).toBe(USAGE_EXIT); // coaId without base
    expect(await runCli(["audit"], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["replay", "seals"], e.io)).toBe(USAGE_EXIT);
    // seal: a target, and the seal chain's endpoints, are needed; block bounds are numbers.
    expect(await runCli(["seal"], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["seal", "verify.examplelab.com", "--rpc", "https://a"], e.io)).toBe(
      USAGE_EXIT,
    );
    expect(
      await runCli(
        ["seal", "verify.examplelab.com", "--seal-rpc", "https://a", "--from", "soon"],
        e.io,
      ),
    ).toBe(USAGE_EXIT);
  });

  test("the exit codes are the spec's", () => {
    expect(EXIT).toEqual({
      VALID: 0,
      VALID_SUPERSEDED: 10,
      REVOKED: 11,
      PENDING: 12,
      INVALID: 20,
      NOT_FOUND: 21,
      ERROR: 30,
    });
  });
});

describe("verify a bundle, a file, a link, a coaId", () => {
  test("a bundle, pinned issuer: VALID, with each check printed", async () => {
    const w = new World();
    const e = env(w);
    expect(await runCli(["bundle.json", ...PIN], e.io)).toBe(EXIT.VALID);
    const text = e.out.join("\n");
    expect(text).toMatch(/^VALID: Authentic and current/);
    expect(text).toMatch(/pass {2}record\.hash/);
    expect(text).toMatch(/Batch history: 2 records/);
    expect(e.endpointsSeen[0]).toEqual({ 8453: ["http://a", "http://b"] });
  });

  test("--json prints the whole result", async () => {
    const e = env(new World());
    await runCli(["bundle.json", ...PIN, "--json"], e.io);
    const r = JSON.parse(e.out.join("\n"));
    expect(r.verdict).toBe("VALID");
    expect(r.core.length).toBeGreaterThan(5);
  });

  test("a bundle with a file that differs by one byte: INVALID", async () => {
    const w = new World();
    const bad = w.file.slice();
    bad[0] = (bad[0] as number) ^ 1;
    const e = env(w, { files: { "bad.pdf": bad } });
    expect(await runCli(["bundle.json", "--file", "bad.pdf", ...PIN], e.io)).toBe(EXIT.INVALID);
    expect(e.out.join("\n")).toMatch(/FAIL {2}file\.hash/);
  });

  test("a file alone: VALID; a re-saved copy: NOT_FOUND", async () => {
    const w = new World();
    const e = env(w, { files: { "copy.pdf": new Uint8Array([...w.file, 10]) } });
    expect(await runCli(["coa.pdf", ...PIN], e.io)).toBe(EXIT.VALID);
    expect(await runCli(["copy.pdf", ...PIN], e.io)).toBe(EXIT.NOT_FOUND);
  });

  test("a file with --base-url: found by hash, then every check against its bundle", async () => {
    const w = new World();
    const base = "https://verify.examplelab.com";
    const e = env(w, { urls: { [`${base}/public/v1/coas/by-record/${w.coaHash}`]: w.bundle() } });
    expect(await runCli(["coa.pdf", "--base-url", base, ...PIN], e.io)).toBe(EXIT.VALID);
    expect(e.out.join("\n")).toMatch(/every check run against its bundle[\s\S]*pass {2}file\.hash/);
  });

  test("a link and a bare coaId fetch the bundle from <verifyBaseUrl>/public/v1", async () => {
    const w = new World();
    const base = "https://verify.examplelab.com";
    const e = env(w, { urls: { [`${base}/public/v1/coas/${w.coa.coaId}`]: w.bundle() } });
    expect(await runCli([`${base}/v/${w.coa.coaId}`, ...PIN], e.io)).toBe(EXIT.VALID);
    expect(await runCli([`HTTPS://VERIFY.EXAMPLELAB.COM/V/${w.coa.coaId}`, ...PIN], e.io)).toBe(
      EXIT.VALID,
    );
    expect(await runCli([w.coa.coaId.toLowerCase(), "--base-url", base, ...PIN], e.io)).toBe(
      EXIT.VALID,
    );
  });

  test("a link whose bundle the lab does not have: ERROR", async () => {
    const e = env(new World());
    expect(
      await runCli([`https://verify.examplelab.com/v/3N8KQ2T7VWXYZ0123456789ABC`, ...PIN], e.io),
    ).toBe(EXIT.ERROR);
    expect(e.out.join("\n")).toMatch(/does not know COA/);
  });

  test("superseded and revoked give their own exit codes", async () => {
    const w = new World();
    const coa2 = clone(w.coa);
    coa2.coaId = "0ABCDEFGHJKMNPQRSTVWXYZ012";
    coa2.report.revision = 1;
    coa2.report.supersedes = {
      recordHash: w.coaHash,
      coaId: w.coa.coaId,
      reasonCode: "other",
      reason: "x",
    };
    w.record(recordHash(coa2), KIND.Coa, {
      batchRef: w.batchRef,
      fileHash: coa2.file.sha256,
      supersedes: w.coaHash,
      at: ISSUED + 600,
    });
    let e = env(w);
    expect(await runCli(["bundle.json", ...PIN], e.io)).toBe(EXIT.VALID_SUPERSEDED);
    expect(e.out.join("\n")).toMatch(/replaced by record/);

    const notice = { ...revocationNotice(), recordHash: recordHash(coa2) };
    w.push(
      {
        name: "Revoked",
        recordHash: recordHash(coa2),
        reasonCode: 1,
        reasonHash: recordHash(notice),
        by: S1,
      },
      ISSUED + 900,
    );
    e = env(w, { files: { "b2.json": json(w.bundleFor(coa2, { revocation: notice })) } });
    expect(await runCli(["b2.json", ...PIN], e.io)).toBe(EXIT.REVOKED);
    expect(e.out.join("\n")).toMatch(/revocation reason 1 \(issued-in-error\); notice verified/);
  });
});

// ---------------------------------------------------------------------------
// Against a real local HTTP server (plan P3.3).

async function serve(
  routes: () => Record<string, unknown>,
): Promise<{ base: string; server: Server }> {
  const server = createServer((req, res) => {
    const body = routes()[req.url ?? ""];
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

/** A World whose issuer metadata says it is served from the local server. */
async function servedWorld() {
  const w = new World();
  let md = w.metadata;
  const routes = () => ({
    "/.well-known/coa-issuer.json": md,
    [`/public/v1/coas/${w.coa.coaId}`]: w.bundle(),
  });
  const { base, server } = await serve(routes);
  md = { ...clone(w.metadata), domain: "127.0.0.1", verifyBaseUrl: base } as IssuerMetadata;
  w.registerWith(md);
  const realFetch = async (url: string): Promise<FetchResponse> => {
    const r = await fetch(url);
    return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  };
  const e = env(w);
  e.io.fetch = realFetch;
  return { w, e, base, server, setDoc: (d: IssuerMetadata) => (md = d) };
}

describe("--lot-authority: a lot read across issuers (spec 14.1)", () => {
  const AUTHORITY = `8453:0x${"11".repeat(20)}:3@https://state.example`;
  const AUTHORITY_DOC = "https://state.example/.well-known/coa-issuer.json";
  const lot = (
    extra: Record<string, unknown> = {},
    parties?: { chainId: number; registry: string; issuerId: number }[],
  ) => {
    const { w, bundle, stateMd, batchRef } = twoLabs();
    // The state vouches for a list of parties, and serves it.
    const { doc } = vouch(
      w,
      batchRef,
      parties ?? [
        { ...STATE, issuerId: 1 },
        { ...STATE, issuerId: LAB_B },
      ],
    );
    const e = env(w, {
      files: { "bundle.json": json(bundle) },
      urls: {
        [AUTHORITY_DOC]: stateMd,
        [`https://state.example/public/v1/lots/${batchRef}/parties`]: doc,
        ...extra,
      },
    });
    return { e, stateMd };
  };
  const result = (e: ReturnType<typeof env>) => JSON.parse(e.out.join("\n"));
  const check = (
    r: { core: { id: string; outcome: string }[]; extended: typeof r.core },
    id: string,
  ) => [...r.core, ...r.extended].find((c) => c.id === id)?.outcome;

  test("with the authority, the reference is checked and the history spans both labs", async () => {
    const { e } = lot();
    const code = await runCli(
      ["bundle.json", ...PIN, "--lot-authority", AUTHORITY, "--json"],
      e.io,
    );
    const r = result(e);
    expect(code).toBe(EXIT.VALID);
    expect(check(r, "batch.proof")).toBe("pass");
    expect(r.history.map((h: { issuerId?: number }) => h.issuerId)).toEqual([
      1,
      1,
      LAB_B,
      LAB_B,
      STATE.issuerId,
    ]);
  });

  test("the list of parties the authority vouches for: all on it, or one not", async () => {
    const all = lot();
    await runCli(["bundle.json", ...PIN, "--lot-authority", AUTHORITY, "--json"], all.e.io);
    expect(check(result(all.e), "batch.parties")).toBe("pass");
    const out = lot({}, [{ ...STATE, issuerId: 1 }]);
    const code = await runCli(
      ["bundle.json", ...PIN, "--lot-authority", AUTHORITY, "--json"],
      out.e.io,
    );
    expect(code).toBe(EXIT.VALID); // a warning, never the verdict
    expect(check(result(out.e), "batch.parties")).toBe("warn");
    const text = lot({}, [{ ...STATE, issuerId: 1 }]);
    await runCli(["bundle.json", ...PIN, "--lot-authority", AUTHORITY], text.e.io);
    expect(text.e.out.join("\n")).toContain(`issuer ${LAB_B} recorded under this lot`);
  });

  test("without it, the reference cannot be checked and there is no cross-lab history", async () => {
    const { e } = lot();
    await runCli(["bundle.json", ...PIN, "--json"], e.io);
    const r = result(e);
    expect(check(r, "batch.proof")).toBe("fail");
    expect(r.history).toBeUndefined();
  });

  test("an authority's host that serves a different document is not believed", async () => {
    const { e, stateMd } = lot();
    const forged = { ...stateMd, name: "Not The State" };
    const io: CliIO = {
      ...e.io,
      fetch: async (url) =>
        url === AUTHORITY_DOC
          ? { status: 200, bytes: json(forged) }
          : { status: 404, bytes: new Uint8Array() },
    };
    await runCli(["bundle.json", ...PIN, "--lot-authority", AUTHORITY, "--json"], io);
    const r = result(e);
    expect(check(r, "batch.proof")).toBe("fail");
    expect(r.history).toBeUndefined();
  });

  test("an authority's host that does not answer fails the check, not the program", async () => {
    const { e } = lot();
    const io: CliIO = { ...e.io, fetch: async () => ({ status: 503, bytes: new Uint8Array() }) };
    await runCli(["bundle.json", ...PIN, "--lot-authority", AUTHORITY, "--json"], io);
    expect(check(result(e), "batch.proof")).toBe("fail");
  });

  test("the flag is checked: its shape, and https unless --dev", async () => {
    const { e } = lot();
    const run = (a: string, ...more: string[]) =>
      runCli(["bundle.json", ...PIN, "--lot-authority", a, ...more], e.io);
    expect(await run("not-an-authority")).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3`)).toBe(USAGE_EXIT); // no host
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://state.example`)).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://state.example`, "--dev")).not.toBe(
      USAGE_EXIT,
    );
  });
});

describe("--regulator: the regulator's list of licensed labs (spec 14.1)", () => {
  const REGULATOR = `8453:0x${"11".repeat(20)}:3@https://state.example`;
  const LIST = "https://state.example/public/v1/licensed-labs";
  const setup = (licensed: number[], serve = true) => {
    const { w, bundle, stateMd } = twoLabs();
    const { doc } = license(
      w,
      licensed.map((issuerId) => ({ ...STATE, issuerId })),
    );
    const e = env(w, {
      files: { "bundle.json": json(bundle) },
      urls: {
        "https://state.example/.well-known/coa-issuer.json": stateMd,
        ...(serve ? { [LIST]: doc } : {}),
      },
    });
    return e;
  };
  const licensedCheck = (e: ReturnType<typeof env>) =>
    JSON.parse(e.out.join("\n")).extended.find((c: { id: string }) => c.id === "issuer.licensed");

  test("an issuer on the list passes; one that is not is a warning, never the verdict", async () => {
    const on = setup([1, LAB_B]);
    const code = await runCli(["bundle.json", ...PIN, "--regulator", REGULATOR, "--json"], on.io);
    expect(code).toBe(EXIT.VALID);
    expect(licensedCheck(on)?.outcome).toBe("pass");
    const off = setup([LAB_B]);
    expect(await runCli(["bundle.json", ...PIN, "--regulator", REGULATOR, "--json"], off.io)).toBe(
      EXIT.VALID,
    );
    expect(licensedCheck(off)?.outcome).toBe("warn");
  });

  test("a regulator that publishes no list is skipped; without the flag there is no check", async () => {
    const none = setup([1], false);
    await runCli(["bundle.json", ...PIN, "--regulator", REGULATOR, "--json"], none.io);
    expect(licensedCheck(none)?.outcome).toBe("skip");
    const bare = setup([1]);
    await runCli(["bundle.json", ...PIN, "--json"], bare.io);
    expect(licensedCheck(bare)).toBeUndefined();
  });

  test("the flag is checked: its shape, and https unless --dev", async () => {
    const e = setup([1]);
    const run = (a: string, ...more: string[]) =>
      runCli(["bundle.json", ...PIN, "--regulator", a, ...more], e.io);
    expect(await run("not-a-regulator")).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://state.example`)).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://state.example`, "--dev")).not.toBe(
      USAGE_EXIT,
    );
  });
});

describe("coa-verify report: the regulator's view (spec 14.1)", () => {
  const REGULATOR = `8453:0x${"11".repeat(20)}:3@https://state.example`;
  const LIST = "https://state.example/public/v1/licensed-labs";
  const setup = (licensed: number[], names?: Record<string, string>) => {
    const { w, bundle } = twoLabs();
    const { doc } = license(
      w,
      licensed.map((issuerId) => ({ ...STATE, issuerId })),
    );
    return env(w, {
      files: { "bundle.json": json(bundle), ...(names ? { "names.json": json(names) } : {}) },
      urls: { [LIST]: doc },
    });
  };
  const run = (e: ReturnType<typeof env>, ...more: string[]) =>
    runCli(
      [
        "report",
        ...PIN,
        "--regulator",
        REGULATOR,
        "--rpc",
        "http://a",
        "--rpc",
        "http://b",
        ...more,
      ],
      e.io,
    );

  test("reads each licensed lab's records from the chain and says what they show", async () => {
    const e = setup([1, LAB_B], { "1": "Lab One" });
    expect(await run(e, "--names", "names.json", "--json")).toBe(0);
    const r = JSON.parse(e.out.join("\n"));
    expect(r.type).toBe("network-report");
    expect(r.labs.map((l: { issuerId: number; name?: string }) => [l.issuerId, l.name])).toEqual([
      [1, "Lab One"],
      [LAB_B, undefined],
    ]);
    expect(r.labs[0].records).toMatchObject({ intakes: 1, coas: 1 });
    // The batch both labs recorded under, from the state's reference.
    expect(r.batches.atMoreThanOneLab).toBe(1);
  });

  test("as text, and as a page that has no script and escapes the names", async () => {
    const text = setup([1, LAB_B]);
    // January: November is over.
    text.io.now = () => Date.UTC(2027, 0, 5) / 1000;
    expect(await run(text)).toBe(0);
    const out = text.out.join("\n");
    expect(out).toContain("issuer 1");
    expect(out).toContain("at more than one lab: 1");
    expect(out).toContain("holds no result");
    // Both labs recorded COAs in a month that is over and no Statement: named, with the caveat.
    expect(out).toContain("COAs and no Statement of any kind in: 2026-11");
    expect(out).toContain("coa-verify transparency is the check");
    const page = setup([1, LAB_B], { "1": "<script>alert(1)</script>" });
    expect(await run(page, "--names", "names.json", "--html")).toBe(0);
    const html = page.out.join("\n");
    expect(html).toContain("<!doctype html>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&#60;script&#62;");
  });

  test("a list the regulator did not record is not read, and a missing list is an error", async () => {
    const forged = setup([1]);
    const io: CliIO = {
      ...forged.io,
      fetch: async (url) =>
        url === LIST
          ? {
              status: 200,
              bytes: json({
                ...licensedLabs(STATE, 1, [{ ...STATE, issuerId: 1 }]),
                labs: [{ ...STATE, issuerId: 77 }],
              }),
            }
          : { status: 404, bytes: new Uint8Array() },
    };
    expect(
      await runCli(
        [
          "report",
          ...PIN,
          "--regulator",
          REGULATOR,
          "--rpc",
          "http://a",
          "--rpc",
          "http://b",
          "--json",
        ],
        io,
      ),
    ).toBe(EXIT.INVALID);
    const none = setup([1]);
    const io2: CliIO = {
      ...none.io,
      fetch: async () => ({ status: 404, bytes: new Uint8Array() }),
    };
    expect(
      await runCli(
        ["report", ...PIN, "--regulator", REGULATOR, "--rpc", "http://a", "--rpc", "http://b"],
        io2,
      ),
    ).toBe(EXIT.ERROR);
  });

  test("the flags are checked: one regulator, dates as dates", async () => {
    const e = setup([1]);
    expect(await runCli(["report", ...PIN, "--rpc", "http://a", "--rpc", "http://b"], e.io)).toBe(
      USAGE_EXIT,
    );
    expect(await run(e, "--since", "yesterday")).toBe(USAGE_EXIT);
    expect(await run(e, "--since", "2026-11-01", "--until", "2027-01-01", "--json")).toBe(0);
  });
});

describe("--brand: a brand's acknowledgment of the COA (spec 14.2)", () => {
  const BRAND = `8453:0x${"11".repeat(20)}:3@https://brand.example`;
  const lab = { ...STATE, issuerId: 1 };
  const setup = (opts: { lot?: string; record?: boolean; serve?: boolean } = {}) => {
    const { w, bundle } = twoLabs();
    const ack = brandAck(
      STATE,
      1,
      { issuer: lab, recordHash: w.coaHash },
      opts.lot ?? "LOT-42",
      "Hemp Gummies 25mg",
    );
    if (opts.record !== false) acknowledge(w, ack);
    return env(w, {
      files: { "bundle.json": json(bundle) },
      urls: {
        ...(opts.serve === false
          ? {}
          : { [`https://brand.example/public/v1/acknowledgments/${w.coaHash}`]: ack }),
      },
    });
  };
  const brandCheck = (e: ReturnType<typeof env>) =>
    JSON.parse(e.out.join("\n")).extended.find((c: { id: string }) => c.id === "brand.ack");

  test("an acknowledgment the brand recorded: pass, with the lot and product; never the verdict", async () => {
    const e = setup();
    expect(await runCli(["bundle.json", ...PIN, "--brand", BRAND, "--json"], e.io)).toBe(
      EXIT.VALID,
    );
    expect(brandCheck(e)).toMatchObject({
      outcome: "pass",
      values: { acks: [{ brand: 3, lot: "LOT-42", product: "Hemp Gummies 25mg" }] },
    });
  });

  test("none served: skipped; one the brand did not record: fail; without the flag: no check", async () => {
    const none = setup({ serve: false });
    await runCli(["bundle.json", ...PIN, "--brand", BRAND, "--json"], none.io);
    expect(brandCheck(none)?.outcome).toBe("skip");
    const unrecorded = setup({ record: false });
    expect(await runCli(["bundle.json", ...PIN, "--brand", BRAND, "--json"], unrecorded.io)).toBe(
      EXIT.VALID,
    );
    expect(brandCheck(unrecorded)?.outcome).toBe("fail");
    const bare = setup();
    await runCli(["bundle.json", ...PIN, "--json"], bare.io);
    expect(brandCheck(bare)).toBeUndefined();
  });

  test("the flag is checked: its shape, and https unless --dev", async () => {
    const e = setup();
    const run = (a: string, ...more: string[]) =>
      runCli(["bundle.json", ...PIN, "--brand", a, ...more], e.io);
    expect(await run("not-a-brand")).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://brand.example`)).toBe(USAGE_EXIT);
    expect(await run(`8453:0x${"11".repeat(20)}:3@http://brand.example`, "--dev")).not.toBe(
      USAGE_EXIT,
    );
  });
});

describe("coa-verify console: the live regulator console (spec 14.1)", () => {
  const REGULATOR = `8453:0x${"11".repeat(20)}:3@https://state.example`;
  const LIST = "https://state.example/public/v1/licensed-labs";
  const PASSWORD = "correct horse battery";
  const setup = (served = true) => {
    const { w, bundle } = twoLabs();
    const { doc } = license(w, [
      { ...STATE, issuerId: 1 },
      { ...STATE, issuerId: LAB_B },
    ]);
    return env(w, { files: { "bundle.json": json(bundle) }, urls: served ? { [LIST]: doc } : {} });
  };
  const run = async (
    e: ReturnType<typeof env>,
    args: string[],
    vars: Record<string, string> = {},
  ) => {
    let listened: { host: string; port: number; handler: unknown } | undefined;
    e.io.env = vars;
    e.io.serve = async (handler, host, port) => {
      listened = { host, port, handler };
    };
    const code = await runCli(
      [
        "console",
        "--regulator",
        REGULATOR,
        ...PIN.slice(0, 0),
        "--rpc",
        "http://a",
        "--rpc",
        "http://b",
        ...args,
      ],
      e.io,
    );
    return { code, listened };
  };

  test("makes a hash of the password from the environment, and never from a flag", async () => {
    const e = setup();
    e.io.env = { COA_CONSOLE_PASSWORD: PASSWORD };
    expect(await runCli(["console", "--make-hash"], e.io)).toBe(0);
    expect(e.out[0]).toMatch(/^scrypt\$/);
    expect(e.out[0]).not.toContain(PASSWORD);
    const none = setup();
    none.io.env = {};
    expect(await runCli(["console", "--make-hash"], none.io)).toBe(USAGE_EXIT);
  });

  test("starts on the loopback address by default, after reading the chain once", async () => {
    const e = setup();
    const hash = await (await import("../src/console.ts")).hashPassword(PASSWORD);
    const { code, listened } = await run(e, [], { COA_CONSOLE_PASSWORD_HASH: hash });
    expect(code).toBe(0);
    expect(listened).toMatchObject({ host: "127.0.0.1", port: 8790 });
    expect(e.out.join("\n")).toContain("console listening on 127.0.0.1:8790");
  });

  test("refuses what would put a password on a network in the clear", async () => {
    const hash = await (await import("../src/console.ts")).hashPassword(PASSWORD);
    const vars = { COA_CONSOLE_PASSWORD_HASH: hash };
    expect((await run(setup(), ["--listen", "0.0.0.0:8790"], vars)).code).toBe(USAGE_EXIT);
    expect((await run(setup(), ["--listen", "0.0.0.0:8790", "--behind-tls"], vars)).code).toBe(0);
    expect((await run(setup(), ["--listen", "nonsense"], vars)).code).toBe(USAGE_EXIT);
    expect((await run(setup(), ["--refresh", "5"], vars)).code).toBe(USAGE_EXIT);
    expect((await run(setup(), [], {})).code).toBe(USAGE_EXIT); // no password hash
  });

  test("a chain or a list that cannot be read stops it at the start, not in a browser", async () => {
    const hash = await (await import("../src/console.ts")).hashPassword(PASSWORD);
    const e = setup(false);
    const { code, listened } = await run(e, [], { COA_CONSOLE_PASSWORD_HASH: hash });
    expect(code).toBe(EXIT.ERROR);
    expect(listened).toBeUndefined();
  });
});

describe("coa-verify transparency: a month's report against the chain (spec 14.3)", () => {
  const PERIOD = "2026-11";
  const base = BASE_URL;
  function setup(over: { drop?: boolean; record?: boolean; extra?: boolean } = {}) {
    const w = new World();
    const mine: TransparencyLeaf = { recordHash: w.coaHash, flags: outcomeFlags(w.coa) };
    const leaves = over.drop ? [] : [mine];
    if (over.extra) leaves.push({ ...mine, recordHash: "ee".repeat(32) });
    // A lab that leaves a COA out reports on no COAs at all here; so give it a different one to
    // commit to, as a lab hiding one would: another record's leaf.
    const committed = over.drop ? [{ ...mine, recordHash: "dd".repeat(32) }] : leaves;
    const report = transparencyReport(w.coa.issuer, PERIOD, committed);
    if (over.record !== false)
      w.record(transparencyReportHash(report), KIND.Statement, { at: ISSUED + 500 });
    const e = env(w, {
      urls: {
        [`${base}/public/v1/transparency/${PERIOD}`]: report,
        [`${base}/public/v1/transparency/${PERIOD}/leaves`]: {
          type: "transparency-leaves",
          v: 1,
          period: PERIOD,
          leaves: committed,
        },
      },
    });
    return { e };
  }
  const run = (e: ReturnType<typeof env>, ...more: string[]) =>
    runCli(["transparency", base, PERIOD, ...PIN, ...more], e.io);

  test("an honest report counts every COA the chain shows, and says so", async () => {
    const { e } = setup();
    expect(await run(e)).toBe(0);
    expect(e.out.join("\n")).toContain("counts all 1 COAs");
    const j = setup();
    expect(await run(j.e, "--json")).toBe(0);
    expect(JSON.parse(j.e.out.join("\n"))).toEqual({ period: PERIOD, coas: 1, problems: [] });
  });

  test("a COA the lab left out, a COA that is not on the chain, a report it did not record", async () => {
    const dropped = setup({ drop: true });
    expect(await run(dropped.e)).toBe(EXIT.INVALID);
    expect(dropped.e.out.join("\n")).toContain("is on the chain for 2026-11 and not in the report");
    const extra = setup({ extra: true });
    expect(await run(extra.e)).toBe(EXIT.INVALID);
    expect(extra.e.out.join("\n")).toContain("is not a COA the chain shows");
    const unrecorded = setup({ record: false });
    expect(await run(unrecorded.e)).toBe(EXIT.INVALID);
    expect(unrecorded.e.out.join("\n")).toContain("not one the lab recorded");
  });

  test("a month with no report, and the arguments", async () => {
    const { e } = setup();
    expect(await runCli(["transparency", base, "2026-10", ...PIN], e.io)).toBe(EXIT.NOT_FOUND);
    expect(await runCli(["transparency", base, "october", ...PIN], e.io)).toBe(USAGE_EXIT);
    expect(await runCli(["transparency", base, ...PIN], e.io)).toBe(USAGE_EXIT);
  });
});

describe("coa-verify issuer, against a local static server", () => {
  test("binding passes and the issuer's details are printed", async () => {
    const { e, base, server } = await servedWorld();
    try {
      const code = await runCli(
        ["issuer", base, "--rpc", "http://a", "--rpc", "http://b", "--dev"],
        e.io,
      );
      expect(code).toBe(0);
      const text = e.out.join("\n");
      expect(text).toMatch(/Binding: pass/);
      expect(text).toMatch(/Example Lab LLC/);
      expect(text).toMatch(/registry records: chain 8453/);
    } finally {
      server.close();
    }
  });

  test("without --dev a plain-HTTP host is refused", async () => {
    const { e, base, server } = await servedWorld();
    try {
      expect(await runCli(["issuer", base, "--rpc", "http://a", "--rpc", "http://b"], e.io)).toBe(
        EXIT.INVALID,
      );
      expect(e.out.join("\n")).toMatch(/development only/);
    } finally {
      server.close();
    }
  });

  test("a document that does not hash to the on-chain metadataHash is inconsistent", async () => {
    const { w, e, base, server, setDoc } = await servedWorld();
    try {
      setDoc({ ...clone(w.metadata), name: "Someone Else" });
      expect(
        await runCli(["issuer", base, "--rpc", "http://a", "--rpc", "http://b", "--dev"], e.io),
      ).toBe(EXIT.INVALID);
      expect(e.out.join("\n")).toMatch(/metadataHash/);
    } finally {
      server.close();
    }
  });

  test("a host that does not answer is ERROR", async () => {
    const { e, base, server } = await servedWorld();
    server.close();
    expect(
      await runCli(["issuer", base, "--rpc", "http://a", "--rpc", "http://b", "--dev"], e.io),
    ).toBe(EXIT.ERROR);
  });

  test("a link resolved from its domain, with no pinning, verifies end to end", async () => {
    const { w, e, base, server } = await servedWorld();
    try {
      const code = await runCli(
        [`${base}/v/${w.coa.coaId}`, "--rpc", "http://a", "--rpc", "http://b", "--dev"],
        e.io,
      );
      expect(e.out.join("\n")).toMatch(/pass {2}issuer\.binding/);
      expect(code).toBe(EXIT.VALID);
    } finally {
      server.close();
    }
  });
});

describe("coa-verify audit (spec 9.5, S7)", () => {
  /** A package as a zip, the World it was made in, and its raw-data leaf's files as listed. */
  function audit() {
    const pkg = auditPackage();
    const zip = zipSync(Object.fromEntries(pkg.files));
    const rawFiles = pkg.proofs[0]?.leaf.manifest as {
      path: string;
      size: number;
      sha256: string;
    }[];
    return { ...pkg, zip, rawFiles };
  }

  test("a zip: every part checked against the chain, VALID", async () => {
    const a = audit();
    const e = env(a.w, { files: { "package.zip": a.zip } });
    expect(await runCli(["audit", "package.zip", ...PIN], e.io)).toBe(EXIT.VALID);
    const text = e.out.join("\n");
    expect(text).toMatch(/^VALID: Every record, proof, and log entry checks against the chain/);
    expect(text).toMatch(/pass {2}manifest\.json/);
    expect(text).toMatch(new RegExp(`pass  ${a.rec.coaId}  VALID`));
    expect(text).toMatch(/pass {2}entries 1 to 6 {2}unchanged since its checkpoint was recorded/);
    expect(text).toMatch(/existed by 2026-11-09T14:50:00Z/);
  });

  test("a folder, and --json without the proofs", async () => {
    const a = audit();
    const files: Record<string, Uint8Array> = {};
    for (const [path, bytes] of a.files) files[joinPath("pkg", path)] = bytes;
    const e = env(a.w, { files });
    e.io.listFiles = async (dir) => (dir === "pkg" ? [...a.files.keys()] : []);
    expect(await runCli(["audit", "pkg", "--json", ...PIN], e.io)).toBe(EXIT.VALID);
    const r = JSON.parse(e.out.join("\n"));
    expect(r.verdict).toBe("VALID");
    expect(r.evidence).toHaveLength(2);
    expect(r.evidence[0]).not.toHaveProperty("proof");
  });

  test("--files: the raw data matches, or each changed or missing file is named at its leaf", async () => {
    const a = audit();
    const e = env(a.w, { files: { "package.zip": a.zip } });
    const disk = new Map(
      a.rawFiles.map((f) => [joinPath("raw", f.path), { size: f.size, sha256: f.sha256 }]),
    );
    e.io.hashFile = async (p) => disk.get(p);
    expect(await runCli(["audit", "package.zip", "--files", "raw", ...PIN], e.io)).toBe(EXIT.VALID);
    expect(e.out.join("\n")).toMatch(/all 2 file\(s\) match/);

    const first = a.rawFiles[0] as { path: string; size: number };
    const second = a.rawFiles[1] as { path: string };
    disk.set(joinPath("raw", first.path), { size: first.size, sha256: "f".repeat(64) });
    disk.delete(joinPath("raw", second.path));
    const e2 = env(a.w, { files: { "package.zip": a.zip } });
    e2.io.hashFile = async (p) => disk.get(p);
    expect(await runCli(["audit", "package.zip", "--files", "raw", ...PIN], e2.io)).toBe(
      EXIT.INVALID,
    );
    const text = e2.out.join("\n");
    expect(text).toMatch(/^INVALID/);
    expect(text).toContain(`${a.rawFiles[0]?.path}: content differs`);
    expect(text).toContain(`${a.rawFiles[1]?.path}: missing`);
    expect(text).toMatch(new RegExp(`FAIL  ${a.raw.slice(0, 12)}`));
  });

  test("a changed package is INVALID, a broken zip is ERROR, and no package is a usage error", async () => {
    const a = audit();
    const changed = new Map(a.files);
    changed.set("issuer.json", new TextEncoder().encode("{}"));
    const e = env(a.w, { files: { "package.zip": zipSync(Object.fromEntries(changed)) } });
    expect(await runCli(["audit", "package.zip", ...PIN], e.io)).toBe(EXIT.INVALID);
    expect(e.out.join("\n")).toMatch(
      /FAIL {2}manifest\.json {2}issuer\.json: its SHA-256 does not match/,
    );

    const broken = env(a.w, { files: { "package.zip": new TextEncoder().encode("not a zip") } });
    expect(await runCli(["audit", "package.zip", ...PIN], broken.io)).toBe(EXIT.ERROR);
    expect(broken.out.join("\n")).toMatch(/is not a zip/);

    expect(await runCli(["audit", ...PIN], env(a.w).io)).toBe(USAGE_EXIT);
  });
});

describe("coa-verify replay (spec 8.5, 8.7)", () => {
  /** The sealer the fixture metadata names: chain 1, registry 0x22..., issuer 7. */
  const SEALER = { chainId: 1, registry: `0x${"22".repeat(20)}`, issuerId: 7 };
  const PINNED = ["--chain", "8453", "--registry", `0x${"11".repeat(20)}`, "--issuer", "1"];

  /** A lab's seals, published at its site and mirrored in a folder; the seal chain holds them. */
  function replayEnv(change?: (seals: ReturnType<typeof sealedLab>["seals"]) => void) {
    const { w, seals } = sealedLab();
    const held = seals.map((s) => s.sealHash);
    change?.(seals);
    const files: Record<string, Uint8Array> = { "bundle.json": json(w.bundle()) };
    for (const s of seals) files[joinPath("mirror", `${s.sealHash}.json`)] = json(s);
    const urls: Record<string, unknown> = {
      "https://verify.examplelab.com/.well-known/coa-issuer.json": w.metadata,
      "https://verify.examplelab.com/public/v1/seals": {
        seals: seals.map((s) => ({ sealHash: s.sealHash, seal: s.seal })),
      },
    };
    for (const s of seals) urls[`https://verify.examplelab.com/public/v1/seals/${s.sealHash}`] = s;
    const e = env(w, { files, urls });
    e.io.listFiles = async (dir) => {
      if (dir !== "mirror") throw new Error(`ENOENT ${dir}`);
      return seals.map((s) => `${s.sealHash}.json`);
    };
    // The seal chain, and nothing else: a replay must never ask for the records chain.
    e.io.chain = (endpoints) => {
      e.endpointsSeen.push(endpoints);
      return sealChain(held, SEALER);
    };
    return { ...e, w, seals };
  }

  test("from the lab's site: the sealers its metadata names, the COA VALID, the records chain never read", async () => {
    const e = replayEnv();
    const code = await runCli(
      ["replay", "https://verify.examplelab.com", "bundle.json", "--seal-rpc", "http://eth"],
      e.io,
    );
    const text = e.out.join("\n");
    expect(code).toBe(EXIT.VALID);
    expect(text).toMatch(/^Seals: every one checks/);
    expect(text).toContain("the records chain was not read");
    expect(text).toContain("Chain of seals: complete");
    expect(text).toMatch(/VALID: Authentic and current/);
    expect(e.endpointsSeen).toEqual([{ 1: ["http://eth"] }]);
  });

  test("from a mirrored folder, the issuer and sealer pinned, as JSON", async () => {
    const e = replayEnv();
    const code = await runCli(
      [
        "replay",
        "mirror",
        "bundle.json",
        "--seal-rpc",
        "http://eth",
        "--sealer",
        `1:${SEALER.registry}:7`,
        "--json",
        ...PINNED,
      ],
      e.io,
    );
    expect(code).toBe(EXIT.VALID);
    const r = JSON.parse(e.out.join("\n"));
    expect(r).toMatchObject({ ok: true, events: 5, chainProblems: [] });
    expect(r.bundles).toMatchObject([{ path: "bundle.json", verdict: "VALID" }]);
    expect(r).not.toHaveProperty("chain");
    expect(e.endpointsSeen).toEqual([{ 1: ["http://eth"] }]);
  });

  test("a changed leaf list: INVALID, at that seal", async () => {
    const e = replayEnv((seals) => {
      const logs = seals[0]?.logs as { data: string }[];
      (logs[0] as { data: string }).data += "00";
    });
    const code = await runCli(
      ["replay", "https://verify.examplelab.com", "--seal-rpc", "http://eth"],
      e.io,
    );
    expect(code).toBe(EXIT.INVALID);
    const text = e.out.join("\n");
    expect(text).toMatch(/^INVALID: the seals do not check/);
    expect(text).toContain("the leaf list: root does not match");
  });

  test("no records chain, a seal chain, and a sealer to trust are required", async () => {
    const e = replayEnv();
    expect(
      await runCli(
        [
          "replay",
          "https://verify.examplelab.com",
          "--seal-rpc",
          "http://eth",
          "--rpc",
          "http://base",
        ],
        e.io,
      ),
    ).toBe(USAGE_EXIT);
    expect(e.err.join("\n")).toContain("a replay reads no records chain");
    expect(await runCli(["replay", "https://verify.examplelab.com"], e.io)).toBe(USAGE_EXIT);
    // A folder alone names no sealer: one must be given.
    expect(await runCli(["replay", "mirror", "--seal-rpc", "http://eth", ...PINNED], e.io)).toBe(
      USAGE_EXIT,
    );
    expect(e.err.join("\n")).toContain("which sealer do you trust?");
  });
});

describe("a lab that moved to another chain (spec 8.7)", () => {
  /** coa-verify against a lab whose records are on two registries (6.5). */
  function moved(withSite: boolean) {
    const m = new Moved();
    const seen: Record<number, string[]>[] = [];
    const files: Record<string, Uint8Array> = {
      "old.json": json(m.bundle(m.w.coa, OLD)),
      "coa.pdf": m.w.file,
    };
    const site = `${BASE_URL}/.well-known/coa-issuer.json`;
    const io: CliIO = {
      out: () => {},
      err: () => {},
      readFile: async (p) => {
        const f = files[p];
        if (f === undefined) throw new Error(`ENOENT ${p}`);
        return f;
      },
      fetch: async (url): Promise<FetchResponse> =>
        withSite && url === site
          ? { status: 200, bytes: json(m.metadata) }
          : { status: 404, bytes: new Uint8Array() },
      chain: (endpoints) => {
        seen.push(endpoints);
        return m.deps().chain;
      },
      now: () => m.w.now,
    };
    return { io, seen };
  }
  const PIN_NEW = [
    "--chain",
    String(NEW.chainId),
    "--registry",
    NEW.registry,
    "--issuer",
    String(NEW.issuerId),
    "--rpc",
    "http://a",
    "--rpc",
    "http://b",
    "--rpc",
    "8453=http://c",
    "--rpc",
    "8453=http://d",
  ];

  test("--rpc <chain>=<url> names another chain's endpoints; an old COA verifies under the new registry", async () => {
    const { io, seen } = moved(false);
    expect(await runCli(["old.json", ...PIN_NEW], io)).toBe(EXIT.VALID);
    expect(seen[0]).toEqual({
      [NEW.chainId]: ["http://a", "http://b"],
      8453: ["http://c", "http://d"],
    });
  });

  test("a file alone is looked for on the lab's linked registries when its metadata is verified", async () => {
    expect(await runCli(["coa.pdf", ...PIN_NEW], moved(false).io)).toBe(EXIT.NOT_FOUND);
    const { io } = moved(true);
    expect(await runCli(["coa.pdf", ...PIN_NEW, "--base-url", BASE_URL], io)).toBe(EXIT.VALID);
  });
});

describe("coa-verify journey", () => {
  const link = (host: string, id: string) => `https://${host}/v/${id}`;
  const ID1 = "0123456789ABCDEFGHJKMNPQRS".slice(0, 26);

  async function run(args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIO = {
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      readFile: async () => new Uint8Array(),
      fetch: async () => {
        throw new Error("journey reads no host");
      },
    };
    return {
      code: await runCli(["journey", ...args], io),
      out: out.join("\n"),
      err: err.join("\n"),
    };
  }

  test("one step per link, in order, in the file the verifier's /journey page reads", async () => {
    const r = await run([
      link("Gin.Example", ID1),
      link("mill.example", ID1.toLowerCase()),
      "--tag",
      "bale-0007",
    ]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual({
      type: "bale-journey",
      v: 1,
      steps: [
        { base: "https://gin.example", coaId: ID1, tag: "bale-0007" },
        { base: "https://mill.example", coaId: ID1, tag: "bale-0007" },
      ],
    });
  });

  test("a leaf fingerprint instead of a tag; a base path is kept", async () => {
    const leaf = "ab".repeat(32);
    const r = await run([`https://lab.example/coa/v/${ID1}`, "--leaf", leaf.toUpperCase()]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).steps).toEqual([
      { base: "https://lab.example/coa", coaId: ID1, leaf },
    ]);
  });

  test("refuses what the page would not read: no bale, no link, a bad link, plain http, a bad leaf", async () => {
    for (const args of [
      [link("a.example", ID1)],
      ["--tag", "x"],
      ["https://a.example/not-a-link", "--tag", "x"],
      [`http://a.example/v/${ID1}`, "--tag", "x"],
      [link("a.example", ID1), "--leaf", "nothex"],
      [link("a.example", ID1), "--tag", ""],
    ]) {
      const r = await run(args);
      expect(r.code, args.join(" ")).toBe(USAGE_EXIT);
      expect(r.out).toBe("");
    }
  });

  test("http on this computer is allowed, for development", async () => {
    const r = await run([`http://localhost:8800/v/${ID1}`, "--tag", "x"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).steps[0].base).toBe("http://localhost:8800");
  });
});
