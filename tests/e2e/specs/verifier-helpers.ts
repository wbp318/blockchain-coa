// What every verifier page in the browser tests must satisfy: no request to a host other than the
// lab's verification host and the RPC endpoint, no Content Security Policy violation, and no
// accessibility violation.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Every host the page contacts, every request body, and every CSP violation, while it runs. */
export function watch(page: Page) {
  const seen = { hosts: new Set<string>(), bodies: [] as string[], csp: [] as string[] };
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "http:" || u.protocol === "https:") seen.hosts.add(u.host);
    const body = r.postData();
    if (body) seen.bodies.push(body);
  });
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) seen.csp.push(m.text());
  });
  return seen;
}

export async function expectClean(page: Page, seen: ReturnType<typeof watch>, rpc: string) {
  const allowed = new Set([new URL(page.url()).host, new URL(rpc).host]);
  expect(
    [...seen.hosts].filter((h) => !allowed.has(h)),
    "requests to other hosts",
  ).toEqual([]);
  expect(seen.csp, "CSP violations").toEqual([]);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.length}`),
    "accessibility violations",
  ).toEqual([]);
}
