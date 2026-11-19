// The qualification run's parts (plan P10.6) that need no lab: the staff session's sign-in and its
// retry with a fresh second factor, the test PDF, the command line's rules, and the report. The run
// itself is tested against a whole lab in tests/e2e/qualify.test.ts.
import { describe, expect, test } from "vitest";
import { type Io, main } from "../src/cli.ts";
import { textPdf } from "../src/qualify/pdf.ts";
import { type QualificationReport, STEPS } from "../src/qualify/qualify.ts";
import { reportMarkdown } from "../src/qualify/report.ts";
import { StaffSession } from "../src/qualify/session.ts";

type Seen = { method: string; path: string; headers: Record<string, string>; body: string };

/** An API that answers from a script, recording what it was sent. */
function fakeApi(
  answer: (s: Seen, n: number) => { status: number; json?: unknown; cookie?: string },
) {
  const seen: Seen[] = [];
  const f = async (url: string | URL | Request, init?: RequestInit) => {
    const s: Seen = {
      method: init?.method ?? "GET",
      path: new URL(String(url)).pathname,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? init.body : "",
    };
    seen.push(s);
    const a = answer(s, seen.length);
    const headers = new Headers({ "content-type": "application/json" });
    if (a.cookie) headers.append("set-cookie", `vcoa_session=${a.cookie}; Path=/; HttpOnly`);
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status, headers });
  };
  return { fetch: f as typeof fetch, seen };
}

describe("the staff session", () => {
  test("signs in with a password and a code, and keeps the token the second factor gives", async () => {
    const codes = ["111111"];
    const api = fakeApi((s) => {
      if (s.path === "/api/v1/auth/login")
        return { status: 200, json: { secondFactor: "required" }, cookie: "half" };
      if (s.path === "/api/v1/auth/second-factor")
        return { status: 200, json: { ok: true }, cookie: "full" };
      return { status: 200, json: { ok: true } };
    });
    const s = new StaffSession({
      base: "https://console.lab.example/",
      code: async () => codes.shift() as string,
      fetch: api.fetch,
    });
    await s.signIn("lab", "qa@lab.example", "pw");
    await s.call("POST", "/api/v1/coas/reserve");
    const [login, factor, reserve] = api.seen;
    expect(login?.headers["cookie"]).toBeUndefined();
    expect(JSON.parse(factor?.body ?? "")).toEqual({ code: "111111" });
    expect(factor?.headers["cookie"]).toBe("vcoa_session=half");
    // The token replaced at the second factor; the console's header on every change.
    expect(reserve?.headers["cookie"]).toBe("vcoa_session=full");
    expect(reserve?.headers["x-vcoa-csrf"]).toBe("1");
  });

  test("an action that needs a fresh second factor gets a new code and goes once more", async () => {
    let approvals = 0;
    const api = fakeApi((s) => {
      if (s.path.endsWith("/approve")) {
        approvals++;
        return approvals === 1
          ? { status: 401, json: { title: "Step-up required", stepUp: true } }
          : { status: 200, json: { state: "approved" } };
      }
      return { status: 200, json: { ok: true }, cookie: "fresh" };
    });
    let asked = 0;
    const s = new StaffSession({
      base: "https://console.lab.example",
      code: async () => String(++asked),
      fetch: api.fetch,
    });
    expect((await s.call("POST", "/api/v1/coas/X/approve", {})).json).toEqual({
      state: "approved",
    });
    expect(asked).toBe(1);
    expect(s.stepUps).toBe(1);
    expect(api.seen.map((x) => x.path)).toEqual([
      "/api/v1/coas/X/approve",
      "/api/v1/auth/second-factor",
      "/api/v1/coas/X/approve",
    ]);
  });

  test("a refusal says what was refused and why; a user with no second factor is told to set one up", async () => {
    const refused = fakeApi(() => ({
      status: 403,
      json: { title: "Forbidden", detail: "requires audit" },
    }));
    const s = new StaffSession({
      base: "https://c.example",
      code: async () => "",
      fetch: refused.fetch,
    });
    await expect(s.call("GET", "/api/v1/audit")).rejects.toThrow(
      "GET /api/v1/audit: HTTP 403 (Forbidden: requires audit)",
    );
    const enrol = fakeApi(() => ({ status: 200, json: { secondFactor: "enrol" } }));
    const t = new StaffSession({
      base: "https://c.example",
      code: async () => "",
      fetch: enrol.fetch,
    });
    await expect(t.signIn("lab", "a@b.example", "pw")).rejects.toThrow(/set one up/);
  });
});

describe("the test PDF", () => {
  test("is a PDF whose cross-reference table points at each object", () => {
    const bytes = textPdf(["QUALIFICATION RUN", "Lab (fictional) \\ Ñandú", "Line three"]);
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => {
      expect(text.slice(o).startsWith(`${i + 1} 0 obj\n`)).toBe(true);
    });
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
    // Parentheses and backslashes escaped; what the standard font cannot draw shown as ?.
    expect(text).toContain("(Lab \\(fictional\\) \\\\ ?and?) Tj");
    // The stream's length is its length in bytes.
    const m = /<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(text);
    expect(Number(m?.[1])).toBe(m?.[2]?.length);
  });
});

describe("coa-agent qualify on the command line", () => {
  const io = (env: Record<string, string> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const o: Io = { out: (s) => out.push(s), err: (s) => err.push(s), env };
    return { o, out, err };
  };

  test("is in the help", async () => {
    const a = io();
    expect(await main(["--help"], a.o)).toBe(0);
    expect(a.out[0]).toContain("coa-agent qualify --api <url>");
  });

  test("mistakes exit 2 before anything is sent", async () => {
    const cases: [string[], RegExp][] = [
      [["qualify", "--organization", "lab", "--email", "a@b.example"], /--api/],
      [["qualify", "--api", "https://c.example", "--email", "a@b.example"], /--organization/],
      [["qualify", "--api", "https://c.example", "--organization", "lab"], /--email/],
      [["qualify", "--api", "http://c.example", "--organization", "lab", "--email", "a"], /https/],
      [["qualify", "somewhere", "--api", "https://c.example"], /unexpected somewhere/],
      [["qualify", "--api", "https://c.example", "--watch"], /--watch is not for qualify/],
      [["notarize", ".", "--email", "a@b.example"], /--email is for qualify/],
    ];
    for (const [argv, why] of cases) {
      const a = io();
      expect(await main(argv, a.o), argv.join(" ")).toBe(2);
      expect(a.err.join("\n")).toMatch(why);
    }
  });
});

describe("the report", () => {
  const report = (): QualificationReport => ({
    type: "qualification-report",
    v: 1,
    tool: "coa-agent 0.10.0",
    run: "QUAL-20261118-120000",
    startedAt: "2026-11-18T12:00:00Z",
    finishedAt: "2026-11-18T12:05:00Z",
    outcome: "fail",
    deployment: {
      api: "https://console.lab.example",
      organization: "lab",
      verifyBaseUrl: "https://verify.lab.example",
      rpc: ["https://a.example", "https://b.example"],
      rpcSource: "given",
    },
    operator: { email: "qa@lab.example" },
    records: [{ kind: "intake", id: "1V94S18GSBYYBW6E30Q3V2AFGD", role: "the test sample" }],
    steps: STEPS.map((s, i) => ({
      ...s,
      outcome: i === 0 ? "pass" : i === 1 ? "fail" : "not run",
      notes: i === 0 ? ["Signed in."] : [],
      warnings: [],
      ...(i === 1
        ? { error: "the issuer check did not pass" }
        : i > 1
          ? { error: "no session" }
          : {}),
    })),
  });

  test("says what failed, what did not run, and leaves room to review and approve", () => {
    const md = reportMarkdown(report(), { name: "r.json", sha256: "ab".repeat(32) });
    expect(md).toContain("Outcome: **FAIL**, 10 of 11 steps did not pass.");
    expect(md).toContain(`\`r.json\`, SHA-256 \`${"ab".repeat(32)}\``);
    expect(md).toContain(
      "### Q2 The lab's identity: FAIL\n\n- Failed: the issuer check did not pass",
    );
    expect(md).toContain("### Q3 Intake: NOT RUN\n\n- Not run: no session");
    expect(md).toContain("| Chain endpoints read | https://a.example, https://b.example (given) |");
    expect(md).toContain("| Approved for use by | | | |");
  });

  test("names every step and the requirements it gives evidence for", () => {
    const md = reportMarkdown(report(), { name: "r.json", sha256: "00".repeat(32) });
    for (const s of STEPS) {
      expect(md).toContain(`| ${s.id} ${s.title} |`);
      expect(md).toContain(`| ${s.requirements.join(", ")} |`);
    }
  });
});
