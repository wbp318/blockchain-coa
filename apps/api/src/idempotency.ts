// Idempotency keys (spec 9.2). A write sent again with the same Idempotency-Key gets the first
// answer instead of acting twice, which is what makes a retry after a timeout safe.
//   - A key belongs to one caller (user or API key) in one organization, and lasts 24 hours.
//   - The same key with a different request (method, path, or body) is a 422.
//   - While the first request runs, a repeat is a 409.
//   - A finished request's answer, success or 4xx, is replayed with Idempotent-Replayed: true.
//     A 5xx is not kept, so the client can retry.
// The key is claimed before the handler runs and filled in after, in separate transactions: if
// the process dies in between, the key stays "in progress" and answers 409 until it expires.
import { createHash } from "node:crypto";
import { type Database, idempotencyKeys } from "@vcoa/db";
import { and, eq, lt } from "drizzle-orm";
import type { Context } from "hono";
import { type Env, Problem, problemResponse, type RouteInfo } from "./http.ts";

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
const KEY_RE = /^[!-~]{1,255}$/;
const TTL_MS = 24 * 3600 * 1000;
const PENDING = 0;

/**
 * The first answer, to give again. Text as it was; anything else (an audit package's zip) in
 * base64, since text would not survive it. A download keeps its file name.
 */
interface Stored {
  contentType: string;
  body?: string;
  base64?: string;
  disposition?: string;
}

const isText = (contentType: string) =>
  /^(text\/|application\/(json|problem\+json)\b)/.test(contentType);

export async function withIdempotency(
  c: Context<Env>,
  db: Database,
  orgId: string,
  actor: string,
  key: string,
  body: Uint8Array,
  now: Date,
  run: () => Promise<Response>,
): Promise<Response> {
  if (!KEY_RE.test(key)) {
    throw new Problem(
      400,
      "Bad request",
      `${IDEMPOTENCY_HEADER} is 1 to 255 printable ASCII characters`,
    );
  }
  const scoped = `${actor}:${key}`;
  const requestHash = createHash("sha256")
    .update(`${c.req.method}\n${c.req.path}\n`)
    .update(body)
    .digest("hex");
  const where = eq(idempotencyKeys.key, scoped);

  const existing = await db.withOrg(orgId, async (tx) => {
    await tx
      .delete(idempotencyKeys)
      .where(and(where, lt(idempotencyKeys.createdAt, new Date(now.getTime() - TTL_MS))));
    const claimed = await tx
      .insert(idempotencyKeys)
      .values({
        orgId,
        key: scoped,
        requestHash,
        statusCode: PENDING,
        response: {},
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    if (claimed.length > 0) return undefined;
    const [row] = await tx.select().from(idempotencyKeys).where(where);
    return row;
  });

  if (existing !== undefined) {
    if (existing.requestHash !== requestHash) {
      throw new Problem(
        422,
        "Idempotency key reused",
        `this ${IDEMPOTENCY_HEADER} was used for a different request`,
      );
    }
    if (existing.statusCode === PENDING) {
      throw new Problem(
        409,
        "Request in progress",
        `the first request with this ${IDEMPOTENCY_HEADER} has not finished; if it was interrupted, check the resource and use a new key`,
      );
    }
    const stored = existing.response as Stored;
    return new Response(
      stored.base64 === undefined ? (stored.body ?? "") : Buffer.from(stored.base64, "base64"),
      {
        status: existing.statusCode,
        headers: {
          "content-type": stored.contentType,
          ...(stored.disposition ? { "content-disposition": stored.disposition } : {}),
          "idempotent-replayed": "true",
        },
      },
    );
  }

  let res: Response;
  try {
    res = await run();
  } catch (e) {
    if (!(e instanceof Problem) || e.status >= 500) {
      await release(db, orgId, scoped);
      throw e;
    }
    res = problemResponse(c, e);
  }
  if (res.status >= 500) {
    await release(db, orgId, scoped);
    return res;
  }
  const contentType = res.headers.get("content-type") ?? "application/json";
  const disposition = res.headers.get("content-disposition");
  const stored: Stored = {
    contentType,
    ...(isText(contentType)
      ? { body: await res.clone().text() }
      : { base64: Buffer.from(await res.clone().arrayBuffer()).toString("base64") }),
    ...(disposition ? { disposition } : {}),
  };
  await db.withOrg(orgId, (tx) =>
    tx.update(idempotencyKeys).set({ statusCode: res.status, response: stored }).where(where),
  );
  return res;
}

async function release(db: Database, orgId: string, key: string) {
  await db.withOrg(orgId, (tx) => tx.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key)));
}

/**
 * What a request says, as bytes to hash. JSON as sent. Multipart by its fields, since every
 * client picks a random boundary: each field's name and value, a file by its name and SHA-256.
 */
export async function requestContent(
  c: Context<Env>,
  info: Pick<RouteInfo, "body">,
): Promise<Uint8Array> {
  if (info.body !== undefined) return new TextEncoder().encode(await c.req.text()); // parsed: cached
  if (!(c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
    return new Uint8Array(await c.req.raw.clone().arrayBuffer());
  }
  const form = await c.req.raw.clone().formData();
  const parts: string[] = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") {
      parts.push(JSON.stringify([name, value]));
    } else {
      const digest = createHash("sha256")
        .update(new Uint8Array(await value.arrayBuffer()))
        .digest("hex");
      parts.push(JSON.stringify([name, "file", value.name, digest]));
    }
  }
  return new TextEncoder().encode(parts.sort().join(","));
}
