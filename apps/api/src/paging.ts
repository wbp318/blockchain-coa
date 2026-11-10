// Keyset pagination for lists ordered newest first by (created_at, id). The cursor is opaque to
// clients: base64url of [createdAt, id] from the last item of the previous page.
import { z } from "zod";
import { Problem } from "./http.ts";

const Cursor = z.tuple([z.iso.datetime(), z.string().min(1)]);

export const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString("base64url");

export function decodeCursor(s: string): [Date, string] {
  try {
    const [at, id] = Cursor.parse(JSON.parse(Buffer.from(s, "base64url").toString("utf8")));
    return [new Date(at), id];
  } catch {
    throw new Problem(400, "Bad request", "invalid cursor");
  }
}

export const LimitSchema = z.coerce.number().int().min(1).max(200).default(50);

/** Parse a query string with a schema, as a 400 listing the issues. */
export function parseQuery<S extends z.ZodType>(schema: S, query: unknown): z.infer<S> {
  const q = schema.safeParse(query);
  if (!q.success) {
    throw new Problem(400, "Bad request", "invalid query", {
      issues: q.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return q.data;
}

/** A page from `limit + 1` rows: the first `limit`, and a cursor when there were more. */
export function page<T>(
  rows: T[],
  limit: number,
  key: (row: T) => [Date, string],
): { items: T[]; next?: string } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  if (rows.length <= limit || last === undefined) return { items };
  return { items, next: encodeCursor(...key(last)) };
}
