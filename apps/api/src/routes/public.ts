// Public endpoints (spec 9.2) at <verifyBaseUrl>/public/v1 on the verification host: no
// authentication, rate-limited, Access-Control-Allow-Origin: *. A bundle can carry names as
// printed on the COA, so COA responses are Cache-Control: private and reachable only by whoever
// holds the link, the record hash, or the file; and none of it is for search engines (T16).
import { HASH_RE, normalizeId26, periodBounds, transparencyProof } from "@vcoa/core";
import {
  chainRecords,
  coas,
  evidenceBatches,
  evidenceLeaves,
  lotParties,
  organizations,
  statementDocs,
  type Tx,
} from "@vcoa/db";
import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { cors } from "hono/cors";
import type { Ctx } from "../app.ts";
import { clientAddress } from "../client.ts";
import { coaBundle } from "../coas/bundle.ts";
import { type Env, Problem, problemResponse } from "../http.ts";
import { publishedIssuerMetadata } from "../issuer.ts";
import { orgContext } from "../org.ts";
import { makeLimiter } from "../rate-limit.ts";
import { publishedSeal, publishedSeals, sealLogs } from "../seals.ts";
import { servedReport } from "../transparency.ts";

export const isPublicPath = (path: string): boolean =>
  path.startsWith("/public/") || path.startsWith("/.well-known/");

/** States whose bundle is served: issued, including superseded and revoked (6.6). */
const SERVED = ["approved", "recorded", "superseded", "revoked"];

const PRIVATE = { "cache-control": "private" };
const SHARED = { "cache-control": "public, max-age=300" };

type Org = typeof organizations.$inferSelect;

export function publicRoutes(ctx: Ctx): void {
  const { app, registry, db, config, now, storage } = ctx;
  const limiter = makeLimiter(
    config.rateLimitStore,
    db,
    "public",
    config.publicRateLimit.max,
    config.publicRateLimit.windowSeconds,
    now,
  );

  const clientKey = (c: Context<Env>): string => clientAddress(c, config.trustProxy);

  for (const path of ["/public/*", "/.well-known/*"]) {
    app.use(path, cors({ origin: "*", allowMethods: ["GET", "HEAD", "OPTIONS"], maxAge: 86400 }));
    app.use(path, async (c, next) => {
      if (c.req.method !== "OPTIONS") {
        const wait = await limiter.hit(clientKey(c));
        if (wait !== undefined) {
          const res = problemResponse(
            c,
            new Problem(429, "Too many requests", `try again in ${wait} s`),
          );
          res.headers.set("retry-after", String(wait));
          res.headers.set("x-robots-tag", "noindex");
          return res;
        }
      }
      await next();
      c.res.headers.set("x-robots-tag", "noindex");
    });
  }

  // The host only chooses whose public data is served, which anyone may ask for by that host.
  const first = (v: string | undefined) => v?.split(",")[0]?.trim() || undefined;

  /** The organization this verification host serves (one per host in version 1). */
  const orgFor = async (c: Context<Env>): Promise<Org> => {
    const host = (
      (config.trustProxy ? first(c.req.header("x-forwarded-host")) : undefined) ??
      c.req.header("host") ??
      new URL(c.req.url).host
    ).toLowerCase();
    const [org] = await db.asSystem((tx) =>
      tx
        .select()
        .from(organizations)
        .where(sql`verify_host(${organizations.verifyBaseUrl}) = ${host}`),
    );
    if (org === undefined)
      throw new Problem(404, "Not found", "no issuer is served from this host");
    return org;
  };

  /** The newest served COA matching `where`; 404 if none, 410 if the lab unpublished it. */
  const servedCoa = async (tx: Tx, where: SQL) => {
    const [row] = await tx
      .select()
      .from(coas)
      .where(and(where, inArray(coas.state, SERVED)))
      .orderBy(desc(coas.approvedAt))
      .limit(1);
    if (row === undefined) throw new Problem(404, "Not found", "no such COA");
    if (row.unpublishedAt !== null) {
      throw new Problem(410, "Gone", "the lab has unpublished this COA");
    }
    return row;
  };

  const coaIdWhere = (c: Context<Env>) => {
    const id = normalizeId26(c.req.param("coaId") ?? "");
    if (id === undefined) throw new Problem(404, "Not found", "no such COA");
    return eq(coas.coaId, id);
  };

  const hashParam = (c: Context<Env>, name: string) => {
    const h = (c.req.param(name) ?? "").toLowerCase();
    if (!HASH_RE.test(h)) throw new Problem(400, "Bad request", `${name} is 64 hex digits`);
    return h;
  };

  const bundleBy = (summary: string, path: string, where: (c: Context<Env>) => SQL) =>
    registry.add(
      app,
      { method: "get", path, summary, access: "public", mutating: false, tags: ["public"] },
      async (c) => {
        const org = await orgFor(c);
        const bundle = await db.withOrg(org.id, async (tx) =>
          coaBundle(tx, ctx.secrets, org.id, await servedCoa(tx, where(c))),
        );
        return c.json(bundle, 200, PRIVATE);
      },
    );

  bundleBy("The proof bundle for a verification link", "/public/v1/coas/:coaId", coaIdWhere);
  bundleBy(
    "The bundle for a record hash; how a verifier opens the successor of a superseded COA",
    "/public/v1/coas/by-record/:recordHash",
    (c) => eq(coas.recordHash, hashParam(c, "recordHash")),
  );
  bundleBy(
    "The bundle for a file's SHA-256, for someone who holds the file",
    "/public/v1/coas/by-file/:sha256",
    (c) => eq(coas.fileSha256, hashParam(c, "sha256")),
  );

  // A bale's proof (spec 6.4), for the reader of a bale tag whose QR leads to the verifier's /bale
  // page: the evidence proof of a leaf the served COA lists, once its batch's root is on-chain, in
  // the file the page reads. Reachable only by whoever holds both the COA's id and the leaf's
  // fingerprint, and only for a leaf the COA's record lists.
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/coas/:coaId/evidence/:leafHash",
      summary:
        "The evidence proof of one leaf (a bale) that a COA lists, as the verifier's bale page reads it; 409 while the leaf's root is not on-chain",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const leafHash = hashParam(c, "leafHash");
      const found = await db.withOrg(org.id, async (tx) => {
        const coa = await servedCoa(tx, coaIdWhere(c));
        const listed = (coa.record as { evidence?: { leaf: string }[] } | null)?.evidence ?? [];
        if (!listed.some((e) => e.leaf === leafHash)) return undefined;
        const [row] = await tx
          .select({ proof: evidenceLeaves.proof, batchState: evidenceBatches.state })
          .from(evidenceLeaves)
          .leftJoin(evidenceBatches, eq(evidenceBatches.id, evidenceLeaves.batchId))
          .where(and(eq(evidenceLeaves.orgId, org.id), eq(evidenceLeaves.leafHash, leafHash)));
        return row === undefined ? undefined : { coaId: coa.coaId, ...row };
      });
      if (found === undefined) throw new Problem(404, "Not found", "no such evidence on this COA");
      if (
        found.proof === null ||
        (found.batchState !== "recorded" && found.batchState !== "finalized")
      ) {
        throw new Problem(409, "Not recorded yet", "the leaf's batch root is not on-chain yet");
      }
      return c.json(
        { type: "bale-proof", v: 1, coaId: found.coaId, proof: found.proof },
        200,
        PRIVATE,
      );
    },
  );

  // A lot's parties (spec 14.1): the list the lot authority vouches for, once its Statement is
  // on-chain and while it has not been replaced. A verifier believes the list only if the chain
  // says so, so this host cannot add a party; 404 when the authority has set none.
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/lots/:batchRef/parties",
      summary: "The list of a lot's parties this issuer, as lot authority, has recorded (14.1)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const batchRef = hashParam(c, "batchRef");
      const doc = await db.withOrg(org.id, async (tx) => {
        const [row] = await tx
          .select({ document: lotParties.document })
          .from(lotParties)
          .innerJoin(chainRecords, eq(chainRecords.recordHash, lotParties.recordHash))
          .where(and(eq(lotParties.batchRef, batchRef), eq(lotParties.state, "active")))
          .orderBy(desc(lotParties.createdAt))
          .limit(1);
        return row?.document;
      });
      if (doc === undefined) throw new Problem(404, "Not found", "no list of parties for this lot");
      return c.json(doc, 200, PRIVATE);
    },
  );

  // A regulator's list of licensed labs (spec 14.1): the list this issuer, as regulator, has
  // recorded, once its Statement is on-chain and while it has not been replaced. A verifier
  // believes it only if the chain says so, so this host cannot add a lab; 404 when none is set.
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/licensed-labs",
      summary: "The list of licensed labs this issuer, as regulator, has recorded (14.1)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const doc = await db.withOrg(org.id, async (tx) => {
        const [row] = await tx
          .select({ document: statementDocs.document })
          .from(statementDocs)
          .innerJoin(chainRecords, eq(chainRecords.recordHash, statementDocs.recordHash))
          .where(and(eq(statementDocs.type, "licensed-labs"), eq(statementDocs.state, "active")))
          .orderBy(desc(statementDocs.createdAt))
          .limit(1);
        return row?.document;
      });
      if (doc === undefined) throw new Problem(404, "Not found", "no list of licensed labs");
      return c.json(doc, 200, PRIVATE);
    },
  );

  // A brand's acknowledgment of a COA (spec 14.2): what the brand, as an issuer, says of it, once its
  // Statement is on-chain and while it has not been withdrawn or replaced. A verifier that knows the
  // brand believes it only if the chain says so; 404 when the brand has none.
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/acknowledgments/:recordHash",
      summary: "The acknowledgment this issuer, as a brand, has recorded of a COA (14.2)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const recordHash = hashParam(c, "recordHash");
      const doc = await db.withOrg(org.id, async (tx) => {
        const [row] = await tx
          .select({ document: statementDocs.document })
          .from(statementDocs)
          .innerJoin(chainRecords, eq(chainRecords.recordHash, statementDocs.recordHash))
          .where(
            and(
              eq(statementDocs.type, "brand-ack"),
              eq(statementDocs.subject, recordHash),
              eq(statementDocs.state, "active"),
            ),
          )
          .orderBy(desc(statementDocs.createdAt))
          .limit(1);
        return row?.document;
      });
      if (doc === undefined) throw new Problem(404, "Not found", "no acknowledgment of this COA");
      return c.json(doc, 200, PRIVATE);
    },
  );

  // Transparency reports (spec 14.3): a finished month's report, the leaves it commits to, and the
  // proof that one COA is among them. Each only once the report's Statement is on-chain and while it
  // is the report in force; a verifier believes the report only if the chain says so.
  const reportFor = async (c: Context) => {
    const org = await orgFor(c);
    const period = c.req.param("period") ?? "";
    if (periodBounds(period) === undefined)
      throw new Problem(400, "Bad request", "a period is YYYY-MM");
    const served = await db.withOrg(org.id, (tx) => servedReport(tx, period));
    if (served === undefined)
      throw new Problem(404, "Not found", "no transparency report for this month");
    return { period, ...served };
  };
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/transparency/:period",
      summary: "A month's transparency report this issuer has recorded (14.3)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => c.json((await reportFor(c)).doc, 200, PRIVATE),
  );
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/transparency/:period/leaves",
      summary:
        "The leaves a month's transparency report commits to: each COA's record hash and outcome flags (14.3)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const { period, leaves } = await reportFor(c);
      return c.json({ type: "transparency-leaves", v: 1, period, leaves }, 200, PRIVATE);
    },
  );
  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/transparency/:period/proof/:recordHash",
      summary:
        "The proof that a COA is counted in a month's transparency report; 404 if it is not (14.3)",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const { period, leaves } = await reportFor(c);
      const hash = hashParam(c, "recordHash");
      const proof = transparencyProof(period, leaves, hash);
      if (proof === undefined)
        throw new Problem(404, "Not found", "this COA is not counted in the month's report");
      return c.json(proof, 200, PRIVATE);
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/coas/:coaId/file",
      summary: "The exact file bytes of a COA",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const row = await db.withOrg(org.id, (tx) => servedCoa(tx, coaIdWhere(c)));
      const bytes = row.fileKey === null ? undefined : await storage.get(row.fileKey);
      if (bytes === undefined) throw new Error(`stored file for COA ${row.coaId} is missing`);
      return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
        ...PRIVATE,
        "content-type": "application/pdf",
      });
    },
  );

  // Seals (8.5, 9.2): every seal document, and each seal's ordered logs, for anyone to mirror and
  // check against the records chain. Public by design: logs and seals are public already.
  const sealerFor = async (org: Org) => {
    const { sealer } = await db.withOrg(org.id, (tx) => orgContext(tx, org.id));
    if (sealer === undefined) throw new Problem(404, "Not found", "this issuer does not seal");
    return sealer;
  };

  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/seals",
      summary:
        "Every recorded seal document of this issuer, oldest first, with its seal transaction",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const sealer = await sealerFor(org);
      const rows = await db.withOrg(org.id, (tx) => publishedSeals(tx, sealer));
      return c.json(
        {
          sealer,
          seals: rows.map((r) => ({
            sealHash: r.sealHash,
            seal: r.document,
            txHash: r.txHash,
            recordedAt: r.recordedAt?.toISOString() ?? null,
            final: r.state === "finalized",
          })),
        },
        200,
        SHARED,
      );
    },
  );

  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/seals/:sealHash",
      summary: "One seal document with its ordered list of logs, which rebuild its root",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      const sealer = await sealerFor(org);
      const sealHash = hashParam(c, "sealHash");
      const body = await db.withOrg(org.id, async (tx) => {
        const row = await publishedSeal(tx, sealer, sealHash);
        if (row === undefined) throw new Problem(404, "Not found", "no such seal");
        return {
          sealHash,
          seal: row.document,
          anchor: { ...sealer, txHash: row.txHash },
          recordedAt: row.recordedAt?.toISOString() ?? null,
          final: row.state === "finalized",
          logs: await sealLogs(tx, sealHash),
        };
      });
      return c.json(body, 200, SHARED);
    },
  );

  for (const path of ["/public/v1/issuer", "/.well-known/coa-issuer.json"]) {
    registry.add(
      app,
      {
        method: "get",
        path,
        summary: "The issuer metadata document (spec 6.5)",
        access: "public",
        mutating: false,
        tags: ["public"],
      },
      async (c) => {
        const org = await orgFor(c);
        let doc: unknown;
        try {
          doc = publishedIssuerMetadata(org.settings);
        } catch (e) {
          if (e instanceof Problem)
            throw new Problem(404, "Not found", "no issuer metadata is published");
          throw e;
        }
        return c.json(doc, 200, SHARED);
      },
    );
  }

  registry.add(
    app,
    {
      method: "get",
      path: "/public/v1/config",
      summary: "Chain, registry, issuerId, and suggested RPC endpoints, as hints",
      access: "public",
      mutating: false,
      tags: ["public"],
    },
    async (c) => {
      const org = await orgFor(c);
      return c.json(
        {
          chainId: org.chainId,
          registry: org.registry,
          issuerId: org.issuerId,
          rpc: config.rpcHints[org.chainId] ?? [],
        },
        200,
        SHARED,
      );
    },
  );
}
