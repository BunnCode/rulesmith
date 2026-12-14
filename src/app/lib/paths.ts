/** Immutable edits of plain JSON values by path (["pieces", "P", "betza"]). */

export type Path = (string | number)[];

export function getAt(v: unknown, path: Path): unknown {
  let cur: any = v;
  for (const k of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = cur[k];
  }
  return cur;
}

/** Set (or with `undefined`, delete) the value at `path`, creating objects and arrays on the way. */
export function setAt(v: unknown, path: Path, value: unknown): unknown {
  if (!path.length) return value;
  const [k, ...rest] = path;
  if (typeof k === "number") {
    const arr = Array.isArray(v) ? v.slice() : [];
    if (value === undefined && !rest.length) arr.splice(k, 1);
    else arr[k] = setAt(arr[k], rest, value);
    return arr;
  }
  const obj: Record<string, unknown> = v !== null && typeof v === "object" && !Array.isArray(v) ? { ...(v as object) } : {};
  if (value === undefined && !rest.length) delete obj[k];
  else obj[k] = setAt(obj[k], rest, value);
  return obj;
}

/** Rename an object key, keeping its position. */
export function renameKey(obj: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k === from ? to : k, v]));
}

export const pathKey = (p: readonly PropertyKey[]) => p.map(String).join(".");

/** Zod issues -> messages by path ("" for the root). */
export function issuesByPath(issues: { path: readonly PropertyKey[]; message: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const i of issues) {
    const k = pathKey(i.path);
    out.set(k, [...(out.get(k) ?? []), i.message]);
  }
  return out;
}

/** Leaf differences between two JSON values (arrays compared whole): what a variant changes. */
export function leafDiffs(a: unknown, b: unknown, path: Path = []): { path: Path; from: unknown; to: unknown }[] {
  const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    return keys.flatMap((k) => leafDiffs(a[k], b[k], [...path, k]));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, from: a, to: b }];
}

/** Leaf paths and values of a JSON merge patch ({ pieces: { P: { betza: "x" } } } -> pieces.P.betza = "x"). */
export function patchLeaves(patch: unknown, path: Path = []): { path: Path; value: unknown }[] {
  if (patch !== null && typeof patch === "object" && !Array.isArray(patch) && Object.keys(patch).length) {
    return Object.entries(patch).flatMap(([k, v]) => patchLeaves(v, [...path, k]));
  }
  return [{ path, value: patch }];
}
