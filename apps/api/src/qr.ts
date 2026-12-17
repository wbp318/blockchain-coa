// QR artwork for a verification link (spec 6.8): the link in uppercase so it fits QR alphanumeric
// mode, or the link as is when it cannot.
import { buildBaleLink, buildLink, buildQrContent, ProtocolError } from "@vcoa/core";
import QRCode from "qrcode";

export function qrContent(verifyBaseUrl: string, coaId: string): string {
  try {
    return buildQrContent(verifyBaseUrl, coaId);
  } catch (e) {
    if (e instanceof ProtocolError && e.code === "link.qr") return buildLink(verifyBaseUrl, coaId);
    throw e;
  }
}

/** A bale tag's QR content (6.4): the link to the bale's page, as is. */
export const baleQrContent = buildBaleLink;

// Medium error correction and the standard four-module quiet zone, for print on packaging.
const OPTIONS = { errorCorrectionLevel: "M", margin: 4 } as const;

export const qrSvg = (content: string): Promise<string> =>
  QRCode.toString(content, { ...OPTIONS, type: "svg" });

export const qrPng = (content: string): Promise<Buffer> =>
  QRCode.toBuffer(content, { ...OPTIONS, type: "png", width: 1024 });
