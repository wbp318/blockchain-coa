// The public verifier in a phone-sized browser against the whole local stack (plans P5.7, P5.8).
// Every verdict; and on every page: no request to a host other than the lab's verification host
// and the RPC endpoint, no Content Security Policy violation, and no accessibility violation.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

interface Scenarios {
  VALID: string;
  VALID_SUPERSEDED: string;
  SUCCESSOR: string;
  REVOKED: string;
  INVALID: string;
  PENDING: string;
  validFile: string;
  unknownFile: string;
  rpc: string;
}

let s: Scenarios;
test.beforeAll(async ({ request }) => {
  s = (await (await request.get("/__e2e/scenarios")).json()) as Scenarios;
});

const HEADING: Record<string, string> = {
  VALID: "Authentic and current",
  VALID_SUPERSEDED: "Authentic, but replaced",
  REVOKED: "Withdrawn by the lab",
  PENDING: "Recording in progress",
  INVALID: "Does not match the lab's record",
  NOT_FOUND: "Not on record",
  ERROR: "Could not check",
};

/** Every host the page contacts, every request body, and every CSP violation, while it runs. */
function watch(page: Page) {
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

async function expectClean(page: Page, seen: ReturnType<typeof watch>) {
  const allowed = new Set([new URL(page.url()).host, new URL(s.rpc).host]);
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

const verdict = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

for (const name of ["VALID", "VALID_SUPERSEDED", "REVOKED", "INVALID", "PENDING"] as const) {
  test(`a link: ${name}`, async ({ page }) => {
    const seen = watch(page);
    await page.goto(`/v/${s[name]}`);
    await expect(verdict(page, HEADING[name] as string)).toBeVisible();
    // Wait for the extended checks, then check the finished page.
    await expect(page.getByText("Checking batch history and the rest…")).toHaveCount(0);
    await expectClean(page, seen);
  });
}

test("the QR form of the link, uppercase, lands on the same result", async ({ page }) => {
  await page.goto(`/V/${s.VALID}`);
  await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
});

test("in Spanish", async ({ page }) => {
  await page.goto(`/v/${s.VALID}?lang=es`);
  await expect(verdict(page, "Auténtico y vigente")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("a replaced COA links to its correction", async ({ page }) => {
  await page.goto(`/v/${s.VALID_SUPERSEDED}`);
  await page.getByRole("link", { name: "Open the corrected COA" }).click();
  await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
  expect(page.url()).toContain(s.SUCCESSOR);
});

test("the document: the PDF is drawn, and only after the reader asks", async ({ page }) => {
  const seen = watch(page);
  await page.goto(`/v/${s.VALID}`);
  await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("button", { name: "View the PDF" }).click();
  await expect(page.locator(".pdf canvas")).toHaveCount(1);
  await expectClean(page, seen);
});

test.describe("a file", () => {
  const drop = async (page: Page, base64: string) => {
    await page.goto("/");
    await page.locator('input[type="file"]').setInputFiles({
      name: "coa.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(base64, "base64"),
    });
  };

  test("the recorded file is VALID, and is never sent anywhere", async ({ page }) => {
    const seen = watch(page);
    await drop(page, s.validFile);
    await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
    const marker = "Verified COA test document";
    expect(seen.bodies.filter((b) => b.includes(marker) || b.includes("%PDF"))).toEqual([]);
    await expectClean(page, seen);
  });

  test("a file no lab recorded is NOT_FOUND", async ({ page }) => {
    await drop(page, s.unknownFile);
    await expect(verdict(page, HEADING["NOT_FOUND"] as string)).toBeVisible();
  });

  test("with the lab's API switched off, the file check still works; a link cannot", async ({
    page,
    request,
  }) => {
    await request.get("/__e2e/api?on=0");
    try {
      await drop(page, s.validFile);
      await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
      await page.goto(`/v/${s.VALID}`);
      await expect(verdict(page, HEADING["ERROR"] as string)).toBeVisible();
    } finally {
      await request.get("/__e2e/api?on=1");
    }
  });
});

// Phase 7's done-when (plan P7.5): a batch with two intakes and three COAs, one superseded, shown
// correctly from the chain alone with the lab's server switched off. The reader saved the proof
// bundle from the verification page while the server was up, and drops it in later.
test("a batch's history from the chain alone, with the lab's server off", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const b = (await (await request.post("/__e2e/batch")).json()) as { link: string };
  const history = page.locator("section", {
    has: page.getByRole("heading", { name: "Batch history" }),
  });
  const items = history.locator("ol.timeline li");
  const expectBatch = async () => {
    await expect(
      history.getByText(
        "This lab recorded 2 samples and 3 COAs for this batch. Of these: 1 replaced.",
      ),
    ).toBeVisible();
    await expect(items).toHaveCount(5);
    for (const [text, n] of [
      [/Sample received · compliance$/, 1],
      [/Sample received · retest$/, 1],
      [/COA issued · compliance · replaced$/, 1],
      [/COA issued · retest · this COA$/, 1],
      [/COA issued · compliance$/, 1],
    ] as const) {
      await expect(items.filter({ hasText: text })).toHaveCount(n);
    }
    await expect(page.getByText(/did not supply a valid batch proof/)).toHaveCount(0);
  };

  // With the server up: the retest's COA by its link, and its proof bundle saved.
  await page.goto(b.link);
  await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
  await expectBatch();
  await page.getByText("Technical details").click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download the proof bundle" }).click();
  const file = await download;
  const saved = {
    name: file.suggestedFilename(),
    mimeType: "application/json",
    buffer: readFileSync(await file.path()),
  };
  expect(saved.name).toBe("coa-bundle.json");

  await request.get("/__e2e/api?on=0");
  try {
    const seen = watch(page);
    const asked: string[] = [];
    page.on("request", (r) => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith("/public/")) asked.push(path);
    });
    await page.goto("/");
    await expect(page.getByText(/Saved a proof bundle \(\.json\)/)).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(saved);
    await expect(verdict(page, HEADING["VALID"] as string)).toBeVisible();
    await expectBatch();
    // Nothing asked of the lab's API; the chain was read. (The domain check still tries the
    // lab's .well-known file, and only warns that it is unreachable, as spec 6.5 says.)
    expect(asked).toEqual([]);
    expect([...seen.hosts]).toEqual(expect.arrayContaining([new URL(s.rpc).host]));
    await expectClean(page, seen);
  } finally {
    await request.get("/__e2e/api?on=1");
  }
});
