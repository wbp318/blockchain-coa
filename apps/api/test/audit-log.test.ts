// The audit log for auditors (spec 9.1, 9.7; plan P6.8): pages newest first with filters, people
// named, the hash chain checked over the whole log; and an export, as JSON lines or CSV, with
// every entry's hashes so an outsider can check the chain. Exporting is itself audited, and only
// auditors and administrators read the log.
import { entryHash, GENESIS } from "@vcoa/db";
import { describe, expect, test } from "vitest";
import { coaFlow, makeEnv, signedIn } from "./helpers.ts";

interface Entry {
  seq: number;
  at: string;
  actor: string;
  actorName: string | null;
  action: string;
  subject: string | null;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

describe("reading the audit log", () => {
  test("newest first, a page at a time, filtered; people named; the whole chain checked", async () => {
    const env = await makeEnv();
    await coaFlow(env, "approved");
    const auditor = await signedIn(env, "auditor@lab.example", ["auditor"]);
    const first = (await auditor.get("/api/v1/audit?limit=5")).json;
    expect(first.chain).toEqual({ ok: true });
    expect(first.entries).toHaveLength(5);
    const seqs = first.entries.map((e: Entry) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    const second = (await auditor.get(`/api/v1/audit?limit=5&before=${first.next}`)).json;
    expect(second.entries[0].seq).toBe(Math.min(...seqs) - 1);

    const approvals = (await auditor.get("/api/v1/audit?action=coa.approve")).json.entries;
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ action: "coa.approve", actorName: "ap1@lab.example" });
    const coaWork = (await auditor.get("/api/v1/audit?action=coa.")).json.entries;
    expect(coaWork.map((e: Entry) => e.action).sort()).toEqual([
      "coa.approve",
      "coa.create",
      "coa.submit",
    ]);
    const bySubject = (
      await auditor.get(`/api/v1/audit?subject=${encodeURIComponent(approvals[0].subject)}`)
    ).json.entries;
    expect(bySubject.map((e: Entry) => e.action)).toEqual([
      "coa.approve",
      "coa.submit",
      "coa.create",
    ]);
    const byActor = (
      await auditor.get(`/api/v1/audit?actor=${encodeURIComponent(approvals[0].actor)}`)
    ).json.entries;
    expect(byActor.every((e: Entry) => e.actor === approvals[0].actor)).toBe(true);
    const later = (await auditor.get(`/api/v1/audit?from=${encodeURIComponent(approvals[0].at)}`))
      .json.entries;
    expect(later.every((e: Entry) => e.at >= approvals[0].at)).toBe(true);
    expect((await auditor.get("/api/v1/audit?limit=0")).status).toBe(400);
  });

  test("auditors and administrators only", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    expect((await rx.get("/api/v1/audit")).status).toBe(403);
    expect((await rx.post("/api/v1/audit/export", { format: "jsonl" })).status).toBe(403);
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    expect((await admin.get("/api/v1/audit")).status).toBe(200);
  });
});

describe("exporting the audit log", () => {
  test("JSON lines, oldest first, each entry with its hashes; an outsider can check the chain", async () => {
    const env = await makeEnv();
    await coaFlow(env, "submitted");
    const auditor = await signedIn(env, "auditor@lab.example", ["auditor"]);
    const r = await auditor.post("/api/v1/audit/export", { format: "jsonl" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/x-ndjson");
    expect(r.headers.get("content-disposition")).toMatch(
      /attachment; filename="audit-demo-lab-.*\.jsonl"/,
    );
    const lines = (r.text as string)
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Entry);
    // The chain, recomputed from the export alone.
    let prev = GENESIS;
    for (const [i, e] of lines.entries()) {
      expect(e.seq).toBe(i + 1);
      expect(e.prevHash).toBe(prev);
      const { actorName: _n, ...entry } = e;
      expect(entryHash(entry as never)).toBe(e.hash);
      prev = e.hash;
    }
    // The export itself is recorded, after the entries it contains.
    const log = (await auditor.get("/api/v1/audit?limit=1")).json.entries;
    expect(log[0]).toMatchObject({
      action: "audit.export",
      data: { format: "jsonl", entries: lines.length },
    });
  });

  test("CSV for a spreadsheet, and a date range", async () => {
    const env = await makeEnv();
    await coaFlow(env, "draft");
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const r = await admin.post("/api/v1/audit/export", { format: "csv" });
    expect(r.headers.get("content-type")).toContain("text/csv");
    const rows = (r.text as string).trim().split("\r\n");
    expect(rows[0]).toBe("seq,at,actor,actor_name,action,subject,data,prev_hash,hash");
    expect(rows.length).toBeGreaterThan(3);
    // A field with a comma or a quote is quoted, as RFC 4180 says.
    expect(rows.some((row) => row.includes('"{""'))).toBe(true);
    const none = await admin.post("/api/v1/audit/export", {
      format: "csv",
      from: "2030-01-01T00:00:00Z",
    });
    expect((none.text as string).trim().split("\r\n")).toHaveLength(1);
    expect((await admin.post("/api/v1/audit/export", { format: "xml" })).status).toBe(400);
  });
});
