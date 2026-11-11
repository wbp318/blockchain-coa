// Organization settings (spec 9.1): the jurisdiction profile its forms follow (9.9), how long its
// records are kept (9.8: 7 years by default, and an organization can only lengthen it), automatic
// publishing (9.1), and the accent colour of its verification page.
import { PROFILES } from "@vcoa/core";
import { organizations } from "@vcoa/db";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../app.ts";
import { actorOf } from "../auth/principal.ts";
import { Problem } from "../http.ts";

export const DEFAULT_RETENTION_YEARS = 7;

/** The shortest retention allowed under a profile: the default, or the profile's, if longer. */
const minimumRetention = (profile: string) =>
  Math.max(DEFAULT_RETENTION_YEARS, PROFILES[profile]?.minimumRetentionYears ?? 0);

const Colour = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "a colour as #rrggbb")
  .transform((c) => c.toLowerCase());

const Change = z
  .strictObject({
    profile: z
      .string()
      .refine((p) => Object.hasOwn(PROFILES, p), "not a known profile")
      .optional(),
    retentionYears: z.int().min(DEFAULT_RETENTION_YEARS).max(100).optional(),
    autoPublish: z.boolean().optional(),
    branding: z.strictObject({ accentColor: Colour.optional() }).optional(),
  })
  .refine((c) => Object.keys(c).length > 0, "nothing to change");

interface Stored {
  retentionYears?: number;
  autoPublish?: boolean;
  branding?: { accentColor?: string };
}

export function organizationRoutes(ctx: Ctx): void {
  const { app, registry, db } = ctx;

  const read = async (orgId: string) => {
    const [o] = await db.withOrg(orgId, (tx) =>
      tx.select().from(organizations).where(eq(organizations.id, orgId)),
    );
    if (o === undefined) throw new Problem(404, "Not found", "no such organization");
    const s = o.settings as Stored;
    return {
      name: o.name,
      slug: o.slug,
      profile: o.profile,
      profiles: Object.values(PROFILES).map((p) => ({ id: p.id, name: p.name })),
      retentionYears: s.retentionYears ?? DEFAULT_RETENTION_YEARS,
      minimumRetentionYears: minimumRetention(o.profile),
      autoPublish: s.autoPublish === true,
      branding: s.branding ?? {},
    };
  };

  registry.add(
    app,
    {
      method: "get",
      path: "/api/v1/settings/organization",
      summary: "The organization's profile, retention, automatic publishing, and branding",
      access: "read",
      mutating: false,
      tags: ["settings"],
    },
    async (c) => c.json(await read(ctx.principal(c).orgId)),
  );

  registry.add(
    app,
    {
      method: "put",
      path: "/api/v1/settings/organization",
      summary:
        "Change the profile, lengthen retention, turn automatic publishing on or off, or set the accent colour",
      access: "admin",
      stepUp: true,
      mutating: true,
      tags: ["settings"],
      body: Change,
    },
    async (c, body) => {
      const p = ctx.principal(c);
      await ctx.mutate(
        p.orgId,
        async (tx, audit) => {
          const [o] = await tx
            .select({ profile: organizations.profile, settings: organizations.settings })
            .from(organizations)
            .where(eq(organizations.id, p.orgId));
          if (o === undefined) throw new Problem(404, "Not found", "no such organization");
          const s = o.settings as Stored;
          const profile = body.profile ?? o.profile;
          const current = s.retentionYears ?? DEFAULT_RETENTION_YEARS;
          const retention = body.retentionYears ?? current;
          if (retention < current) {
            throw new Problem(
              409,
              "Conflict",
              `retention can only lengthen; it is ${current} years`,
            );
          }
          if (retention < minimumRetention(profile)) {
            throw new Problem(
              409,
              "Conflict",
              `the ${PROFILES[profile]?.name} profile needs at least ${minimumRetention(profile)} years`,
            );
          }
          const patch: Record<string, unknown> = {};
          if (body.retentionYears !== undefined) patch["retentionYears"] = body.retentionYears;
          if (body.autoPublish !== undefined) patch["autoPublish"] = body.autoPublish;
          if (body.branding !== undefined) patch["branding"] = body.branding;
          await tx
            .update(organizations)
            .set({
              profile,
              settings: sql`${organizations.settings} || ${JSON.stringify(patch)}::jsonb`,
            })
            .where(eq(organizations.id, p.orgId));
          await audit({
            action: "settings.organization.update",
            subject: `org:${p.orgId}`,
            data: JSON.parse(JSON.stringify(body)),
          });
        },
        actorOf(p),
      );
      return c.json(await read(p.orgId));
    },
  );
}
