import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { createApi } from "../src/api.ts";
import { SessionWarning, timeLeft, WARN_BEFORE_MS } from "../src/session-warning.tsx";

describe("the session warning", () => {
  test("says the time left in whole minutes, never ticking seconds", () => {
    expect(timeLeft(5 * 60_000)).toBe("5 minutes");
    expect(timeLeft(4 * 60_000 + 1)).toBe("5 minutes");
    expect(timeLeft(2 * 60_000)).toBe("2 minutes");
    expect(timeLeft(61_000)).toBe("2 minutes");
    expect(timeLeft(60_000)).toBe("less than a minute");
    expect(timeLeft(1000)).toBe("less than a minute");
  });

  test("warns five minutes before the end", () => {
    expect(WARN_BEFORE_MS).toBe(300_000);
  });

  test("is a closed dialog until it is time: nothing in the page for a screen reader to read", () => {
    const api = createApi({ fetch: (async () => new Response("{}")) as typeof fetch });
    const html = renderToStaticMarkup(
      <SessionWarning
        api={api}
        expiresAt={new Date(Date.now() + 3600_000).toISOString()}
        onExtended={() => {}}
        onSignOut={() => {}}
      />,
    );
    expect(html).toContain("<dialog");
    expect(html).not.toContain("Your session is ending");
  });
});
