// Stamped COAs through the API (spec 6.8; plan P6.9): the publisher uploads the original with
// stamp=page or stamp=corner; the service checks the original's hash, stamps it with the COA's
// own link, stores the stamped file, and records its hash, keeping the original's as
// file.sourceSha256. A locked or signed PDF is refused in plain words.
import { PDFDocument, PDFHexString, PDFName } from "@cantoo/pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, test } from "vitest";
import { coaDraft, coaForm, makeEnv, sha256, signedIn } from "./helpers.ts";

async function original(label = "S-1"): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([612, 792]).drawText(`Certificate of analysis ${label}`, { x: 72, y: 700 });
  return d.save();
}

async function lastPageText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocument({ data: bytes.slice() }).promise;
  const page = await doc.getPage(doc.numPages);
  const content = await page.getTextContent();
  return content.items
    .map((i) => ("str" in i ? i.str : ""))
    .join("")
    .replace(/\s+/g, "");
}

describe("stamped mode", () => {
  test("the stored file carries the COA's link; its hash is recorded, the original's kept", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const ap = await signedIn(env, "ap@lab.example", ["approver"]);
    const src = await original();
    const form = coaForm({ draft: coaDraft(), file: src });
    form.set("stamp", "page");
    const r = await pub.post("/api/v1/coas", form);
    expect(r.status).toBe(201);
    expect(r.json.file.sourceSha256).toBe(sha256(src));
    expect(r.json.file.sha256).not.toBe(sha256(src));

    const stored = new Uint8Array(
      await (await pub.raw(`/api/v1/coas/${r.json.coaId}/file`)).arrayBuffer(),
    );
    expect(sha256(stored)).toBe(r.json.file.sha256);
    expect(await lastPageText(stored)).toContain(r.json.link);

    await pub.post(`/api/v1/coas/${r.json.coaId}/submit`);
    const approved = await ap.post(`/api/v1/coas/${r.json.coaId}/approve`, {
      noIntakeReason: "legacy",
    });
    expect(approved.status).toBe(200);
    const record = (await pub.get(`/api/v1/coas/${r.json.coaId}`)).json.record;
    expect(record.file).toMatchObject({
      sha256: r.json.file.sha256,
      sourceSha256: sha256(src),
      size: stored.length,
    });
  });

  test("replacing a draft's file may stamp it too; without stamp the file is kept as it is", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const plain = await original("plain");
    const created = await pub.post("/api/v1/coas", coaForm({ draft: coaDraft(), file: plain }));
    expect(created.json.file).toEqual({
      name: expect.any(String),
      size: plain.length,
      sha256: sha256(plain),
    });
    const next = await original("next");
    const form = coaForm({ file: next });
    form.set("stamp", "corner");
    const patched = await pub.patch(`/api/v1/coas/${created.json.coaId}`, form);
    expect(patched.status).toBe(200);
    expect(patched.json.file.sourceSha256).toBe(sha256(next));
    expect(patched.json.file.sha256).not.toBe(sha256(next));
  });

  test("a locked or signed PDF is refused in plain words; an unknown stamp is a bad request", async () => {
    const env = await makeEnv();
    const pub = await signedIn(env, "pub@lab.example", ["publisher"]);
    const locked = await PDFDocument.load(await original("locked"));
    await locked.encrypt({ userPassword: "", ownerPassword: "owner" });
    const signed = await PDFDocument.load(await original("signed"));
    signed.catalog.set(
      PDFName.of("TestSignature"),
      signed.context.register(
        signed.context.obj({
          Type: "Sig",
          ByteRange: [0, 1, 2, 3],
          Contents: PDFHexString.of("00"),
        }),
      ),
    );
    for (const [doc, code, words] of [
      [locked, "pdf.locked", /locked/],
      [signed, "pdf.signed", /digitally signed/],
    ] as const) {
      const form = coaForm({ draft: coaDraft(), file: await doc.save() });
      form.set("stamp", "page");
      const r = await pub.post("/api/v1/coas", form);
      expect(r.status).toBe(422);
      expect(r.json.code).toBe(code);
      expect(r.json.detail).toMatch(words);
      expect(r.json.detail).toMatch(/as it is|reserve the link/);
    }
    const bad = coaForm({ draft: coaDraft(), file: await original("bad") });
    bad.set("stamp", "everywhere");
    expect((await pub.post("/api/v1/coas", bad)).status).toBe(400);
  });
});
