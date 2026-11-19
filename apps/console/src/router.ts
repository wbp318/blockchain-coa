// Routes. No router library: a handful of paths, parsed here and kept in the History API.
import { isId26 } from "@vcoa/core";
import { useEffect, useState } from "react";
import type { SectionId } from "./roles.ts";

export type Route =
  | { name: "dashboard" }
  | { name: "intakes" }
  | { name: "intake-new" }
  | { name: "intake"; id: string }
  | { name: "coas" }
  | { name: "coa-new" }
  | { name: "coa"; id: string }
  | { name: "evidence" }
  | { name: "evidence-leaf"; hash: string }
  | { name: "audit" }
  | { name: "settings"; tab: string }
  | { name: "account" }
  | { name: "missing" };

export function parseRoute(pathname: string): Route {
  const decode = (p: string) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return "";
    }
  };
  const parts = pathname.split("/").filter((p) => p !== "");
  const [a, b, c] = parts.map(decode);
  if (a === undefined) return { name: "dashboard" };
  if (c !== undefined) return { name: "missing" };
  if (a === "intakes") {
    if (b === undefined) return { name: "intakes" };
    if (b === "new") return { name: "intake-new" };
    return isId26(b) ? { name: "intake", id: b } : { name: "missing" };
  }
  if (a === "coas") {
    if (b === undefined) return { name: "coas" };
    if (b === "new") return { name: "coa-new" };
    return isId26(b) ? { name: "coa", id: b } : { name: "missing" };
  }
  if (a === "evidence") {
    if (b === undefined) return { name: "evidence" };
    return /^[0-9a-f]{64}$/.test(b) ? { name: "evidence-leaf", hash: b } : { name: "missing" };
  }
  if (a === "audit" && b === undefined) return { name: "audit" };
  if (a === "account" && b === undefined) return { name: "account" };
  if (a === "settings") return { name: "settings", tab: b ?? "lab" };
  return { name: "missing" };
}

/** The navigation section a route belongs to, for highlighting. */
export function sectionOf(route: Route): SectionId | undefined {
  switch (route.name) {
    case "dashboard":
      return "dashboard";
    case "intakes":
    case "intake-new":
    case "intake":
      return "intakes";
    case "coas":
    case "coa-new":
    case "coa":
      return "coas";
    case "evidence":
    case "evidence-leaf":
      return "evidence";
    case "audit":
      return "audit";
    case "settings":
      return "settings";
    default:
      return undefined;
  }
}

export function navigate(path: string): void {
  if (path === location.pathname + location.search) return;
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.pathname));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(location.pathname));
      scrollTo(0, 0);
    };
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return route;
}
