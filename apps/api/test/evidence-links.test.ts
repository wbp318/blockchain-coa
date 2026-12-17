// Evidence in the console (spec 9.1 "Evidence", 6.2 `evidence`, 6.4; plan P9.4): leaves listed
// newest first and found by lab sample, kind, or batch; batches with where their roots were
// recorded; and a COA draft that links leaves, checked for each being the lab's, of the kind it
// says, and linked once, with a warning while a leaf is not on-chain. Approval freezes the links
// into the record, and a leaf's page names the COAs that link it.
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { qrSvg } from "../src/qr.ts";
import {
  coaDraft,
  coaForm,
  evidenceBatch,
  intakeBody,
  keyClient,
  makeEnv,
  manifest,
  pdf,
  signedIn,
} from "./helpers.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function lab() {
  const env = await makeEnv();
  const agent = await keyClient(env, ["evidence:write", "read"]);
  const submit = async (kind: string, labSampleIds?: string[]) => {
    const r = await agent.post("/api/v1/evidence", {
      kind,
      ...(labSampleIds ? { labSampleIds } : {}),
      manifest: manifest(),
    });
    expect(r.status).toBe(201);
    env.clock.advance(1);
    return r.json.leafHash as string;
  };
  return {
    env,
    agent,
    submit,
    batch: (leaves: string[], recorded: boolean) => evidenceBatch(env, leaves, recorded),
  };
}

describe("the evidence lists", () => {
  test("leaves newest first, by lab sample, kind, and batch, a page at a time", async () => {
    const { agent, submit, batch } = await lab();
    const a = await submit("raw-data", ["S-1"]);
    const b = await submit("qc", ["S-1", "S-2"]);
    const c = await submit("raw-data", ["S-2"]);
    const d = await submit("calibration");
    const list = async (q = "") => {
      const r = await agent.get(`/api/v1/evidence${q}`);
      expect(r.status).toBe(200);
      return r.json;
    };
    const hashes = async (q = "") =>
      (await list(q)).items.map((i: { leafHash: string }) => i.leafHash);

    const all = await list();
    expect(all.items.map((i: { leafHash: string }) => i.leafHash)).toEqual([d, c, b, a]);
    expect(all.items[3]).toMatchObject({
      leafHash: a,
      kind: "raw-data",
      labSampleIds: ["S-1"],
      files: 3,
      firstPath: "run-42/data.raw",
      state: "waiting",
      batch: null,
    });
    expect(all.items[0].labSampleIds).toEqual([]);
    expect(all.items[0]).not.toHaveProperty("manifest");

    expect(await hashes("?labSampleId=S-1")).toEqual([b, a]);
    expect(await hashes("?labSampleId=S-2")).toEqual([c, b]);
    expect(await hashes("?kind=raw-data")).toEqual([c, a]);
    expect(await hashes("?kind=raw-data&labSampleId=S-2")).toEqual([c]);
    expect(await hashes("?labSampleId=S-9")).toEqual([]);

    const first = await list("?limit=3");
    expect(first.items).toHaveLength(3);
    const rest = await list(`?limit=3&cursor=${first.next}`);
    expect(rest.items.map((i: { leafHash: string }) => i.leafHash)).toEqual([a]);
    expect(rest.next).toBeUndefined();
    expect((await agent.get("/api/v1/evidence?cursor=nonsense")).status).toBe(400);
    expect((await agent.get("/api/v1/evidence?sample=S-1")).status).toBe(400);

    const one = await batch([a, b], true);
    expect(await hashes(`?batch=${one.id}`)).toEqual([b, a]);
    expect((await list(`?batch=${one.id}`)).items[1]).toMatchObject({
      state: "recorded",
      batch: { id: one.id, root: one.root, index: 0 },
    });
  });

  test("batches newest first, with where each root was recorded", async () => {
    const { agent, submit, batch } = await lab();
    const recorded = await batch([await submit("raw-data")], true);
    const closed = await batch([await submit("qc")], false);
    const r = await agent.get("/api/v1/evidence-batches");
    expect(r.status).toBe(200);
    expect(r.json.items).toMatchObject([
      { id: closed.id, root: closed.root, size: 1, state: "batched", anchor: null },
      {
        id: recorded.id,
        root: recorded.root,
        state: "recorded",
        anchor: { txHash: `0x${"ab".repeat(32)}`, blockNumber: 42 },
      },
    ]);
    const paged = await agent.get("/api/v1/evidence-batches?limit=1");
    expect(paged.json.items).toHaveLength(1);
    const next = await agent.get(`/api/v1/evidence-batches?limit=1&cursor=${paged.json.next}`);
    expect(next.json.items[0].id).toBe(recorded.id);
  });

  test("a leaf's page: its batch's anchor once recorded", async () => {
    const { agent, submit, batch } = await lab();
    const leaf = await submit("raw-data");
    expect((await agent.get(`/api/v1/evidence/${leaf}`)).json).toMatchObject({
      state: "waiting",
      batch: null,
      coas: [],
    });
    await batch([leaf], true);
    expect((await agent.get(`/api/v1/evidence/${leaf}`)).json.batch).toMatchObject({
      anchor: { txHash: `0x${"ab".repeat(32)}`, blockNumber: 42 },
    });
  });
});

describe("evidence behind a COA", () => {
  test("each linked leaf must be the lab's, of its kind, once; one not on-chain is a warning", async () => {
    const { env, submit, batch } = await lab();
    const raw = await submit("raw-data", ["S-0001"]);
    const qc = await submit("qc", ["S-0001"]);
    await batch([qc], true);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const evidence = [
      { leaf: raw, kind: "raw-data", label: "LC-7 run 42" },
      { leaf: qc, kind: "raw-data" },
      { leaf: sha("not a leaf of this lab"), kind: "raw-data" },
      { leaf: raw, kind: "raw-data" },
    ];
    const r = await pub.post(
      "/api/v1/coas",
      coaForm({ draft: coaDraft({ evidence }), file: pdf("ev") }),
    );
    expect(r.status).toBe(201);
    const about = (path: string) =>
      r.json.findings.links.filter((l: { path: string }) => l.path === path);
    expect(about("evidence.0.leaf")).toMatchObject([
      { severity: "warning", message: expect.stringMatching(/not on the blockchain yet/) },
    ]);
    expect(about("evidence.1.kind")).toMatchObject([
      { severity: "error", message: "the leaf is of kind qc" },
    ]);
    expect(about("evidence.1.leaf")).toEqual([]);
    expect(about("evidence.2.leaf")).toMatchObject([
      { severity: "error", message: "no evidence leaf with this fingerprint in this lab" },
    ]);
    expect(about("evidence.3.leaf")).toMatchObject([
      { severity: "error", message: "this leaf is linked twice" },
    ]);
    expect(r.json.ready).toBe(false);

    // Fixed: the recorded leaf alone, of its kind. No finding about evidence is left.
    const fixed = await pub.patch(`/api/v1/coas/${r.json.coaId}`, {
      draft: coaDraft({ evidence: [{ leaf: qc, kind: "qc", label: "QC worksheet" }] }),
    });
    expect(fixed.status).toBe(200);
    expect(
      fixed.json.findings.links.filter((l: { path: string }) => l.path.startsWith("evidence")),
    ).toEqual([]);
  });

  test("approval freezes the links into the record, and the leaf names the COA", async () => {
    const { env, agent, submit, batch } = await lab();
    const leaf = await submit("raw-data", ["S-0001"]);
    await batch([leaf], true);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    const intake = (await rx.post("/api/v1/intakes", intakeBody())).json;
    const link = { leaf, kind: "raw-data", label: "LC-7 run 42" };
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({
        draft: coaDraft({ evidence: [link] }),
        file: pdf("frozen"),
        intakeId: intake.intakeId,
      }),
    );
    expect(created.json.ready).toBe(true);
    const coaId = created.json.coaId as string;
    expect((await agent.get(`/api/v1/evidence/${leaf}`)).json.coas).toMatchObject([
      { coaId, state: "draft", reportNumber: "R-2026-001" },
    ]);
    expect((await pub.post(`/api/v1/coas/${coaId}/submit`)).status).toBe(200);
    expect((await ap.post(`/api/v1/coas/${coaId}/approve`)).status).toBe(200);
    const coa = await pub.get(`/api/v1/coas/${coaId}`);
    expect(coa.json.record.evidence).toEqual([link]);
    expect((await agent.get(`/api/v1/evidence/${leaf}`)).json.coas).toMatchObject([
      { coaId, state: "approved" },
    ]);
  });
});

describe("a bale tag's QR code (6.4, 6.8)", () => {
  test("for a leaf the COA lists: the link to the bale's page, as SVG and PNG; any other is a 404", async () => {
    const { env, submit, batch } = await lab();
    const bale = await submit("bale-record", ["BALE-007"]);
    const other = await submit("bale-record", ["BALE-008"]); // the lab's, but this COA does not list it
    await batch([bale, other], true);
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const created = await pub.post(
      "/api/v1/coas",
      coaForm({
        draft: coaDraft({ evidence: [{ leaf: bale, kind: "bale-record", label: "BALE-007" }] }),
        file: pdf("bale-qr"),
      }),
    );
    expect(created.status).toBe(201);
    const coaId = created.json.coaId as string;
    const path = (leaf: string, ext: string) => `/api/v1/coas/${coaId}/evidence/${leaf}/qr.${ext}`;

    const link = `https://verify.demolab.example/bale/${coaId}/${bale}`;
    const svg = await pub.get(path(bale, "svg"));
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    expect(svg.text).toBe(await qrSvg(link)); // the QR's content is exactly the bale's link
    const png = await pub.raw(path(bale.toUpperCase(), "png"));
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await png.arrayBuffer()).slice(0, 4)).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );

    expect((await pub.get(path(other, "svg"))).status).toBe(404);
    expect((await pub.get(path("ab".repeat(32), "svg"))).status).toBe(404);
    expect(
      (await pub.get(`/api/v1/coas/3N8KQ2T7VWXYZ0123456789ABC/evidence/${bale}/qr.svg`)).status,
    ).toBe(404);
  });
});
