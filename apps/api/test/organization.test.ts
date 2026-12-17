// Organization settings (spec 9.1, 9.8, 9.9; plan P6.6): the jurisdiction profile, retention,
// automatic publishing, and the verification page's accent colour. Retention starts at 7 years
// and only lengthens; every change needs an administrator with a fresh code, and is audited.
import { auditLog } from "@vcoa/db";
import { desc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { makeEnv, signedIn } from "./helpers.ts";

describe("organization settings", () => {
  test("read by anyone signed in; changed by an administrator, and audited", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const before = (await rx.get("/api/v1/settings/organization")).json;
    expect(before).toMatchObject({
      name: "Demo Lab",
      slug: "demo-lab",
      profile: "generic",
      retentionYears: 7,
      minimumRetentionYears: 7,
      autoPublish: false,
      branding: {},
    });
    expect(before.profiles).toEqual([
      { id: "generic", name: "Generic" },
      { id: "cotton-classing", name: "Cotton classing and bale records" },
      { id: "us-tx-hemp", name: "Texas consumable hemp" },
    ]);

    const put = await admin.req("PUT", "/api/v1/settings/organization", {
      profile: "us-tx-hemp",
      retentionYears: 10,
      autoPublish: true,
      branding: { accentColor: "#0B6B2E" },
    });
    expect(put.status).toBe(200);
    const after = (await rx.get("/api/v1/settings/organization")).json;
    expect(after).toMatchObject({
      profile: "us-tx-hemp",
      retentionYears: 10,
      autoPublish: true,
      branding: { accentColor: "#0b6b2e" },
    });
    // The profile decides what the console's forms ask for from now on.
    expect((await rx.get("/api/v1/auth/me")).json.org.profile).toBe("us-tx-hemp");
    const [last] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1),
    );
    expect(last).toMatchObject({
      action: "settings.organization.update",
      data: {
        profile: "us-tx-hemp",
        retentionYears: 10,
        autoPublish: true,
        branding: { accentColor: "#0b6b2e" },
      },
    });
    // A partial change leaves the rest alone; the colour can be cleared.
    await admin.req("PUT", "/api/v1/settings/organization", { branding: {} });
    expect((await rx.get("/api/v1/settings/organization")).json).toMatchObject({
      profile: "us-tx-hemp",
      retentionYears: 10,
      branding: {},
    });
  });

  test("refused: shorter retention, an unknown profile, a colour that is not #rrggbb", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const put = (body: unknown) => admin.req("PUT", "/api/v1/settings/organization", body);
    expect((await put({ retentionYears: 6 })).status).toBe(400);
    expect((await put({ retentionYears: 12 })).status).toBe(200);
    const shorter = await put({ retentionYears: 9 });
    expect(shorter.status).toBe(409);
    expect(shorter.json.detail).toMatch(/only lengthen/);
    expect((await put({ profile: "us-zz" })).status).toBe(400);
    for (const accentColor of ["red", "#0b6b2", "#0b6b2e; background: url(x)", "#gggggg"]) {
      expect((await put({ branding: { accentColor } })).status).toBe(400);
    }
    expect((await put({})).status).toBe(400);
  });

  test("administrators only, with a fresh code", async () => {
    const env = await makeEnv();
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    expect(
      (await ap.req("PUT", "/api/v1/settings/organization", { autoPublish: true })).status,
    ).toBe(403);
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    env.clock.advance(301);
    const stale = await admin.req("PUT", "/api/v1/settings/organization", { autoPublish: true });
    expect(stale.status).toBe(401);
    expect(stale.json.stepUp).toBe(true);
  });
});
