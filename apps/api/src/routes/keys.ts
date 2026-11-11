// The organization's VRF keys in the console (spec 9.1 settings, 10.2; plan P7.1): their status,
// and an encrypted backup an administrator downloads to keep offline. The download needs a fresh
// second factor and is recorded in the audit log; the secret itself never leaves unencrypted.
import { organizations, vrfKeys } from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { BackupError, backupVrfKey, KEY_ID_RE } from "../vrf-keys.ts";

const BackupBody = z.strictObject({ passphrase: z.string() });

export function keyRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/settings/vrf-keys",
      summary: "The organization's VRF keys: id, public key, status, and dates",
      access: "read",
      mutating: false,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const rows = await db.withOrg(p.orgId, (tx) =>
        tx
          .select()
          .from(vrfKeys)
          .where(eq(vrfKeys.orgId, p.orgId))
          .orderBy(asc(vrfKeys.validFrom), asc(vrfKeys.keyId)),
      );
      return c.json({
        keys: rows.map((k) => ({
          keyId: k.keyId,
          publicKey: k.publicKey,
          status: k.status,
          validFrom: k.validFrom.toISOString(),
          lostAt: k.lostAt?.toISOString() ?? null,
        })),
      });
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/settings/vrf-keys/:keyId/backup",
      summary:
        "An encrypted backup of a VRF key, under a passphrase the administrator chooses, to keep offline",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
      body: BackupBody,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const keyId = c.req.param("keyId") ?? "";
      if (!KEY_ID_RE.test(keyId)) throw new Problem(404, "Not found", `no VRF key ${keyId}`);
      const at = now();
      let backup: Awaited<ReturnType<typeof backupVrfKey>>;
      try {
        backup = await backupVrfKey(db, ctx.secrets, p.orgId, keyId, body.passphrase, at);
      } catch (e) {
        if (e instanceof BackupError) {
          if (e.kind === "missing") throw new Problem(404, "Not found", e.message);
          throw new Problem(400, "Bad request", e.message);
        }
        throw e;
      }
      const slug = await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          await audit({
            action: "vrf-key.backup",
            subject: `vrf-key:${keyId}`,
            data: { publicKey: backup.publicKey },
          });
          const [org] = await tx
            .select({ slug: organizations.slug })
            .from(organizations)
            .where(eq(organizations.id, p.orgId));
          return org?.slug ?? "lab";
        },
        actorOf(p),
      );
      const name = `vrf-key-${slug}-${keyId}-${at.toISOString().slice(0, 10)}.json`;
      return c.body(`${JSON.stringify(backup, null, 2)}\n`, 200, {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
      });
    },
  );
}
