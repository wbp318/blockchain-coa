// Stamped mode (spec 6.8; plan P6.9): the service adds the COA's QR code and link to the PDF,
// as a verification page at the end or as a QR code in a corner of the first page. A locked
// (encrypted) or digitally signed PDF is refused, never altered: stamping would break the lock
// or the signature.
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "@cantoo/pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, test } from "vitest";
import { PdfRefused, stampPdf } from "../src/coas/stamp.ts";

const LINK = "https://verify.demolab.example/v/0K3N8KQ2T7VWXYZ0123456789A";
const QR = LINK.toUpperCase();

async function sample(pages = 1): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    d.addPage([612, 792]).drawText(`Certificate of analysis, page ${i + 1}`, { x: 72, y: 700 });
  }
  return d.save();
}

/** The text a reader's PDF viewer finds on a page (1-based). */
async function textOf(bytes: Uint8Array, page: number): Promise<string> {
  const doc = await getDocument({ data: bytes.slice() }).promise;
  const content = await (await doc.getPage(page)).getTextContent();
  return content.items.map((i) => ("str" in i ? i.str : "")).join(" ");
}

/** How many images a page (0-based) draws. */
async function imagesOn(bytes: Uint8Array, page: number): Promise<number> {
  const doc = await PDFDocument.load(bytes);
  const resources = doc.getPage(page).node.Resources();
  const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  return xobjects?.keys().length ?? 0;
}

describe("stamping a COA", () => {
  test("a verification page: one more page, with the QR code, the link, and what it is for", async () => {
    const src = await sample(2);
    const out = await stampPdf(src, { link: LINK, qrContent: QR, mode: "page" });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(3);
    const last = await textOf(out, 3);
    expect(last).toContain("Verify this certificate of analysis");
    expect(last.replace(/\s+/g, "")).toContain(LINK);
    expect(await imagesOn(out, 2)).toBe(1);
    // The COA's own pages are as they were.
    expect(await textOf(out, 1)).toContain("Certificate of analysis, page 1");
    expect(await imagesOn(out, 0)).toBe(0);
  });

  test("a corner: the same pages, with the QR code on the first one", async () => {
    const src = await sample(2);
    const out = await stampPdf(src, { link: LINK, qrContent: QR, mode: "corner" });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
    expect(await imagesOn(out, 0)).toBe(1);
    expect(await imagesOn(out, 1)).toBe(0);
    expect(await textOf(out, 1)).toContain("Scan to verify");
  });

  test("a locked (encrypted) PDF is refused", async () => {
    const d = await PDFDocument.load(await sample());
    await d.encrypt({
      userPassword: "",
      ownerPassword: "owner",
      permissions: { modifying: false },
    });
    const locked = await d.save();
    const e = await stampPdf(locked, { link: LINK, qrContent: QR, mode: "page" }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(PdfRefused);
    expect((e as PdfRefused).code).toBe("locked");
  });

  test("a digitally signed PDF is refused: a QR code added later would break the signature", async () => {
    const d = await PDFDocument.load(await sample());
    const sig = d.context.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      ByteRange: [0, 10, 20, 30],
      Contents: PDFHexString.of("00"),
    });
    d.catalog.set(PDFName.of("TestSignature"), d.context.register(sig));
    const signed = await d.save();
    const e = await stampPdf(signed, { link: LINK, qrContent: QR, mode: "corner" }).catch(
      (x: unknown) => x,
    );
    expect((e as PdfRefused).code).toBe("signed");
  });

  test("a file that is not a PDF is refused as unreadable", async () => {
    const e = await stampPdf(new TextEncoder().encode("not a pdf"), {
      link: LINK,
      qrContent: QR,
      mode: "page",
    }).catch((x: unknown) => x);
    expect((e as PdfRefused).code).toBe("unreadable");
  });
});
