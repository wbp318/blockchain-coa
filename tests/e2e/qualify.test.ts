// The qualification run (plan P10.6; docs/validation/qualification.md) against a whole lab on this
// computer, run with node:test after the browser tests: every step passes, the report says what it
// checked, and the run leaves its test COA withdrawn. With VCOA_TEST_RESULTS set, as in CI, the
// report is written there for the validation pack, as the sample of what a lab's run produces.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { qualify } from "../../apps/agent/src/qualify/qualify.ts";
import { reportMarkdown } from "../../apps/agent/src/qualify/report.ts";
import { StaffSession } from "../../apps/agent/src/qualify/session.ts";
import { base32Decode, totpAt } from "../../apps/api/src/auth/totp.ts";
import { type Lab, startLab } from "./lab.ts";

const port = Number(process.env["E2E_QUALIFY_PORT"] ?? 18860);
const base = `http://localhost:${port}`;
const dist = fileURLToPath(new URL("../../apps/verifier/dist/", import.meta.url));
let lab: Lab | undefined;
before(async () => {
  lab = await startLab({ port, base, mode: "test" });
});
after(() => lab?.stop());

const control = async (path: string, method = "POST") =>
  (await fetch(`${base}${path}`, { method })).json();

/** The code an authenticator shows, by the lab's clock moved on a step, so none is reused. */
const code = async (secret: string) => {
  const { now } = (await control("/__e2e/clock?advance=30")) as { now: number };
  return totpAt(base32Decode(secret), now / 1000);
};

test("the qualification run passes on a whole lab and leaves its test COA withdrawn", async () => {
  const consoleBase = (lab as Lab).console;
  const { rpc } = (await control("/__e2e/scenarios", "GET")) as { rpc: string };
  // A member of staff with the roles the run needs, their second factor set up as on first sign-in.
  const u = (await control("/__e2e/user?roles=receiver,publisher,approver,auditor")) as {
    organization: string;
    email: string;
    password: string;
  };
  const enrol = new StaffSession({ base: consoleBase, code: async () => "" });
  assert.equal((await enrol.send("POST", "/api/v1/auth/login", u)).status, 200);
  const { secret } = (await enrol.send("POST", "/api/v1/auth/totp/enrol")).json as {
    secret: string;
  };
  const confirmed = await enrol.send("POST", "/api/v1/auth/second-factor", {
    code: await code(secret),
  });
  assert.equal(confirmed.status, 200);

  // The worker records what is queued, every second or so, as it would on its own.
  let running = true;
  const worker = (async () => {
    while (running) {
      await control("/__e2e/settle");
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();
  const lines: string[] = [];
  let report: Awaited<ReturnType<typeof qualify>>;
  try {
    report = await qualify(
      {
        api: consoleBase,
        organization: u.organization,
        email: u.email,
        password: u.password,
        rpc: [rpc],
        verifierHash: (
          JSON.parse(readFileSync(join(dist, "build.json"), "utf8")) as { hash: string }
        ).hash,
        name: "Quality Manager (test)",
        title: "QA",
        dev: true,
        recordTimeoutMs: 120_000,
      },
      { code: () => code(secret), log: (l) => lines.push(l) },
    );
  } finally {
    running = false;
    await worker;
  }

  const results = process.env["VCOA_TEST_RESULTS"];
  if (results) {
    mkdirSync(results, { recursive: true });
    const json = `${JSON.stringify(report, null, 2)}\n`;
    const sha256 = createHash("sha256").update(json).digest("hex");
    writeFileSync(join(results, "qualification.json"), json);
    writeFileSync(
      join(results, "qualification.md"),
      reportMarkdown(report, { name: "report.json", sha256 }),
    );
  }

  const failed = report.steps.filter((s) => s.outcome !== "pass");
  assert.deepEqual(
    failed.map((s) => `${s.id}: ${s.error}`),
    [],
    lines.join("\n"),
  );
  assert.equal(report.outcome, "pass");
  assert.deepEqual(
    report.steps.map((s) => s.id),
    ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10", "Q11"],
  );
  // What it made: an intake, the test COA, and its correction, which it withdrew.
  assert.deepEqual(
    report.records.map((r) => [r.kind, r.state === "finalized" ? "recorded" : r.state]),
    [
      ["intake", "recorded"],
      ["coa", "superseded"],
      ["coa", "revoked"],
    ],
  );
  assert.equal(report.deployment.verifierBuildHash, report.deployment.releaseVerifierHash);
  const md = reportMarkdown(report, { name: "x.json", sha256: "0".repeat(64) });
  assert.match(md, /Outcome: \*\*PASS\*\*/);
  assert.match(md, /\| Approved for use by \| \| \| \|/);
});
