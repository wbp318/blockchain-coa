// `coa-agent watch-coas` against the real API (spec 9.6; plan P9.3): a PDF and its sidecar become
// a draft COA and move to processed/ with the answer; a pair waits for its sidecar and for both to
// be still; a refusal goes to failed/ with the reason; the folder is the queue through an outage;
// a lost answer does not make a second draft; and a name already in processed/ keeps pairs apart.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { coas } from "@vcoa/db";
import { describe, expect, test } from "vitest";
import { coaDraft, pdf } from "../../api/test/helpers.ts";
import { CoaWatcher, readSidecar } from "../src/watch-coas.ts";
import { age, lab, tempDir } from "./helpers.ts";

const MIN = 60_000;

async function setup() {
  const l = await lab();
  const key = await l.key(["coa:write", "read"]);
  const inbox = tempDir("inbox");
  const watcher = new CoaWatcher({
    dir: inbox,
    api: l.api(key),
    settleSeconds: 30,
    now: l.now,
    log: l.log,
  });
  /** Drop a PDF and, unless `sidecar` is null, its sidecar; both already still. */
  const drop = async (stem: string, sidecar: unknown = { draft: coaDraft() }, tag = stem) => {
    await writeFile(join(inbox, `${stem}.pdf`), pdf(tag));
    if (sidecar !== null) {
      await writeFile(
        join(inbox, `${stem}.json`),
        typeof sidecar === "string" ? sidecar : JSON.stringify(sidecar),
      );
      await age(join(inbox, `${stem}.json`), l.now() - MIN);
    }
    await age(join(inbox, `${stem}.pdf`), l.now() - MIN);
  };
  const rows = () => l.env.db.withOrg(l.env.orgId, (tx) => tx.select().from(coas));
  return { l, inbox, watcher, drop, rows };
}

describe("watch-coas", () => {
  test("a PDF and its sidecar become a draft COA, then move to processed with the answer", async () => {
    const { inbox, watcher, drop, rows } = await setup();
    await drop("R-2026-001");
    const r = await watcher.pass();
    expect(r.failed).toEqual([]);
    expect(r.uploaded).toHaveLength(1);
    const coaId = r.uploaded[0]?.coaId as string;

    expect(readdirSync(inbox).sort()).toEqual(["processed"]);
    expect(readdirSync(join(inbox, "processed")).sort()).toEqual([
      "R-2026-001.json",
      "R-2026-001.pdf",
      "R-2026-001.result.json",
    ]);
    const result = JSON.parse(
      readFileSync(join(inbox, "processed", "R-2026-001.result.json"), "utf8"),
    );
    expect(result).toMatchObject({ coaId, state: "draft" });

    const [row] = await rows();
    expect(row).toMatchObject({ coaId, state: "draft" });
    expect(row?.fileSha256).toBe(createHash("sha256").update(pdf("R-2026-001")).digest("hex"));
    expect(row?.draft).toMatchObject({ report: { number: "R-2026-001" } });
  });

  test("a PDF waits for its sidecar, and both for the settle time", async () => {
    const { l, inbox, watcher, drop, rows } = await setup();
    await drop("R-1", null);
    expect((await watcher.pass()).waiting).toEqual(["R-1.pdf"]);
    // The sidecar arrives, written just now: still settling.
    await writeFile(join(inbox, "R-1.json"), JSON.stringify({ draft: coaDraft() }));
    await age(join(inbox, "R-1.json"), l.now());
    expect((await watcher.pass()).waiting).toEqual(["R-1.pdf"]);
    expect(await rows()).toHaveLength(0);
    l.env.clock.advance(31);
    expect((await watcher.pass()).uploaded).toHaveLength(1);
  });

  test("a pair the agent or the API refuses goes to failed with the reason", async () => {
    const { inbox, watcher, drop, rows } = await setup();
    await drop("bad-json", "{ not json");
    await drop("typo", { draft: coaDraft(), intakeID: "x" });
    await drop("refused", { draft: { report: "not an object" } });
    const r = await watcher.pass();
    expect(r.uploaded).toEqual([]);
    expect(r.failed.map((f) => f.pdf).sort()).toEqual(["bad-json.pdf", "refused.pdf", "typo.pdf"]);
    const why = (stem: string) =>
      JSON.parse(readFileSync(join(inbox, "failed", `${stem}.error.json`), "utf8"));
    expect(why("bad-json").error).toBe("the sidecar is not JSON");
    expect(why("typo").error).toBe("unknown sidecar fields: intakeID");
    expect(why("refused")).toMatchObject({ status: 400 });
    expect(readdirSync(join(inbox, "failed"))).toHaveLength(9);
    expect(await rows()).toHaveLength(0);
  });

  test("the folder is the queue: files stay while the API is out of reach", async () => {
    const { l, inbox, watcher, drop, rows } = await setup();
    await drop("R-1");
    await drop("R-2");
    l.network = "down";
    const down = await watcher.pass();
    expect(down).toMatchObject({ uploaded: [], failed: [], unavailable: true });
    expect(readdirSync(inbox).sort()).toEqual(["R-1.json", "R-1.pdf", "R-2.json", "R-2.pdf"]);
    l.network = "up";
    expect((await watcher.pass()).uploaded).toHaveLength(2);
    expect(await rows()).toHaveLength(2);
  });

  test("an answer lost on the way back makes no second draft", async () => {
    const { l, inbox, watcher, drop, rows } = await setup();
    await drop("R-1");
    l.network = "lose";
    expect(await watcher.pass()).toMatchObject({ uploaded: [], unavailable: true });
    expect(existsSync(join(inbox, "R-1.pdf"))).toBe(true);
    l.network = "up";
    expect((await watcher.pass()).uploaded).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
  });

  test("a name already in processed: the next pair moves in under a new one, together", async () => {
    const { inbox, watcher, drop } = await setup();
    await drop("R-1", { draft: coaDraft() }, "first");
    await watcher.pass();
    await drop("R-1", { draft: coaDraft() }, "second");
    await watcher.pass();
    expect(readdirSync(join(inbox, "processed")).sort()).toEqual([
      "R-1-2.json",
      "R-1-2.pdf",
      "R-1-2.result.json",
      "R-1.json",
      "R-1.pdf",
      "R-1.result.json",
    ]);
  });

  test("sidecar rules", () => {
    expect(readSidecar("[]")).toBe("the sidecar is not an object");
    expect(readSidecar("{}")).toBe("the sidecar needs a draft object");
    expect(readSidecar('{"draft":{},"coaId":7}')).toBe("coaId must be text");
    expect(readSidecar('{"draft":{},"stamp":"corner"}')).toEqual({ draft: {}, stamp: "corner" });
  });
});
