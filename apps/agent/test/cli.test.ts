// The coa-agent command line (spec 9.6; plan P9.3): usage errors exit 2 before anything is sent,
// the key comes from the environment or a file and never from an option, one pass or a watch that
// stops cleanly, and exit 1 when something was refused.
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { coaDraft, pdf } from "../../api/test/helpers.ts";
import { type Io, main } from "../src/cli.ts";
import { age, BASE, type Lab, lab, tempDir } from "./helpers.ts";

function io(l: Lab | undefined, env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const stop = new AbortController();
  const o: Io & { stop: AbortController } = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env,
    backoffMs: 0,
    signal: stop.signal,
    stop,
    ...(l ? { fetch: l.fetch, now: l.now } : {}),
  };
  return { o, out, err };
}

describe("usage", () => {
  test("version and help", async () => {
    const a = io(undefined);
    expect(await main(["--version"], a.o)).toBe(0);
    expect(a.out).toEqual(["dev"]);
    const b = io(undefined);
    expect(await main(["--help"], b.o)).toBe(0);
    expect(b.out[0]).toContain("coa-agent watch-coas <dir>");
    expect(await main([], io(undefined).o)).toBe(2);
  });

  test("mistakes exit 2 and say what is wrong", async () => {
    const dir = tempDir("usage");
    const env = { COA_AGENT_API: BASE, COA_AGENT_KEY: "k" };
    const cases: [string[], Record<string, string>, RegExp][] = [
      [["publish", dir], env, /unknown command publish/],
      [["notarize"], env, /notarize needs a folder/],
      [["notarize", join(dir, "nope")], env, /is not a folder/],
      [["notarize", dir, "--key", "secret"], env, /Unknown option '--key'/],
      [["notarize", dir, "--kind", "audit-log"], env, /--kind is one of raw-data/],
      [["notarize", dir, "--once"], env, /--once is for watch-coas/],
      [["watch-coas", dir, "--watch"], env, /--watch is for notarize/],
      [["notarize", dir, "--settle", "soon"], env, /--settle takes a number of seconds/],
      [["notarize", dir], { COA_AGENT_KEY: "k" }, /say where the API is/],
      [["notarize", dir], { COA_AGENT_API: BASE }, /no API key/],
      [["notarize", dir, "--key-file", join(dir, "missing")], env, /cannot read the key file/],
      [
        ["notarize", dir],
        { ...env, COA_AGENT_API: "http://api.lab.example" },
        /must be https:\/\//,
      ],
      [["notarize", dir, "--api", "lab.example"], env, /is not a URL/],
      [["notarize", dir, "--sample-ids", "(L[0-9]{6}"], env, /--sample-ids is not a regular/],
      [["notarize", dir, "--sample-ids", "L?"], env, /--sample-ids matches nothing at all/],
      [["watch-coas", dir, "--sample-ids", "L[0-9]+"], env, /--sample-ids is for notarize/],
    ];
    for (const [argv, e, said] of cases) {
      const r = io(undefined, e);
      expect(await main(argv, r.o), argv.join(" ")).toBe(2);
      expect(r.err[0], argv.join(" ")).toMatch(said);
    }
  });
});

describe("running", () => {
  test("plain http only to this computer, where pnpm present runs the API", async () => {
    const dir = tempDir("local");
    for (const api of ["http://localhost:8801", "http://127.0.0.1:8801", "http://[::1]:8801"]) {
      const r = io(undefined, { COA_AGENT_API: api, COA_AGENT_KEY: "k" });
      // Past the address check: it fails later, reaching nothing, not as a usage error.
      const offline = async (): Promise<Response> => {
        throw new Error("offline");
      };
      await main(["notarize", dir, "--settle", "0"], { ...r.o, fetch: offline });
      expect(r.err.join(" "), api).not.toMatch(/must be https/);
    }
  });

  test("watch-coas --once with the key in a file", async () => {
    const l = await lab();
    const key = await l.key(["coa:write"]);
    const inbox = tempDir("cli-inbox");
    const keyFile = join(tempDir("cli-key"), "agent.key");
    await writeFile(keyFile, `${key}\n`);
    await writeFile(join(inbox, "R-1.pdf"), pdf("cli"));
    await writeFile(join(inbox, "R-1.json"), JSON.stringify({ draft: coaDraft() }));
    await age(inbox, l.now() - 60_000);
    const r = io(l, { COA_AGENT_API: BASE });
    expect(await main(["watch-coas", inbox, "--once", "--key-file", keyFile], r.o)).toBe(0);
    expect(r.out.some((s) => s.includes("uploaded as a draft COA"))).toBe(true);
    expect(readdirSync(join(inbox, "processed"))).toHaveLength(3);
  });

  test("notarize --watch keeps its state under LOCALAPPDATA and stops after the pass in progress", async () => {
    const l = await lab();
    const key = await l.key(["evidence:write"]);
    const data = tempDir("cli-data");
    const local = tempDir("cli-local");
    await mkdir(join(data, "run-1"));
    await writeFile(join(data, "run-1", "data.raw"), "abc");
    await age(data, l.now() - 20 * 60_000);
    const r = io(l, { COA_AGENT_API: BASE, COA_AGENT_KEY: key, LOCALAPPDATA: local });
    let passes = 0;
    r.o.sleep = async () => {
      passes++;
      r.o.stop.abort();
    };
    expect(await main(["notarize", data, "--watch", "--instrument", "LC-7"], r.o)).toBe(0);
    expect(passes).toBe(1);
    expect(r.out.some((s) => s.includes("notarized"))).toBe(true);
    const [stateDir] = readdirSync(join(local, "coa-agent"));
    expect(stateDir).toMatch(/^notarize-[0-9a-f]{16}$/);
    expect(existsSync(join(local, "coa-agent", stateDir as string, "state.json"))).toBe(true);
  });

  test("one pass exits 1 when the API refused something", async () => {
    const l = await lab();
    const key = await l.key(["read"]);
    const data = tempDir("cli-refused");
    await writeFile(join(data, "file.raw"), "abc");
    await age(data, l.now() - 20 * 60_000);
    const r = io(l, { COA_AGENT_API: BASE, COA_AGENT_KEY: key });
    expect(await main(["notarize", data, "--state-dir", tempDir("cli-state")], r.o)).toBe(1);
    expect(r.out.some((s) => s.includes("the API refused the manifest"))).toBe(true);
  });
});
