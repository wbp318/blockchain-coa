// The organization's VRF keys in the console (spec 9.1 settings, 10.2; plans P7.1, P7.2): their
// status, here and in the published issuer document; an encrypted backup an administrator
// downloads to keep offline; replacing the key in use; and declaring a key lost. Each needs a
// fresh second factor and is recorded in the audit log, and the key changes prepare the issuer
// document that tells readers, for the admin to set on-chain from their wallet.
import { organizations, vrfKeys } from "@vcoa/db";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";
import { prepareAfterKeyChange } from "../issuer-document.ts";
import { orgContext } from "../org.ts";
import {
  backupVrfKey,
  declareVrfKeyLost,
  KEY_ID_RE,
  KeyError,
  lossNeedsNewKey,
  newKeyMaterial,
  rotateVrfKey,
} from "../vrf-keys.ts";

const BackupBody = z.strictObject({ passphrase: z.string() });
/** The key's id typed again: declaring a key lost is public and cannot be undone. */
const LostBody = z.strictObject({ confirm: z.string() });

/** A refusal from the key functions as problem details. */
async function refusals<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof KeyError)) throw e;
    if (e.kind === "missing") throw new Problem(404, "Not found", e.message);
    if (e.kind === "conflict") throw new Problem(409, "Conflict", e.message);
    throw new Problem(400, "Bad request", e.message);
  }
}

function keyIdOf(param: string | undefined): string {
  const keyId = param ?? "";
  if (!KEY_ID_RE.test(keyId)) throw new Problem(404, "Not found", `no VRF key ${keyId}`);
  return keyId;
}

export function keyRoutes(ctx: Ctx): void {
  const { app, registry, db, now } = ctx;

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/settings/vrf-keys",
      summary:
        "The organization's VRF keys: id, public key, status, dates, and the status the active issuer document gives it",
      access: "read",
      mutating: false,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const { rows, published } = await db.withOrg(p.orgId, async (tx) => {
        const org = await orgContext(tx, p.orgId);
        const doc = org.settings["issuerMetadata"] as
          | { vrfKeys?: { id: string; status: string }[] }
          | undefined;
        const rows = await tx
          .select()
          .from(vrfKeys)
          .where(eq(vrfKeys.orgId, p.orgId))
          .orderBy(asc(vrfKeys.validFrom), asc(vrfKeys.keyId));
        return {
          rows,
          published: new Map((doc?.vrfKeys ?? []).map((k) => [k.id, k.status])),
        };
      });
      return c.json({
        keys: rows.map((k) => ({
          keyId: k.keyId,
          publicKey: k.publicKey,
          status: k.status,
          published: published.get(k.keyId) ?? null,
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
      const keyId = keyIdOf(c.req.param("keyId"));
      const at = now();
      const backup = await refusals(() =>
        backupVrfKey(db, ctx.secrets, p.orgId, keyId, body.passphrase, at),
      );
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

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/settings/vrf-keys/rotate",
      summary:
        "Replace the VRF key in use: a new key waits, and the old one keeps signing, until the issuer document listing it is on-chain; returns that document's call",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
    },
    async (c) => {
      const p = ctx.principal(c);
      const at = now();
      const material = await refusals(() => newKeyMaterial(db, ctx.secrets, p.orgId, at));
      const result = await refusals(() =>
        ctx.mutate(
          p.orgId,
          async (tx, audit) => {
            const rotated = await rotateVrfKey(tx, p.orgId, material, at, audit);
            return { ...rotated, prepared: await prepareAfterKeyChange(tx, p.orgId, at, audit) };
          },
          actorOf(p),
        ),
      );
      return c.json(result);
    },
  );

  registry.add(
    app,
    {
      method: "post",
      path: "/api/v1/settings/vrf-keys/:keyId/lost",
      summary:
        "Declare a VRF key lost, when neither the store nor a backup has its secret; a replacement takes over at once if it was in use. Returns the issuer document's call",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
      body: LostBody,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      const keyId = keyIdOf(c.req.param("keyId"));
      if (body.confirm !== keyId) {
        throw new Problem(400, "Bad request", "type the key's id to confirm");
      }
      const at = now();
      const material = (await lossNeedsNewKey(db, p.orgId, keyId))
        ? await refusals(() => newKeyMaterial(db, ctx.secrets, p.orgId, at))
        : undefined;
      const result = await refusals(() =>
        ctx.mutate(
          p.orgId,
          async (tx, audit) => {
            const lost = await declareVrfKeyLost(tx, p.orgId, keyId, material, at, audit);
            return { ...lost, prepared: await prepareAfterKeyChange(tx, p.orgId, at, audit) };
          },
          actorOf(p),
        ),
      );
      return c.json(result);
    },
  );
}
