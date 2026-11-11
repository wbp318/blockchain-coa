// Stamped mode (spec 6.8): where the COA must carry its QR code and the lab's report tool cannot
// print it, the service adds it: a verification page at the end (the safe layout) or a QR code in
// the bottom-right corner of the first page (which the lab's QA must approve, since it lands on
// the regulated document itself). The stamped file is what is hashed and recorded; the original's
// hash is kept as `file.sourceSha256`.
//
// A locked (encrypted) PDF is refused: some jurisdictions require one, and opening it to stamp it
// would undo the lock. A digitally signed PDF is refused too: any change after signing breaks the
// signature. Either way the lab can publish the file as it is, with the QR code delivered
// alongside, or reserve the link and have its report tool print the code.
import {
  EncryptedPDFError,
  PDFDict,
  PDFDocument,
  type PDFFont,
  PDFName,
  rgb,
  StandardFonts,
} from "@cantoo/pdf-lib";
import { qrPng } from "../qr.ts";

export type StampMode = "page" | "corner";
export const STAMP_MODES: readonly StampMode[] = ["page", "corner"];

export type RefusalCode = "locked" | "signed" | "unreadable";

export class PdfRefused extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string) {
    super(message);
    this.name = "PdfRefused";
    this.code = code;
  }
}

const SIG = PDFName.of("Sig");
const TYPE = PDFName.of("Type");
const BYTE_RANGE = PDFName.of("ByteRange");

/** Any signature dictionary in the file means it has been signed. */
function isSigned(doc: PDFDocument): boolean {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && (obj.get(TYPE) === SIG || obj.has(BYTE_RANGE))) return true;
  }
  return false;
}

/** The largest size, up to `max`, at which `text` fits in `width`. */
function fit(font: PDFFont, text: string, width: number, max: number): number {
  let size = max;
  while (size > 5 && font.widthOfTextAtSize(text, size) > width) size -= 0.5;
  return size;
}

export async function stampPdf(
  bytes: Uint8Array,
  o: { link: string; qrContent: string; mode: StampMode },
): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError) {
      throw new PdfRefused("locked", "the PDF is locked (encrypted)");
    }
    throw new PdfRefused("unreadable", "the file could not be read as a PDF");
  }
  if (doc.isEncrypted) throw new PdfRefused("locked", "the PDF is locked (encrypted)");
  if (doc.getPageCount() === 0) throw new PdfRefused("unreadable", "the PDF has no pages");
  if (isSigned(doc)) throw new PdfRefused("signed", "the PDF is digitally signed");

  const qr = await doc.embedPng(await qrPng(o.qrContent));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.14);

  if (o.mode === "page") {
    // A page the size of the first, so it prints with the rest.
    const { width, height } = doc.getPage(0).getSize();
    const page = doc.addPage([width, height]);
    const margin = Math.min(width, height) * 0.1;
    const usable = width - 2 * margin;
    let y = height - margin;
    const title = "Verify this certificate of analysis";
    const titleSize = fit(bold, title, usable, 22);
    y -= titleSize;
    page.drawText(title, { x: margin, y, size: titleSize, font: bold, color: ink });
    const lines = [
      "Scan the QR code with a phone camera, or open the link below. The page that opens checks",
      "this document against the lab's record on a public blockchain and shows whether it is the",
      "genuine, current COA the lab issued, replaced by a correction, or withdrawn.",
    ];
    const bodySize = Math.min(...lines.map((l) => fit(font, l, usable, 11)));
    y -= 14;
    for (const l of lines) {
      y -= bodySize * 1.4;
      page.drawText(l, { x: margin, y, size: bodySize, font, color: ink });
    }
    const size = Math.min(usable, y - margin - 60, 260);
    y -= 20 + size;
    page.drawImage(qr, { x: (width - size) / 2, y, width: size, height: size });
    const linkSize = fit(font, o.link, usable, 11);
    y -= 14 + linkSize;
    page.drawText(o.link, {
      x: (width - font.widthOfTextAtSize(o.link, linkSize)) / 2,
      y,
      size: linkSize,
      font,
      color: ink,
    });
  } else {
    // Bottom right of the first page, on a white ground so it scans over any background.
    const page = doc.getPage(0);
    const box = page.getMediaBox();
    const size = 72;
    const margin = 18;
    const caption = "Scan to verify";
    const captionSize = 7;
    const x = box.x + box.width - margin - size;
    const y = box.y + margin;
    page.drawRectangle({
      x: x - 4,
      y: y - 4,
      width: size + 8,
      height: size + captionSize + 10,
      color: rgb(1, 1, 1),
    });
    page.drawImage(qr, { x, y, width: size, height: size });
    page.drawText(caption, {
      x: x + (size - font.widthOfTextAtSize(caption, captionSize)) / 2,
      y: y + size + 2,
      size: captionSize,
      font,
      color: ink,
    });
  }
  return doc.save({ useObjectStreams: false });
}
