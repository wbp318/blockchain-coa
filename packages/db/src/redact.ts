// What may leave the service in a log line, an alert, or an operator's email when something fails
// (docs/security.md). Errors from libraries carry more than they should:
// - an RPC client's error names the endpoint's URL, and providers put their API key in the path
//   or the query (`/v2/<key>`, `?apikey=`); viem removes only a `user:password@`;
// - a failed query's error lists the query's parameters, which can be emails, password and token
//   hashes, or a record's contents; PostgreSQL's own `detail` can quote a row's values.
// `redact` cuts URLs to their origin and drops query parameters; `describeError` gives an error's
// name, its redacted message, the same for each cause, and its stack frames, never its data.

const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>`)\]]+/gi;

/** One URL as its origin, with "/…" where a path or query was cut. */
function originOnly(raw: string): string {
  try {
    const u = new URL(raw);
    const cut = (u.pathname !== "/" && u.pathname !== "") || u.search !== "" || u.hash !== "";
    return `${u.origin}${cut ? "/…" : ""}`;
  } catch {
    return "[a URL]";
  }
}

/** Text with every URL cut to its origin and a failed query's parameters removed. */
export function redact(text: string): string {
  return text
    .replace(URL_IN_TEXT, (m) => {
      // Punctuation that ends the sentence is not part of the URL.
      const tail = /[.,;:!?]+$/.exec(m)?.[0] ?? "";
      return originOnly(m.slice(0, m.length - tail.length)) + tail;
    })
    .replace(/^(\s*params:).*$/gim, "$1 [redacted]");
}

/** An error's message, redacted, for an alert or a log field. */
export function errorMessage(e: unknown): string {
  return redact(e instanceof Error ? e.message : String(e));
}

/**
 * An error for the log: name and redacted message, each cause the same way (up to five), and the
 * stack's frames, which name code, not data. Never a property PostgreSQL or a library attached.
 */
export function describeError(e: unknown): string {
  const lines: string[] = [];
  let cur: unknown = e;
  for (let depth = 0; depth < 5 && cur !== undefined && cur !== null; depth++) {
    const head = cur instanceof Error ? `${cur.name}: ${errorMessage(cur)}` : errorMessage(cur);
    lines.push(depth === 0 ? head : `caused by ${head}`);
    if (depth === 0 && cur instanceof Error && cur.stack) {
      lines.push(...cur.stack.split("\n").filter((l) => /^\s+at /.test(l)));
    }
    cur = cur instanceof Error ? cur.cause : undefined;
  }
  return lines.join("\n");
}
