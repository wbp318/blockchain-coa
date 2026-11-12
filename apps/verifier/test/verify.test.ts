// Verification in the browser (plan P5.2, P5.4) gives the protocol vectors' verdicts, reports the
// verdict before the extended checks, and never sends a dropped file anywhere.
import { describe, expect, test, vi } from "vitest";
import {
  browserEnv,
  type Progress,
  recordedFile,
  verifyBundle,
  verifyFile,
  verifyLink,
} from "../src/verify.ts";
import { BASE, envFor, hex, vectors } from "./vectors.ts";

async function run(kind: "link" | "file", v: (typeof vectors)[number], apiDown = false) {
  const { env, fetched } = envFor(v, { apiDown });
  const steps: Progress[] = [];
  if (kind === "link") await verifyLink(v.input.id as string, env, (p) => steps.push(p));
  else await verifyFile(hex(v.input.fileHex as string), env, (p) => steps.push(p));
  const last = steps.at(-1) as Progress;
  return { steps, last, fetched, verdict: (last.full ?? last.core)?.verdict };
}

describe("the protocol's verdict vectors, in the browser", () => {
  for (const v of vectors.filter((x) => x.input.mode === "link")) {
    test(`link: ${v.name} is ${v.expected.verdict}`, async () => {
      const r = await run("link", v);
      expect(r.verdict).toBe(v.expected.verdict);
    });
  }
  for (const v of vectors.filter((x) => x.input.mode === "file")) {
    test(`file: ${v.name} is ${v.expected.verdict}`, async () => {
      const r = await run("file", v);
      expect(r.verdict).toBe(v.expected.verdict);
    });
  }
});

describe("progress", () => {
  test("the verdict is reported before the extended checks finish", async () => {
    const v = vectors.find((x) => x.name === "VALID");
    const r = await run("link", v as (typeof vectors)[number]);
    const firstVerdict = r.steps.findIndex((s) => s.core !== undefined);
    const firstFull = r.steps.findIndex((s) => s.full !== undefined);
    expect(firstVerdict).toBeGreaterThan(-1);
    expect(firstVerdict).toBeLessThan(firstFull);
    expect(r.steps[firstVerdict]?.core?.verdict).toBe("VALID");
    expect(r.steps[firstVerdict]?.full).toBeUndefined();
  });

  test("the lab's server answering 404 or 410 is told apart from a failed check", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const { env } = envFor(v);
    const steps: Progress[] = [];
    await verifyLink("0ABCDEFGHJKMNPQRSTVWXYZ012", env, (p) => steps.push(p));
    expect(steps.at(-1)?.failure).toBe("notFound");
  });
});

describe("a dropped file", () => {
  test("checks against the chain with the lab's server switched off", async () => {
    const v = vectors.find((x) => x.name === "VALID-file-only") as (typeof vectors)[number];
    const r = await run("file", v, true);
    expect(r.verdict).toBe("VALID");
  });

  test("is never uploaded: no request carries a body, and only its hash's lookups leave", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const { env: replay } = envFor(v);
    const file = hex(vectors.find((x) => x.name === "VALID-file-only")?.input.fileHex as string);
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response("not here", { status: 404 });
    }) as typeof fetch;
    try {
      const env = {
        ...browserEnv({ ...replay.config, apiBase: BASE }),
        chain: replay.chain,
        now: replay.now,
      };
      await verifyFile(file, env, () => {});
    } finally {
      globalThis.fetch = real;
    }
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.init?.body, c.url).toBeUndefined();
      expect(c.init?.method ?? "GET").toBe("GET");
      expect(c.init?.credentials).toBe("omit");
      expect(c.init?.referrerPolicy).toBe("no-referrer");
    }
  });
});

describe("a saved proof bundle (plan P7.5)", () => {
  const bytesOf = (v: (typeof vectors)[number]) =>
    new TextEncoder().encode(JSON.stringify(v.input.bundle));

  // Each link vector's bundle, saved and dropped: the same verdict, except that a bundle a reader
  // supplies is never PENDING; unrecorded, it is INVALID (6.7).
  for (const v of vectors.filter((x) => x.input.mode === "link")) {
    const expected = v.expected.verdict === "PENDING" ? "INVALID" : v.expected.verdict;
    test(`saved from ${v.name}: ${expected}`, async () => {
      const { env } = envFor(v);
      const steps: Progress[] = [];
      await verifyBundle(bytesOf(v), undefined, env, (p) => steps.push(p));
      const last = steps.at(-1) as Progress;
      expect((last.full ?? last.core)?.verdict).toBe(expected);
    });
  }

  test("checks against the chain alone: its batch history, and nothing asked of the lab's API", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const { env, fetched } = envFor(v, { apiDown: true });
    const steps: Progress[] = [];
    await verifyBundle(bytesOf(v), undefined, env, (p) => steps.push(p));
    const last = steps.at(-1) as Progress;
    expect(last.full?.verdict).toBe("VALID");
    expect(last.full?.extended.find((c) => c.id === "batch.proof")?.outcome).toBe("pass");
    expect(last.full?.history?.length).toBeGreaterThan(0);
    expect(fetched.filter((u) => u.includes("/public/"))).toEqual([]);
  });

  test("with the COA's file: the file is checked against the bundle; another file fails", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const file = hex(vectors.find((x) => x.name === "VALID-file-only")?.input.fileHex as string);
    const verdictWith = async (f: Uint8Array) => {
      const steps: Progress[] = [];
      await verifyBundle(bytesOf(v), f, envFor(v).env, (p) => steps.push(p));
      const last = steps.at(-1) as Progress;
      return { verdict: (last.full ?? last.core)?.verdict, file: last.file };
    };
    expect(await verdictWith(file)).toEqual({ verdict: "VALID", file });
    expect((await verdictWith(new TextEncoder().encode("%PDF-1.7 other"))).verdict).toBe("INVALID");
  });

  test("what is not a bundle is INVALID, never an error of the page", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const steps: Progress[] = [];
    await verifyBundle(new TextEncoder().encode("not json"), undefined, envFor(v).env, (p) =>
      steps.push(p),
    );
    expect(steps.at(-1)?.core?.verdict).toBe("INVALID");
  });
});

describe("the document shown", () => {
  test("only the exact file on record: anything else is refused", async () => {
    const v = vectors.find((x) => x.name === "VALID") as (typeof vectors)[number];
    const fileVector = vectors.find(
      (x) => x.name === "VALID-file-only",
    ) as (typeof vectors)[number];
    const bundle = v.input.bundle as Parameters<typeof recordedFile>[1];
    const genuine = hex(fileVector.input.fileHex as string);
    const serve = (status: number, bytes: Uint8Array) => ({
      ...envFor(v).env,
      fetchBytes: async () => ({ status, bytes }),
    });
    expect(await recordedFile(serve(200, genuine), bundle)).toEqual({ bytes: genuine });
    const altered = genuine.slice();
    altered[0] = 0x20;
    expect(await recordedFile(serve(200, altered), bundle)).toEqual({ problem: "mismatch" });
    expect(await recordedFile(serve(404, new Uint8Array()), bundle)).toEqual({ problem: "noFile" });
  });
});
