// Audit packages from the API (spec 9.5, S7; plan P9.5): what each scope puts in the zip, a
// manifest that lists every file by its hash, the audit log in runs that end at a checkpoint, a
// leaf not yet on-chain left out and counted, who may build one, and a repeated request that gets
// the same bytes back. Checking a package against a chain is the worker's S7 test and the CLI's.
import {
  AuditPackageManifestSchema,
  auditEntryHash,
  generateNonce,
  recordHash,
  sha256Hex,
  timestampFromSeconds,
} from "@vcoa/core";
import { auditLog, evidenceLeaves } from "@vcoa/db";
import { eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { logRuns } from "../src/routes/audit-packages.ts";
import {
  type Client,
  coaDraft,
  coaForm,
  type Env,
  evidenceBatch,
  intakeBody,
  keyClient,
  makeEnv,
  manifest,
  pdf,
  publishIssuerMetadata,
  signedIn,
} from "./helpers.ts";

const cp = (last: number) => ({ last, leafHash: `cp${last}`, proof: {} });

describe("which runs of the log a package carries", () => {
  test("each relevant entry carried on to the first checkpoint after it", () => {
    expect(logRuns([3, 5, 12], [cp(6), cp(10), cp(15)])).toEqual([
      { first: 3, last: 6, checkpoint: cp(6) },
      { first: 12, last: 15, checkpoint: cp(15) },
    ]);
  });
  test("runs that touch merge, ending at the later checkpoint; the uncovered tail stays apart", () => {
    const all = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(logRuns(all, [cp(6), cp(10)])).toEqual([
      { first: 1, last: 10, checkpoint: cp(10) },
      { first: 11, last: 12 },
    ]);
    expect(logRuns([4, 9], [])).toEqual([{ first: 4, last: 9 }]);
    expect(logRuns([], [cp(3)])).toEqual([]);
  });
});

/** A lab with an approved COA, its intake, two leaves for its sample, and a checkpoint. */
async function lab() {
  const env = await makeEnv();
  await publishIssuerMetadata(env);
  const agent = await keyClient(env, ["evidence:write", "read"]);
  const submit = async (run: string) => {
    const r = await agent.post("/api/v1/evidence", {
      kind: "raw-data",
      labSampleIds: ["S-0001"],
      manifest: manifest().map((m) => ({ ...m, path: m.path.replace("run-42", run) })),
    });
    env.clock.advance(1);
    return r.json.leafHash as string;
  };
  const recorded = await submit("run-1");
  const waiting = await submit("run-2");
  await evidenceBatch(env, [recorded], true);

  const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
  const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
  const ap = await signedIn(env, "ap@lab.example", ["approver"]);
  const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;
  const link = { leaf: recorded, kind: "raw-data", label: "LC-7, run-1" };
  const created = await pub.post(
    "/api/v1/coas",
    coaForm({ draft: coaDraft({ evidence: [link] }), file: pdf("pkg"), intakeId: intake.intakeId }),
  );
  const coaId = created.json.coaId as string;
  await pub.post(`/api/v1/coas/${coaId}/submit`);
  const approved = await ap.post(`/api/v1/coas/${coaId}/approve`);
  if (approved.status !== 200) throw new Error(JSON.stringify(approved.json));

  // The worker's hourly checkpoint of the log so far, in a batch whose root is recorded.
  const checkpoint = await checkpointNow(env);
  const auditor = await signedIn(env, "aud@lab.example", ["auditor"]);
  return {
    env,
    pub,
    auditor,
    coaId,
    intakeId: intake.intakeId as string,
    recorded,
    waiting,
    checkpoint,
  };
}

/** What the worker's checkpoint (P9.2) would store now, its batch recorded. */
async function checkpointNow(env: Env) {
  const [head] = await env.db
    .withOrg(env.orgId, (tx) => tx.select().from(auditLog).orderBy(auditLog.seq))
    .then((rows) => [rows.at(-1)]);
  const last = head?.seq as number;
  const leaf = {
    type: "evidence",
    v: 1,
    nonce: generateNonce(),
    issuer: { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 },
    kind: "audit-log",
    createdAt: timestampFromSeconds(Math.floor(env.clock.t / 1000)),
    manifest: [{ path: `audit-log/1-${last}`, size: last, sha256: head?.hash as string }],
  };
  const leafHash = recordHash(leaf);
  await env.db.withOrg(env.orgId, (tx) =>
    tx
      .insert(evidenceLeaves)
      .values({ orgId: env.orgId, leafHash, leaf, createdAt: env.clock.now() }),
  );
  const { root } = await evidenceBatch(env, [leafHash], true);
  await env.db.withOrg(env.orgId, (tx) =>
    tx
      .update(evidenceLeaves)
      .set({ proof: { leaf, leafHash, root, index: 0, size: 1, path: [] } })
      .where(eq(evidenceLeaves.leafHash, leafHash)),
  );
  return { leafHash, last };
}

/** A package request as the console sends it, the answer's bytes kept. */
async function request(env: Env, c: Client, body: unknown, key?: string) {
  const r = await env.app.request("/api/v1/audit-packages", {
    method: "POST",
    headers: {
      cookie: c.cookie as string,
      "x-vcoa-csrf": "1",
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, headers: r.headers, bytes: new Uint8Array(await r.arrayBuffer()) };
}

const unzip = (bytes: Uint8Array) => new Map(Object.entries(unzipSync(bytes)));
const json = (b: Uint8Array | undefined) => JSON.parse(new TextDecoder().decode(b));

describe("building an audit package", () => {
  test("a COA's: its bundle and PDF, its intake, its evidence, and the log to its checkpoint", async () => {
    const { env, auditor, coaId, intakeId, recorded, waiting, checkpoint } = await lab();
    const r = await request(env, auditor, { coaId });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    expect(r.headers.get("content-disposition")).toMatch(
      new RegExp(`attachment; filename="audit-demo-lab-${coaId}-\\d{4}-\\d{2}-\\d{2}\\.zip"`),
    );
    const files = unzip(r.bytes);
    const runs = [...files.keys()].filter((p) => p.startsWith("audit-log/"));
    expect(runs).toHaveLength(1);
    expect([...files.keys()].sort()).toEqual(
      [
        "manifest.json",
        "issuer.json",
        `coas/${coaId}/bundle.json`,
        `coas/${coaId}/TX-2026-00123.pdf`,
        `intakes/${intakeId}/bundle.json`,
        `evidence/${recorded}.json`,
        `evidence/${checkpoint.leafHash}.json`,
        runs[0] as string,
      ].sort(),
    );
    // The leaf not yet on-chain has no proof, so it is not in the package.
    expect(files.has(`evidence/${waiting}.json`)).toBe(false);

    // The manifest: every other file, by its hash, and the issuer.
    const m = AuditPackageManifestSchema.parse(json(files.get("manifest.json")));
    expect(m.issuer).toEqual({ chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 });
    expect(m.files.map((f) => f.path)).toEqual(
      [...files.keys()].filter((p) => p !== "manifest.json").sort(),
    );
    for (const f of m.files) expect(sha256Hex(files.get(f.path) as Uint8Array)).toBe(f.sha256);
    expect(r.headers.get("x-audit-package-manifest-sha256")).toBe(
      sha256Hex(files.get("manifest.json") as Uint8Array),
    );

    expect(json(files.get(`coas/${coaId}/bundle.json`))).toMatchObject({
      type: "coa-bundle",
      record: { coaId, evidence: [{ leaf: recorded }] },
    });
    expect(json(files.get(`intakes/${intakeId}/bundle.json`))).toMatchObject({
      type: "intake-bundle",
      record: { intakeId },
    });

    // The run: a whole hash chain that ends at the checkpoint's committed entry.
    const [, first, last] = /^audit-log\/(\d+)-(\d+)\.jsonl$/.exec(runs[0] as string) as string[];
    expect(Number(last)).toBe(checkpoint.last);
    const entries = new TextDecoder()
      .decode(files.get(runs[0] as string))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(entries[0].seq).toBe(Number(first));
    for (const [i, e] of entries.entries()) {
      const { hash, ...rest } = e;
      expect(auditEntryHash(rest)).toBe(hash);
      if (i > 0) expect(e.prevHash).toBe(entries[i - 1].hash);
    }
    const proof = json(files.get(`evidence/${checkpoint.leafHash}.json`));
    expect(proof.leaf.manifest[0].sha256).toBe(entries.at(-1).hash);
    // The run starts at the first entry about these records: the first leaf's submission.
    expect(entries[0].subject).toBe(`evidence:${recorded}`);

    // The export is in the audit log, with what it held.
    const [entry] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, "audit.package")),
    );
    expect(entry?.data).toMatchObject({
      coaId,
      coas: 1,
      intakes: 1,
      evidence: 2,
      evidenceNotYetRecorded: 1,
      auditLog: [`${first}-${last}`],
      manifestSha256: r.headers.get("x-audit-package-manifest-sha256"),
    });
  });

  test("by lab sample and by date range", async () => {
    const { env, auditor, coaId, intakeId, recorded } = await lab();
    const bySample = unzip((await request(env, auditor, { labSampleId: "S-0001" })).bytes);
    expect(bySample.has(`coas/${coaId}/bundle.json`)).toBe(true);
    expect(bySample.has(`intakes/${intakeId}/bundle.json`)).toBe(true);
    expect(bySample.has(`evidence/${recorded}.json`)).toBe(true);
    expect(
      unzip((await request(env, auditor, { labSampleId: "S-9999" })).bytes).has(
        `coas/${coaId}/bundle.json`,
      ),
    ).toBe(false);

    const day = await request(env, auditor, {
      from: "2026-11-10T00:00:00Z",
      to: "2026-11-11T00:00:00Z",
    });
    const files = unzip(day.bytes);
    expect(files.has(`coas/${coaId}/bundle.json`)).toBe(true);
    expect(files.has(`intakes/${intakeId}/bundle.json`)).toBe(true);
    // Every entry of the day, in one run from the first.
    expect([...files.keys()].some((p) => p.startsWith("audit-log/1-"))).toBe(true);
    const before = unzip(
      (await request(env, auditor, { from: "2026-11-01T00:00:00Z", to: "2026-11-02T00:00:00Z" }))
        .bytes,
    );
    expect([...before.keys()].sort()).toEqual(["issuer.json", "manifest.json"]);
  });

  test("one scope only, an issued COA only, and only for auditors and administrators", async () => {
    const { env, pub, auditor, coaId } = await lab();
    expect((await request(env, auditor, { coaId, labSampleId: "S-0001" })).status).toBe(400);
    expect((await request(env, auditor, { from: "2026-11-10T00:00:00Z" })).status).toBe(400);
    expect((await request(env, auditor, { coaId: "01KA0000000000000000000000" })).status).toBe(404);
    const draft = await pub.post(
      "/api/v1/coas",
      coaForm({ draft: coaDraft(), file: pdf("draft") }),
    );
    expect((await request(env, auditor, { coaId: draft.json.coaId })).status).toBe(409);
    expect((await request(env, pub, { coaId })).status).toBe(403);
  });

  test("the same request with the same key gets the same package back, byte for byte", async () => {
    const { env, auditor, coaId } = await lab();
    const first = await request(env, auditor, { coaId }, "pkg-1");
    env.clock.advance(60);
    const again = await request(env, auditor, { coaId }, "pkg-1");
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.headers.get("content-disposition")).toBe(first.headers.get("content-disposition"));
    expect(sha256Hex(again.bytes)).toBe(sha256Hex(first.bytes));
  });
});
