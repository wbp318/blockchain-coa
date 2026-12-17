// Verification link and QR content, spec section 6.8.
//   link: <verifyBaseUrl>/v/<coaId>
//   QR:   the same link in uppercase, which fits QR alphanumeric mode
import { ProtocolError } from "./errors.ts";
import { type Id26, isId26, normalizeId26 } from "./id26.ts";

/** Same rule as issuer metadata's verifyBaseUrl (6.5), case-insensitive for parsing. */
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const BASE_RE = new RegExp(
  `^(?:https://${LABEL}(?:\\.${LABEL})*|http://(?:localhost|127\\.0\\.0\\.1))(?::[1-9][0-9]{0,4})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*$`,
);
const QR_ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]*$/;

export const isQrAlphanumeric = (s: string): boolean => QR_ALPHANUMERIC.test(s);

function checkBase(baseUrl: string): void {
  if (!BASE_RE.test(baseUrl))
    throw new ProtocolError("link.base", `invalid verifyBaseUrl: ${baseUrl}`);
}

export function buildLink(baseUrl: string, id: Id26): string {
  checkBase(baseUrl);
  if (!isId26(id)) throw new ProtocolError("link.id", `not a canonical Id26: ${id}`);
  return `${baseUrl}/v/${id}`;
}

/**
 * A bale tag's link: <verifyBaseUrl>/bale/<coaId>/<leaf fingerprint>, what a QR on the tag leads to
 * (6.4, 6.8). The verifier fetches the bale's proof from the host and checks it. It is used as it
 * is in a QR, not uppercased: the leaf is lowercase hexadecimal.
 */
export function buildBaleLink(baseUrl: string, id: Id26, leafHash: string): string {
  checkBase(baseUrl);
  if (!isId26(id)) throw new ProtocolError("link.id", `not a canonical Id26: ${id}`);
  if (!/^[0-9a-f]{64}$/.test(leafHash))
    throw new ProtocolError("link.leaf", `not a leaf fingerprint: ${leafHash}`);
  return `${baseUrl}/bale/${id}/${leafHash}`;
}

/**
 * The QR form: the link in uppercase. Refuses a base URL with characters outside QR
 * alphanumeric mode. A base URL with a path is uppercased too, so its host must serve that
 * path case-insensitively (6.8).
 */
export function buildQrContent(baseUrl: string, id: Id26): string {
  const qr = buildLink(baseUrl, id).toUpperCase();
  if (!isQrAlphanumeric(qr)) {
    throw new ProtocolError("link.qr", "the link does not fit QR alphanumeric mode; use it as is");
  }
  return qr;
}

/**
 * Parse a verification link or its QR form. Scheme and host are lowercased, the base path is
 * kept as given, `/v/` and `/V/` are both accepted, the id is normalized (6.1), and a query or
 * fragment is ignored.
 */
export function parseLink(url: string): { baseUrl: string; id: Id26 } {
  const bad = (why: string): never => {
    throw new ProtocolError("link.invalid", `${why}: ${url}`);
  };
  const noFragment = url.replace(/[?#].*$/, "");
  const m = /^([A-Za-z]+:\/\/[^/]+)((?:\/[^/]+)*?)\/[vV]\/([^/]+)$/.exec(noFragment);
  if (m === null) return bad("not a verification link");
  const origin = (m[1] as string).toLowerCase();
  const baseUrl = origin + (m[2] as string);
  if (!BASE_RE.test(baseUrl)) bad("invalid base URL");
  const id = normalizeId26(m[3] as string);
  if (id === undefined) return bad("invalid id");
  return { baseUrl, id };
}
