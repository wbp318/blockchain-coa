// Routes (spec 9.4): / (drop a file or type an id), /v/{coaId} and /V/{COAID} (the QR landing),
// /bale (check one bale), /bale/{coaId}/{leaf} (a bale tag's QR), /journey (follow a bale across the parties), /about, /independent. No router library: the app has six routes.
import { normalizeId26, parseLink } from "@vcoa/core";
import { useEffect, useState } from "react";

export type Route =
  | { name: "home" }
  | { name: "verify"; id: string }
  | { name: "bale"; link?: { coaId: string; leaf: string } }
  | { name: "journey" }
  | { name: "about" }
  | { name: "independent" }
  | { name: "missing" };

export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/") return { name: "home" };
  if (p.toLowerCase() === "/bale") return { name: "bale" };
  if (p.toLowerCase() === "/journey") return { name: "journey" };
  // A bale tag's QR: the COA's id and the bale's fingerprint; the proof comes from this host.
  const b = /^\/bale\/([^/]+)\/([0-9a-fA-F]{64})$/i.exec(p);
  if (b) {
    const coaId = normalizeId26(decodeURIComponent(b[1] as string));
    return coaId === undefined
      ? { name: "missing" }
      : { name: "bale", link: { coaId, leaf: (b[2] as string).toLowerCase() } };
  }
  if (p.toLowerCase() === "/about") return { name: "about" };
  if (p.toLowerCase() === "/independent") return { name: "independent" };
  // The QR form is uppercase (6.8); both lead here, with the id normalized as in 6.1.
  const m = /^\/[vV]\/([^/]+)$/.exec(p);
  if (m) {
    const id = normalizeId26(decodeURIComponent(m[1] as string));
    return id === undefined ? { name: "missing" } : { name: "verify", id };
  }
  return { name: "missing" };
}

/** What a reader typed: an id, or a verification link whose id we keep. */
export function idFromInput(text: string): string | undefined {
  const t = text.trim();
  if (/^https?:\/\//i.test(t)) {
    try {
      return parseLink(t).id;
    } catch {
      return undefined;
    }
  }
  return normalizeId26(t);
}

export function navigate(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const on = () => setPath(window.location.pathname);
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return path;
}
