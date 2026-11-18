// Threats in spec 10.1 whose defences live in the API (plan P10.1), the parts no other test
// reached. Each test names its threat; scripts/check-threats.ts checks every threat has one.
import { generateId26 } from "@vcoa/core";
import { alerts, createOrganization } from "@vcoa/db";
import { describe, expect, test } from "vitest";
import {
  type Client,
  coaFlow,
  evidenceBatch,
  keyClient,
  makeEnv,
  manifest,
  publishIssuerMetadata,
  signedIn,
} from "./helpers.ts";

describe("T5: a result changed after issue", () => {
  test("a correction needs a reason: without one, no superseding draft is made", async () => {
    const env = await makeEnv();
    const { ap, coaId } = await coaFlow(env, "approved");
    for (const body of [
      { reasonCode: "minor-correction" },
      { reasonCode: "minor-correction", reason: "" },
    ]) {
      const r = await ap.post(`/api/v1/coas/${coaId}/supersede`, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    // The issued COA is untouched.
    expect((await ap.get(`/api/v1/coas/${coaId}`)).json.state).toBe("approved");
  });
});

describe("T16: verification links guessed", () => {
  test("a guesser trying ids, record hashes, or files is rate-limited like anyone else", async () => {
    const env = await makeEnv({
      config: { publicRateLimit: { max: 3, windowSeconds: 60 }, trustProxy: true },
    });
    await publishIssuerMetadata(env);
    const guess = (path: string) =>
      env.app.request(path, { headers: { "x-forwarded-for": "203.0.113.9" } });
    const tries = [
      `/public/v1/coas/${generateId26()}`,
      `/public/v1/coas/by-record/${"ab".repeat(32)}`,
      `/public/v1/coas/${generateId26()}/file`,
    ];
    for (const p of tries) expect((await guess(p)).status, p).toBe(404);
    const next = await guess(`/public/v1/coas/${generateId26()}`);
    expect(next.status).toBe(429);
    expect(next.headers.get("retry-after")).toBe("60");
  });
});

describe("T20: one organization reading another's data in a shared deployment", () => {
  test("nothing of one lab's appears anywhere another lab's staff can read, nor can they reach it by id", async () => {
    // Lab A, every user with an @lab.example address, with something in every area.
    const env = await makeEnv();
    await publishIssuerMetadata(env);
    const { coaId, intake } = await coaFlow(env, "approved");
    const agent = await keyClient(env, ["evidence:write", "read"]);
    const leaf = (
      await agent.post("/api/v1/evidence", {
        kind: "raw-data",
        labSampleIds: ["S-0001"],
        manifest: manifest(),
      })
    ).json.leafHash as string;
    await evidenceBatch(env, [leaf], true);
    const marker = "lab A's alert, never another's";
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(alerts).values({
        orgId: env.orgId,
        kind: "test",
        severity: "warning",
        message: marker,
        data: {},
        createdAt: env.clock.now(),
      }),
    );
    const secrets = ["@lab.example", coaId, intake.intakeId as string, leaf, marker];

    // Lab B in the same database, its staff at @other.example.
    const other = { slug: "other-lab", orgId: "" };
    other.orgId = await createOrganization(
      env.db,
      {
        slug: other.slug,
        name: "Other Lab",
        chainId: 31337,
        registry: `0x${"11".repeat(20)}`,
        issuerId: 2,
        domain: "verify.otherlab.example",
        verifyBaseUrl: "https://verify.otherlab.example",
        profile: "generic",
      },
      env.clock.now(),
    );
    const staff: Client[] = [
      await signedIn(env, "admin@other.example", ["admin"], other),
      await signedIn(env, "auditor@other.example", ["auditor"], other),
      await signedIn(env, "pub@other.example", ["publisher", "approver", "receiver"], other),
    ];

    const lists = [
      "/api/v1/audit",
      "/api/v1/alerts",
      "/api/v1/api-keys",
      "/api/v1/users",
      "/api/v1/dashboard",
      "/api/v1/coas",
      "/api/v1/intakes",
      "/api/v1/evidence",
      "/api/v1/evidence-batches",
      "/api/v1/settings/vrf-keys",
      "/api/v1/settings/organization",
    ];
    const byId = [
      `/api/v1/coas/${coaId}`,
      `/api/v1/coas/${coaId}/bundle`,
      `/api/v1/coas/${coaId}/file`,
      `/api/v1/intakes/${intake.intakeId}`,
      `/api/v1/evidence/${leaf}`,
      `/api/v1/evidence/${leaf}/proof`,
    ];
    for (const c of staff) {
      for (const path of lists) {
        const r = await c.get(path);
        if (r.status !== 200) continue; // not this role's to read
        for (const s of secrets) expect(r.text, `${path} shows ${s}`).not.toContain(s);
      }
      for (const path of byId) {
        const r = await c.get(path);
        expect([403, 404], path).toContain(r.status);
      }
    }
    // An audit package for lab A's COA, or its sample, holds nothing of lab A's.
    const auditor = staff[1] as Client;
    const pkg = await auditor.post("/api/v1/audit-packages", { coaId });
    expect(pkg.status).toBe(404);
    const bySample = await env.app.request("/api/v1/audit-packages", {
      method: "POST",
      headers: {
        cookie: auditor.cookie as string,
        "x-vcoa-csrf": "1",
        "content-type": "application/json",
      },
      body: JSON.stringify({ labSampleId: "S-0001" }),
    });
    expect(bySample.status).toBe(409); // lab B has published no issuer document: nothing to package
  });
});
