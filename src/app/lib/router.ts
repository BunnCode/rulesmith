import { useEffect, useState } from "react";

/**
 * A tiny hash router (no dependency): #/runs/<run>, #/rulesets/<family>/<name>,
 * #/play?family=…&ruleset=…, and so on. Hash URLs work with the plain local server
 * and survive reloads.
 */
export interface Route {
  /** Path segments, decoded: "#/rulesets/chesslike/mini6" -> ["rulesets", "chesslike", "mini6"]. */
  path: string[];
  query: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const [p, q = ""] = h.split("?");
  return { path: p.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

/** Build a hash link: href("rulesets", family, name) or href("play", { family, ruleset }). */
export function href(...parts: (string | Record<string, string | number | undefined>)[]): string {
  const segs = parts.filter((p): p is string => typeof p === "string").map(encodeURIComponent);
  const q = parts.find((p): p is Record<string, string | number | undefined> => typeof p === "object");
  const qs = q ? new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString() : "";
  return `#/${segs.join("/")}${qs ? `?${qs}` : ""}`;
}

export function navigate(to: string, replace = false): void {
  if (replace) history.replaceState(null, "", to);
  else location.hash = to.replace(/^#/, "");
  if (replace) dispatchEvent(new HashChangeEvent("hashchange"));
}
