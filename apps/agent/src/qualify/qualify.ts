// The qualification run (spec 13; plan P10.6): what a lab runs on its own deployment before first
// use, and after any release whose change log says so, to show that the system does there what
// its requirements say (docs/validation/qualification.md).
//
// It signs in as a member of staff, takes a test sample through intake, a COA, a correction, and a
// withdrawal, and checks each on the chain with coa-verify's own checks, reading the chain from the
// endpoints the lab chooses. It checks that the public verifier is the release's build, file by
// file, and builds and checks an audit package and the audit trail. Every record it makes has the
// purpose QA and calls itself a qualification run, and its COA is withdrawn at the end, even after
// a failure, so none is left that verifies as current. The result is a dated report.
import { createHash } from "node:crypto";
import { runCli } from "@vcoa/cli";
import { auditEntryHash, type JurisdictionProfile, PROFILES } from "@vcoa/core";
import { AGENT_VERSION } from "../version.ts";
import { textPdf } from "./pdf.ts";
import { type Answer, StaffSession } from "./session.ts";
import { STEPS, type StepInfo } from "./steps.ts";

export { STEPS, type StepInfo };

export type Outcome = "pass" | "fail" | "not run";

export interface StepResult extends StepInfo {
  outcome: Outcome;
  startedAt?: string;
  seconds?: number;
  notes: string[];
  warnings: string[];
  /** Why it failed, or why it did not run. */
  error?: string;
}

export interface RunRecord {
  kind: "intake" | "coa";
  id: string;
  recordHash?: string;
  /** Its state when the run ended. */
  state?: string;
  role: string;
}

export interface QualificationReport {
  type: "qualification-report";
  v: 1;
  tool: string;
  /** The run's own tag, in every record it made. */
  run: string;
  startedAt: string;
  finishedAt: string;
  outcome: "pass" | "fail";
  deployment: {
    api: string;
    organization: string;
    verifyBaseUrl?: string;
    profile?: string;
    retentionYears?: number;
    autoPublish?: boolean;
    chainId?: number;
    registry?: string;
    issuerId?: number;
    issuerName?: string;
    /** The records-chain endpoints the checks read, and where they came from. */
    rpc: string[];
    rpcSource: "given" | "the deployment's suggestions";
    verifierBuildHash?: string;
    releaseVerifierHash?: string;
  };
  operator: { email: string; userId?: string; roles?: string[]; name?: string; title?: string };
  records: RunRecord[];
  steps: StepResult[];
}

export interface QualifyOptions {
  /** The lab's console address; its API answers under /api/v1. */
  api: string;
  /** The organization ID used to sign in. */
  organization: string;
  email: string;
  password: string;
  /** Records-chain RPC endpoints for the checks, at least two from different providers. */
  rpc?: string[];
  /** The verifier build hash published with the release being qualified. */
  verifierHash?: string;
  /** The tracking jurisdiction, when neither the profile nor the lab's licences give one. */
  jurisdiction?: string;
  /** Who runs it, as printed on the test COA's approval line. */
  name?: string;
  title?: string;
  /** Development only: http://localhost hosts and a single RPC endpoint. */
  dev?: boolean;
  /** How long to wait for a record to reach the chain (default 10 minutes). */
  recordTimeoutMs?: number;
}

export interface QualifyIo {
  /** A second-factor code, asked for each time one is needed. */
  code: () => Promise<string>;
  /** Progress, a line at a time. */
  log: (line: string) => void;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const ROLES_NEEDED = ["receiver", "publisher", "approver", "auditor"];
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

class StepFailed extends Error {}
const must = (ok: boolean, why: string) => {
  if (!ok) throw new StepFailed(why);
};

// biome-ignore lint/suspicious/noExplicitAny: coa-verify's JSON is read field by field
type Json = any;

interface TestCoa {
  coaId: string;
  link: string;
  pdf: Uint8Array;
  number: string;
  recordHash?: string;
  recorded: boolean;
}

export async function qualify(o: QualifyOptions, io: QualifyIo): Promise<QualificationReport> {
  const now = io.now ?? Date.now;
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const doFetch = io.fetch ?? fetch;
  const timeout = o.recordTimeoutMs ?? 600_000;
  const started = now();
  const run = `QUAL-${iso(started).replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}`;
  const api = o.api.replace(/\/+$/, "");
  const session = new StaffSession({ base: api, code: io.code, fetch: doFetch });

  const report: QualificationReport = {
    type: "qualification-report",
    v: 1,
    tool: `coa-agent ${AGENT_VERSION}`,
    run,
    startedAt: iso(started),
    finishedAt: "",
    outcome: "fail",
    deployment: {
      api,
      organization: o.organization,
      rpc: [],
      rpcSource: o.rpc && o.rpc.length > 0 ? "given" : "the deployment's suggestions",
      ...(o.verifierHash ? { releaseVerifierHash: o.verifierHash.toLowerCase() } : {}),
    },
    operator: {
      email: o.email,
      ...(o.name ? { name: o.name } : {}),
      ...(o.title ? { title: o.title } : {}),
    },
    records: [],
    steps: STEPS.map((s) => ({ ...s, outcome: "not run", notes: [], warnings: [] })),
  };

  // What the steps learn and hand on.
  let userId: string | undefined;
  let profile: JurisdictionProfile = PROFILES["generic"] as JurisdictionProfile;
  let verifyBase: string | undefined;
  let reserved: { coaId: string; link: string } | undefined;
  let issuerDoc: Json;
  let rpcArgs: string[] = [];
  let intake:
    | { intakeId: string; labSampleId: string; tracking: Json; recordHash?: string }
    | undefined;
  let coa: TestCoa | undefined;
  let next: TestCoa | undefined;
  /** The run's actions, in order, as the audit log should show them. */
  const actions: { action: string; subject: string }[] = [];

  const step = async (
    id: string,
    needs: boolean,
    why: string,
    body: (s: StepResult) => Promise<void>,
  ) => {
    const s = report.steps.find((x) => x.id === id) as StepResult;
    if (!needs) {
      s.error = why;
      io.log(`${id} ${s.title}: not run (${why})`);
      return;
    }
    const t = now();
    s.startedAt = iso(t);
    io.log(`${id} ${s.title}...`);
    try {
      await body(s);
      s.outcome = "pass";
    } catch (e) {
      s.outcome = "fail";
      s.error = e instanceof Error ? e.message : String(e);
    }
    s.seconds = Math.round((now() - t) / 100) / 10;
    io.log(
      `${id} ${s.title}: ${s.outcome.toUpperCase()}${s.error ? ` (${s.error})` : ""}${s.warnings.map((w) => `\n  warning: ${w}`).join("")}`,
    );
  };
  const passed = (id: string) => report.steps.find((x) => x.id === id)?.outcome === "pass";

  /** coa-verify, run here with files held in memory. */
  const cli = async (args: string[], files: Record<string, Uint8Array> = {}) => {
    let out = "";
    let err = "";
    const exit = await runCli(args, {
      out: (t) => {
        out += t;
      },
      err: (t) => {
        err += t;
      },
      fetch: async (url) => {
        const r = await doFetch(url);
        return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
      },
      readFile: async (path) => {
        const f = files[path];
        if (f === undefined) throw new Error(`no file ${path}`);
        return f;
      },
    });
    let json: Json;
    try {
      json = JSON.parse(out);
    } catch {
      json = undefined;
    }
    return { exit, out, err, json };
  };
  const dev = o.dev ? ["--dev", "--single-rpc"] : [];
  const verifyLink = async (link: string) => {
    const r = await cli([link, ...rpcArgs, ...dev, "--json"]);
    if (r.json?.verdict === undefined)
      throw new StepFailed(`coa-verify gave no result: ${r.err || r.out}`);
    return r.json as Json;
  };
  /** Check outcomes that failed, and those that warn, as "id: detail". */
  const outcomes = (result: Json, outcome: string): string[] =>
    [...(result.core ?? []), ...(result.extended ?? [])]
      .filter((c: Json) => c.outcome === outcome)
      .map((c: Json) => `${c.id}${c.detail ? `: ${c.detail}` : ""}`);
  /** Polls until `done` gives a value, or fails after the record timeout. */
  const until = async <T>(what: string, done: () => Promise<T | undefined>, every = 1000) => {
    const end = now() + timeout;
    for (;;) {
      const v = await done();
      if (v !== undefined) return v;
      if (now() > end) throw new StepFailed(`${what}: not within ${timeout / 1000} s`);
      await sleep(every);
    }
  };
  const recorded = (path: string, label: string) =>
    until(`${label} recorded on the chain`, async () => {
      const r = (await session.call("GET", path)).json;
      if (r.state === "failed") throw new StepFailed(`${label} failed to record: ${r.error ?? ""}`);
      return ["recorded", "finalized", "superseded", "revoked"].includes(r.state) ? r : undefined;
    });
  const verdictWithin = (link: string, verdict: string) =>
    until(
      `the verdict ${verdict}`,
      async () => {
        const r = await verifyLink(link);
        return r.verdict === verdict ? r : undefined;
      },
      3000,
    );

  // ------------------------------------------------------------------ Q1 sign-in and access
  await step("Q1", true, "", async (s) => {
    const anon = await session.send("GET", "/api/v1/coas", undefined, { session: false });
    must(anon.status === 401, `with no session the API answered ${anon.status}, not 401`);
    s.notes.push("With no session, GET /api/v1/coas is refused (401).");
    const login = await session.send("POST", "/api/v1/auth/login", {
      organization: o.organization,
      email: o.email,
      password: o.password,
    });
    must(login.status === 200, `signing in: HTTP ${login.status} (${problem(login)})`);
    must(
      login.json?.secondFactor !== "enrol",
      "this user has not set up a second factor yet: sign in to the console once to set one up",
    );
    const half = await session.send("GET", "/api/v1/coas");
    must(half.status === 401, `before the second factor the API answered ${half.status}, not 401`);
    s.notes.push("After the password alone, the same request is refused (401).");
    await session.confirm();
    const me = (await session.call("GET", "/api/v1/auth/me")).json;
    userId = me.userId;
    report.operator.userId = me.userId;
    report.operator.roles = me.roles;
    actions.push({ action: "auth.login", subject: `user:${me.userId}` });
    actions.push({ action: "auth.second-factor", subject: `user:${me.userId}` });
    const missing = ROLES_NEEDED.filter((r) => !(me.roles as string[]).includes(r));
    must(missing.length === 0, `the user needs the role(s) ${missing.join(", ")} for this run`);
    s.notes.push(`Signed in with a second factor as ${me.email}, roles ${me.roles.join(", ")}.`);
    const csrf = await session.send("POST", "/api/v1/coas/reserve", undefined, { csrf: false });
    must(csrf.status === 403, `a change without the console's header got ${csrf.status}, not 403`);
    s.notes.push("A change sent without the console's header is refused (403).");
    const settings = (await session.call("GET", "/api/v1/settings/organization")).json;
    report.deployment.profile = settings.profile;
    report.deployment.retentionYears = settings.retentionYears;
    report.deployment.autoPublish = settings.autoPublish;
    const p = PROFILES[settings.profile];
    if (p) profile = p;
    else s.warnings.push(`profile ${settings.profile} is not one this tool knows; using generic`);
  });

  // ------------------------------------------------------------------ Q2 the lab's identity
  await step("Q2", passed("Q1"), "no session", async (s) => {
    const r = (await session.call("POST", "/api/v1/coas/reserve")).json;
    reserved = { coaId: r.coaId, link: r.link };
    actions.push({ action: "coa.reserve", subject: `coa:${r.coaId}` });
    verifyBase = String(r.link).replace(/\/v\/[^/]+$/, "");
    report.deployment.verifyBaseUrl = verifyBase;
    s.notes.push(`Reserved COA ${r.coaId}: ${r.link}`);
    const config = (await doFetch(`${verifyBase}/public/v1/config`).then((x) => x.json())) as Json;
    const rpc = o.rpc && o.rpc.length > 0 ? o.rpc : ((config.rpc ?? []) as string[]);
    report.deployment.rpc = rpc;
    must(rpc.length > 0, "no chain endpoints: give them with --rpc");
    must(
      rpc.length >= 2 || o.dev === true,
      "the checks need at least two chain endpoints from different providers: give them with --rpc",
    );
    rpcArgs = rpc.flatMap((u) => ["--rpc", u]);
    const issuer = await cli(["issuer", verifyBase, ...rpcArgs, ...dev, "--json"]);
    const j = issuer.json;
    must(
      issuer.exit === 0 && j?.binding?.state === "pass",
      `the issuer check did not pass: ${j?.binding?.detail ?? (issuer.err || issuer.out)}`,
    );
    issuerDoc = j.document;
    report.deployment.chainId = j.issuer.chainId;
    report.deployment.registry = j.issuer.registry;
    report.deployment.issuerId = j.issuer.issuerId;
    report.deployment.issuerName = issuerDoc?.name;
    must(
      config.chainId === j.issuer.chainId &&
        String(config.registry).toLowerCase() === String(j.issuer.registry).toLowerCase() &&
        config.issuerId === j.issuer.issuerId,
      "the deployment's configuration names another chain, registry, or issuer than its issuer document",
    );
    s.notes.push(
      `Issuer ${j.issuer.issuerId} on chain ${j.issuer.chainId}, registry ${j.issuer.registry}: the document at ${verifyBase}/.well-known/coa-issuer.json is the one recorded on the chain (${issuerDoc?.name}).`,
    );
  });

  // ------------------------------------------------------------------ Q3 intake
  await step("Q3", passed("Q2"), "the lab's identity was not established", async (s) => {
    const jurisdiction =
      o.jurisdiction ??
      profile.jurisdiction ??
      (issuerDoc?.licenses?.[0]?.jurisdiction as string | undefined);
    must(jurisdiction !== undefined, "no jurisdiction for the tracking ID: give --jurisdiction");
    const offered = profile.trackingSchemes.offered;
    const scheme =
      profile.trackingSchemes.default ?? (offered.includes("lot") ? "lot" : offered[0]);
    const tracking = { scheme, jurisdiction, id: `QUALIFICATION|${run}` };
    const body = {
      receivedAt: iso(now()),
      purpose: "qa",
      sample: {
        labSampleId: run,
        matrix: "other",
        name: "Qualification run: not a product",
        tracking,
        batch: { number: run },
        condition: "accepted",
      },
    };
    const r = (await session.call("POST", "/api/v1/intakes", body)).json;
    intake = { intakeId: r.intakeId, labSampleId: run, tracking, recordHash: r.recordHash };
    actions.push({ action: "intake.create", subject: `intake:${r.intakeId}` });
    report.records.push({
      kind: "intake",
      id: r.intakeId,
      recordHash: r.recordHash,
      role: "the test sample",
    });
    s.notes.push(`Intake ${r.intakeId}, lab sample ${run}, tracking ID ${tracking.id}.`);
    const t = now();
    await recorded(`/api/v1/intakes/${r.intakeId}`, "the intake");
    s.notes.push(`Recorded on the chain within ${Math.round((now() - t) / 1000)} s.`);
  });

  // ------------------------------------------------------------------ Q4 COA
  await step("Q4", passed("Q3") && reserved !== undefined, "no intake was recorded", async (s) => {
    const { coaId, link } = reserved as { coaId: string; link: string };
    const number = run;
    const pdf = textPdf(pdfLines(issuerDoc?.name, run, number, link, 0));
    const draft = coaDraft(profile, issuerDoc, intake as { tracking: Json }, number, now(), o);
    const form = new FormData();
    form.set("draft", JSON.stringify(draft));
    form.set(
      "file",
      new File([pdf as Uint8Array<ArrayBuffer>], `${number}.pdf`, { type: "application/pdf" }),
    );
    form.set("sha256", sha256(pdf));
    form.set("intakeId", (intake as { intakeId: string }).intakeId);
    form.set("coaId", coaId);
    const created = (await session.call("POST", "/api/v1/coas", form)).json;
    actions.push({ action: "coa.create", subject: `coa:${coaId}` });
    findings(created, s);
    await session.call("POST", `/api/v1/coas/${coaId}/submit`);
    actions.push({ action: "coa.submit", subject: `coa:${coaId}` });
    const before = session.stepUps;
    const t = now();
    await session.call("POST", `/api/v1/coas/${coaId}/approve`, {});
    if (session.stepUps > before) {
      actions.push({ action: "auth.second-factor", subject: `user:${userId}` });
    }
    actions.push({ action: "coa.approve", subject: `coa:${coaId}` });
    coa = { coaId, link, pdf, number, recorded: false };
    report.records.push({ kind: "coa", id: coaId, role: "the test COA" });
    s.notes.push(`COA ${coaId} approved with a second factor confirmed in the last five minutes.`);
    const early = await verifyLink(link);
    must(
      early.verdict === "PENDING" || early.verdict === "VALID",
      `right after approval the verdict was ${early.verdict}, not PENDING`,
    );
    s.notes.push(
      early.verdict === "PENDING"
        ? "Before it was recorded, the verdict was PENDING (recording in progress)."
        : "It was already recorded when first checked, so PENDING was not seen.",
    );
    const r = await recorded(`/api/v1/coas/${coaId}`, "the COA");
    const secs = Math.round((now() - t) / 1000);
    coa.recordHash = r.recordHash;
    coa.recorded = true;
    s.notes.push(
      `Recorded on the chain within ${secs} s of approval; record hash ${r.recordHash}.`,
    );
    if (secs > 60) {
      s.warnings.push(
        `recording took ${secs} s, over the 60 s target (spec 11: 95% within 60 s); look at the dashboard's recording times`,
      );
    }
  });

  // ------------------------------------------------------------------ Q5 verify by link
  await step("Q5", coa?.recorded === true, "the COA was not recorded", async (s) => {
    const r = await verifyLink((coa as TestCoa).link);
    must(
      r.verdict === "VALID",
      `verdict ${r.verdict}: ${outcomes(r, "fail").join("; ") || r.error}`,
    );
    const failed = outcomes(r, "fail");
    must(failed.length === 0, `checks failed: ${failed.join("; ")}`);
    for (const w of outcomes(r, "warn")) s.warnings.push(`check ${w}`);
    const history = (r.history ?? []) as { recordHash: string }[];
    const hashes = new Set(history.map((h) => h.recordHash));
    must(
      hashes.has((coa as TestCoa).recordHash as string) && hashes.has(intake?.recordHash as string),
      `the batch history (${history.length} records) does not hold this run's intake and COA`,
    );
    const n = (r.core?.length ?? 0) + (r.extended?.length ?? 0);
    s.notes.push(
      `VALID: ${n} checks, none failed. Batch history: ${history.length} records, this run's intake and COA among them.`,
    );
  });

  // ------------------------------------------------------------------ Q6 verify a file
  await step("Q6", coa?.recorded === true, "the COA was not recorded", async (s) => {
    const pdf = (coa as TestCoa).pdf;
    const base = ["--base-url", verifyBase as string, ...rpcArgs, ...dev, "--json"];
    const r = await cli(["qualification.pdf", ...base], { "qualification.pdf": pdf });
    must(r.json?.verdict === "VALID", `the file's verdict was ${r.json?.verdict ?? r.err}`);
    s.notes.push("The PDF alone, looked up by its hash: VALID, with every check run.");
    const changed = pdf.slice();
    const at = changed.length >> 1;
    changed[at] = (changed[at] as number) ^ 1;
    const c = await cli(["changed.pdf", ...base], { "changed.pdf": changed });
    must(
      c.json?.verdict === "NOT_FOUND",
      `a changed copy's verdict was ${c.json?.verdict ?? c.err}`,
    );
    s.notes.push(`The same PDF with byte ${at} changed: NOT_FOUND.`);
  });

  // ------------------------------------------------------------------ Q7 the public verifier
  await step("Q7", reserved !== undefined, "no verification link", async (s) => {
    const page = await doFetch((reserved as { link: string }).link);
    must(page.status === 200, `the verification link answered ${page.status}`);
    must(
      (page.headers.get("content-type") ?? "").startsWith("text/html"),
      "the verification link is not a page",
    );
    const csp = page.headers.get("content-security-policy") ?? "";
    const scriptSrc = /(?:^|;)\s*script-src([^;]*)/.exec(csp)?.[1] ?? "";
    must(csp !== "" && scriptSrc !== "", "no Content Security Policy with script-src");
    must(
      !/'unsafe-inline'|'unsafe-eval'/.test(scriptSrc),
      `script-src allows inline: ${scriptSrc}`,
    );
    must(
      page.headers.get("referrer-policy") === "no-referrer",
      "Referrer-Policy is not no-referrer",
    );
    must(/noindex/.test(page.headers.get("x-robots-tag") ?? ""), "X-Robots-Tag has no noindex");
    must(page.headers.getSetCookie().length === 0, "the verifier sets a cookie");
    const html = await page.text();
    const assets = [
      ...html.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g),
      ...html.matchAll(/<link\b[^>]*\brel="(?:stylesheet|modulepreload)"[^>]*>/g),
    ].map((m) => m[0]);
    const bare = assets.filter((a) => !/\bintegrity="sha(256|384|512)-/.test(a));
    must(bare.length === 0, `assets without Subresource Integrity: ${bare.join(" ")}`);
    s.notes.push(
      `Headers: a Content Security Policy with no inline script, no-referrer, noindex, no cookie. ${assets.length} scripts and styles, each with Subresource Integrity.`,
    );
    const manifest = await doFetch(`${verifyBase}/build.json`);
    must(
      manifest.status === 200 &&
        (manifest.headers.get("content-type") ?? "").startsWith("application/json"),
      "the verifier's build manifest, /build.json, is not served",
    );
    const m = (await manifest.json()) as { hash: string; files: Record<string, string> };
    const paths = Object.keys(m.files).sort();
    const differ: string[] = [];
    for (const path of paths) {
      const f = await doFetch(`${verifyBase}/${path}`);
      const got = sha256(new Uint8Array(await f.arrayBuffer()));
      if (f.status !== 200 || got !== m.files[path]) differ.push(path);
    }
    must(differ.length === 0, `served files differ from the build: ${differ.join(", ")}`);
    const listing = paths.map((p) => `${m.files[p]}  ${p}\n`).join("");
    const hash = sha256(new TextEncoder().encode(listing));
    must(hash === m.hash, `the build's files hash to ${hash}, not the manifest's ${m.hash}`);
    report.deployment.verifierBuildHash = hash;
    s.notes.push(`All ${paths.length} files of the build fetched and hashed; build hash ${hash}.`);
    if (o.verifierHash) {
      must(
        hash === o.verifierHash.toLowerCase(),
        `the deployed verifier is not the release's build (${o.verifierHash})`,
      );
      s.notes.push("It is the release's published build hash.");
    } else {
      s.warnings.push(
        "no release hash given (--verifier-hash): compare the build hash above with the release notes",
      );
    }
  });

  // ------------------------------------------------------------------ Q8 correction
  await step("Q8", coa?.recorded === true, "the COA was not recorded", async (s) => {
    const old = coa as TestCoa;
    const authorization =
      profile.supersessionAuthorization === "always"
        ? {
            authority: "Qualification run: no regulator involved",
            reference: run,
            date: day(now()),
          }
        : undefined;
    const before = session.stepUps;
    const sup = (
      await session.call("POST", `/api/v1/coas/${old.coaId}/supersede`, {
        reasonCode: "administrative",
        reason: `Qualification run ${run}: a correction made to test the system`,
        ...(authorization ? { authorization } : {}),
      })
    ).json;
    if (session.stepUps > before) {
      actions.push({ action: "auth.second-factor", subject: `user:${userId}` });
    }
    const coaId: string = sup.coaId;
    // The correction's own entry: it names the COA it replaces in its data.
    actions.push({ action: "coa.supersede", subject: `coa:${coaId}` });
    report.records.push({ kind: "coa", id: coaId, role: "the correction" });
    const number = `${old.number}-R1`;
    const pdf = textPdf(pdfLines(issuerDoc?.name, run, number, sup.link, 1));
    const draft = { ...sup.draft, report: { ...sup.draft.report, number } };
    const form = new FormData();
    form.set("draft", JSON.stringify(draft));
    form.set(
      "file",
      new File([pdf as Uint8Array<ArrayBuffer>], `${number}.pdf`, { type: "application/pdf" }),
    );
    form.set("sha256", sha256(pdf));
    const edited = (await session.call("PATCH", `/api/v1/coas/${coaId}`, form)).json;
    actions.push({ action: "coa.edit", subject: `coa:${coaId}` });
    findings(edited, s);
    await session.call("POST", `/api/v1/coas/${coaId}/submit`);
    actions.push({ action: "coa.submit", subject: `coa:${coaId}` });
    const b2 = session.stepUps;
    await session.call("POST", `/api/v1/coas/${coaId}/approve`, {});
    if (session.stepUps > b2)
      actions.push({ action: "auth.second-factor", subject: `user:${userId}` });
    actions.push({ action: "coa.approve", subject: `coa:${coaId}` });
    next = { coaId, link: sup.link, pdf, number, recorded: false };
    const r = await recorded(`/api/v1/coas/${coaId}`, "the correction");
    next.recordHash = r.recordHash;
    next.recorded = true;
    s.notes.push(`Correction ${coaId} approved and recorded; it names ${old.coaId} as replaced.`);
    await verdictWithin(old.link, "VALID_SUPERSEDED");
    s.notes.push(`The original now verifies as VALID_SUPERSEDED.`);
    const n = await verifyLink(next.link);
    must(n.verdict === "VALID", `the correction's verdict was ${n.verdict}`);
    s.notes.push("The correction verifies as VALID.");
  });

  // ------------------------------------------------------------------ Q9 withdrawal
  const current = next ?? coa;
  await step("Q9", current !== undefined, "no test COA was approved", async (s) => {
    const c = current as TestCoa;
    const before = session.stepUps;
    await session.call("POST", `/api/v1/coas/${c.coaId}/revoke`, {
      reasonCode: 255,
      reason: `Qualification run ${run} complete: a test record, not a COA for any product`,
    });
    if (session.stepUps > before) {
      actions.push({ action: "auth.second-factor", subject: `user:${userId}` });
    }
    actions.push({ action: "coa.revoke", subject: `coa:${c.coaId}` });
    s.notes.push(`Withdrew ${c.coaId} with a reason.`);
    await verdictWithin(c.link, "REVOKED");
    s.notes.push("It verifies as REVOKED.");
  });

  // ------------------------------------------------------------------ Q10 audit package
  await step("Q10", intake !== undefined, "no test sample", async (s) => {
    const pkg = await session.call("POST", "/api/v1/audit-packages", {
      labSampleId: (intake as { labSampleId: string }).labSampleId,
    });
    actions.push({ action: "audit.package", subject: "" });
    s.notes.push(`Package for lab sample ${run}: ${pkg.bytes.length} bytes.`);
    const r = await cli(["audit", "package.zip", ...rpcArgs, ...dev, "--json"], {
      "package.zip": pkg.bytes,
    });
    must(
      r.json?.verdict === "VALID",
      `coa-verify audit: ${r.json?.verdict ?? "no result"} ${r.json?.error ?? r.err}`,
    );
    s.notes.push("coa-verify audit: VALID.");
  });

  // ------------------------------------------------------------------ Q11 audit trail
  await step("Q11", userId !== undefined, "no session", async (s) => {
    const entries: Json[] = [];
    let chain: Json;
    let before: number | undefined;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ from: iso(started - 1000), limit: "200" });
      if (before !== undefined) q.set("before", String(before));
      const r = (await session.call("GET", `/api/v1/audit?${q}`)).json;
      chain ??= r.chain;
      entries.push(...r.entries);
      if (r.next === undefined) break;
      before = r.next;
    }
    must(
      chain?.ok === true,
      `the service reports the audit chain broken: ${JSON.stringify(chain)}`,
    );
    entries.sort((a, b) => a.seq - b.seq);
    // Every entry read hashes to its hash, and links to the one before it.
    for (const [i, e] of entries.entries()) {
      const { hash, actorName: _n, ...rest } = e;
      must(auditEntryHash(rest) === hash, `audit entry ${e.seq} does not hash to its hash`);
      const prev = entries[i - 1];
      if (prev !== undefined) {
        must(e.seq === prev.seq + 1, `the audit log skips from ${prev.seq} to ${e.seq}`);
        must(e.prevHash === prev.hash, `audit entry ${e.seq} does not link to ${prev.seq}`);
      }
    }
    s.notes.push(
      `The service reports the whole chain intact; the ${entries.length} entries since the run began re-hashed here, each linked to the one before.`,
    );
    // The run's actions, by this user, in order.
    const actor = `user:${userId}`;
    let from = 0;
    const missing: string[] = [];
    for (const a of actions) {
      const i = entries.findIndex(
        (e, j) =>
          j >= from &&
          e.actor === actor &&
          e.action === a.action &&
          (a.subject === "" || e.subject === a.subject),
      );
      if (i < 0) missing.push(`${a.action} ${a.subject}`.trim());
      else from = i + 1;
    }
    must(
      missing.length === 0,
      `not in the audit log, by this user, in order: ${missing.join("; ")}`,
    );
    s.notes.push(`All ${actions.length} actions of the run are there, by ${actor}, in order.`);
  });

  // The records' states at the end.
  for (const rec of report.records) {
    const path = rec.kind === "intake" ? `/api/v1/intakes/${rec.id}` : `/api/v1/coas/${rec.id}`;
    const r = await session.send("GET", path);
    if (r.status === 200) {
      rec.state = r.json.state;
      rec.recordHash ??= r.json.recordHash ?? undefined;
    }
  }
  report.finishedAt = iso(now());
  report.outcome = report.steps.every((s) => s.outcome === "pass") ? "pass" : "fail";
  return report;
}

function problem(a: Answer): string {
  const p = a.json as { title?: string; detail?: string } | undefined;
  return [p?.title, p?.detail].filter(Boolean).join(": ");
}

/** A draft's findings: errors fail the step; warnings are reported. */
function findings(view: Json, s: StepResult): void {
  const f = view.findings ?? {};
  const errors = [
    ...(f.schema ?? []),
    ...(f.profile?.errors ?? []).map((i: Json) => `${i.path}: ${i.message}`),
    ...(f.links ?? [])
      .filter((i: Json) => i.severity === "error")
      .map((i: Json) => `${i.path}: ${i.message}`),
  ];
  must(view.ready === true && errors.length === 0, `the draft has errors: ${errors.join("; ")}`);
  for (const w of [
    ...(f.profile?.warnings ?? []),
    ...(f.links ?? []).filter((i: Json) => i.severity === "warning"),
  ]) {
    s.warnings.push(`draft ${w.path}: ${w.message}`);
  }
}

function pdfLines(lab: string | undefined, run: string, number: string, link: string, rev: number) {
  return [
    "QUALIFICATION RUN - NOT A CERTIFICATE OF ANALYSIS",
    `Laboratory: ${lab ?? "(the lab)"}`,
    `Run ${run}, report ${number}${rev > 0 ? `, revision ${rev}` : ""}`,
    "This file tests the lab's Verified COA deployment.",
    "It describes no product, no sample, and no result.",
    rev > 0 ? "Revision 1: a correction made to test the system." : "",
    `Verification link: ${link}`,
  ].filter((l) => l !== "");
}

/**
 * The test COA's data: a QA record that says what it is, complete enough for every shipped profile
 * (the Texas profile asks for an expiry, a sampler, dates, a manufacturer with an address, and three
 * THC figures). The figures are zero and the result is "none": nothing was tested.
 */
function coaDraft(
  profile: JurisdictionProfile,
  issuerDoc: Json,
  intake: { tracking: Json },
  number: string,
  nowMs: number,
  o: QualifyOptions,
) {
  const zero = { value: "0", unit: "%" };
  return {
    report: {
      number,
      issuedAt: iso(nowMs),
      purpose: "qa",
      result: "none",
      ...(profile.jurisdiction ? { jurisdiction: profile.jurisdiction } : {}),
      expiresOn: day(nowMs + 30 * 86_400_000),
      approvedBy: [{ name: o.name ?? o.email, title: o.title ?? "Qualification run" }],
    },
    lab: {
      name: issuerDoc?.name ?? "The laboratory",
      licenses: ((issuerDoc?.licenses ?? []) as Json[]).map((l) => ({
        jurisdiction: l.jurisdiction,
        number: l.number,
      })),
    },
    parties: [
      {
        role: "manufacturer",
        name: "None: qualification run",
        address: "None: a test record, not a product",
      },
    ],
    sample: {
      labSampleId: number.replace(/-R\d+$/, ""),
      name: "Qualification run: not a product",
      matrix: "other",
      tracking: intake.tracking,
      batch: { number: number.replace(/-R\d+$/, "") },
      collectedAt: iso(nowMs - 3_600_000),
      collectedBy: "lab",
      sampler: { name: o.name ?? o.email },
    },
    results: {
      summary: { delta9Thc: zero, totalDelta9Thc: zero, totalThc: zero },
      panels: [{ code: "cannabinoids", status: "not-tested", analyzedAt: iso(nowMs) }],
    },
  };
}
