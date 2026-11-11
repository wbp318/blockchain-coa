// The dashboard (spec 9.1; plan P6.5): records by state, the signer's balance as the worker last
// saw it with the days it lasts, open alerts, and recent activity; and alerts, which an
// administrator acknowledges.
import { alerts, auditLog, signerBalances } from "@vcoa/db";
import { desc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { coaFlow, type Env, makeEnv, signedIn } from "./helpers.ts";

async function alert(env: Env, severity: "warning" | "critical", message: string) {
  const [row] = await env.db.withOrg(env.orgId, (tx) =>
    tx
      .insert(alerts)
      .values({
        orgId: env.orgId,
        kind: "low-balance",
        severity,
        message,
        data: {},
        createdAt: env.clock.now(),
      })
      .returning({ id: alerts.id }),
  );
  env.clock.advance(1);
  return row?.id as number;
}

describe("the dashboard", () => {
  test("records by state, the signer's balance and days left, open alerts, recent activity", async () => {
    const env = await makeEnv();
    const { pub } = await coaFlow(env, "approved");
    const checkedAt = env.clock.now();
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(signerBalances).values({
        orgId: env.orgId,
        chainId: 31337,
        address: "0x00000000000000000000000000000000000000aa",
        balanceWei: "7000000000000000",
        weekSpendWei: "2000000000000000",
        checkedAt,
      }),
    );
    await alert(env, "warning", "Gas for about 24.5 days");

    const d = (await pub.get("/api/v1/dashboard")).json;
    // The intake and the COA, each queued for the chain.
    expect(d.chainOps).toMatchObject({ queued: 2 });
    expect(d.intakes).toMatchObject({ queued: 1 });
    expect(d.coas).toMatchObject({ approved: 1 });
    expect(d.signers).toEqual([
      {
        chainId: 31337,
        address: "0x00000000000000000000000000000000000000aa",
        balanceWei: "7000000000000000",
        weekSpendWei: "2000000000000000",
        // 0.007 ETH at 0.002 a week: 24.5 days.
        daysLeft: 24.5,
        checkedAt: checkedAt.toISOString(),
      },
    ]);
    expect(d.alerts).toEqual({ open: 1, critical: 0 });
    // Recent activity, newest first, at most ten.
    const latest = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(10),
    );
    expect(d.recent.map((e: { seq: number }) => e.seq)).toEqual(latest.map((e) => e.seq));
    expect(d.recent[0]).toMatchObject({ action: latest[0]?.action, actor: latest[0]?.actor });
    // A person is named by their email; the approver approved last.
    expect(d.recent[0]).toMatchObject({ action: "coa.approve", actorName: "ap1@lab.example" });
  });

  test("with no spend yet, the balance is shown and the days left are unknown", async () => {
    const env = await makeEnv();
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    await env.db.withOrg(env.orgId, (tx) =>
      tx.insert(signerBalances).values({
        orgId: env.orgId,
        chainId: 8453,
        address: "0x00000000000000000000000000000000000000bb",
        balanceWei: "1",
        weekSpendWei: "0",
        checkedAt: env.clock.now(),
      }),
    );
    const d = (await rx.get("/api/v1/dashboard")).json;
    expect(d.signers[0].daysLeft).toBeNull();
    expect(d.chainOps).toEqual({});
  });
});

describe("alerts", () => {
  test("open ones newest first; an administrator acknowledges one, and it is audited", async () => {
    const env = await makeEnv();
    const first = await alert(env, "warning", "first");
    const second = await alert(env, "critical", "second");
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);

    const open = (await rx.get("/api/v1/alerts")).json.items;
    expect(open.map((a: { id: number }) => a.id)).toEqual([second, first]);
    expect((await rx.get("/api/v1/dashboard")).json.alerts).toEqual({ open: 2, critical: 1 });

    // Only an administrator acknowledges.
    expect((await rx.post(`/api/v1/alerts/${first}/acknowledge`)).status).toBe(403);
    const ack = await admin.post(`/api/v1/alerts/${first}/acknowledge`);
    expect(ack.status).toBe(200);
    expect((await admin.post(`/api/v1/alerts/${first}/acknowledge`)).status).toBe(409);
    expect((await admin.post("/api/v1/alerts/999999/acknowledge")).status).toBe(404);

    expect((await rx.get("/api/v1/alerts")).json.items.map((a: { id: number }) => a.id)).toEqual([
      second,
    ]);
    const all = (await rx.get("/api/v1/alerts?all=1")).json.items;
    expect(all.find((a: { id: number }) => a.id === first)).toMatchObject({
      acknowledgedBy: expect.stringMatching(/^user:/),
    });
    const [last] = await env.db.withOrg(env.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1),
    );
    expect(last).toMatchObject({ action: "alert.acknowledge", subject: `alert:${first}` });
  });
});
