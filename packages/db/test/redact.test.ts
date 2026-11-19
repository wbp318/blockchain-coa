// What an error may carry into a log or an alert (docs/security.md): no RPC provider's key, no
// query parameters, no PostgreSQL detail.
import { describe, expect, test } from "vitest";
import { describeError, errorMessage, redact } from "../src/redact.ts";

describe("redacting errors", () => {
  test("a URL keeps only its origin: keys in the path, the query, or the user part are cut", () => {
    expect(redact("URL: https://base-mainnet.g.alchemy.com/v2/AbC123secret")).toBe(
      "URL: https://base-mainnet.g.alchemy.com/…",
    );
    expect(redact("at wss://mainnet.infura.io/ws/v3/0123456789abcdef, then")).toBe(
      "at wss://mainnet.infura.io/…, then",
    );
    expect(redact("GET https://rpc.example/?apikey=s3cret failed")).toBe(
      "GET https://rpc.example/… failed",
    );
    expect(redact("https://user:pass@rpc.example")).toBe("https://rpc.example");
    expect(redact("(https://rpc.example/key)")).toBe("(https://rpc.example/…)");
    // Nothing to cut.
    expect(redact("connection refused by https://rpc.example")).toBe(
      "connection refused by https://rpc.example",
    );
  });

  test("a failed query's parameters are dropped", () => {
    const e = new Error(
      'Failed query: insert into "users" ("email", "password_hash") values ($1, $2)\nparams: sam@lab.example,scrypt$abc',
    );
    expect(errorMessage(e)).toBe(
      'Failed query: insert into "users" ("email", "password_hash") values ($1, $2)\nparams: [redacted]',
    );
  });

  test("described for a log: name, redacted message and causes, stack frames, no attached data", () => {
    const pg = Object.assign(
      new Error('duplicate key value violates unique constraint "users_email"'),
      {
        name: "DatabaseError",
        detail: "Key (email)=(sam@lab.example) already exists.",
      },
    );
    const e = new Error("Failed query: select 1\nparams: secret-value", { cause: pg });
    const out = describeError(e);
    expect(out).toMatch(/^Error: Failed query: select 1\nparams: \[redacted\]\n\s+at /);
    expect(out).toContain(
      'caused by DatabaseError: duplicate key value violates unique constraint "users_email"',
    );
    expect(out).not.toContain("secret-value");
    expect(out).not.toContain("sam@lab.example");
    expect(describeError("a string")).toBe("a string");
  });
});
