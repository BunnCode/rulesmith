/** Reading JSON that may be anything: what isn't as expected counts as empty. */

export const obj = (v: unknown): Record<string, any> => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {});
export const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
export const texts = (v: unknown): string[] => [...new Set(list(v).filter((x) => typeof x === "string"))];
/** Names that every object in JavaScript has something under, so that no field can be called like that. */
export const isReserved = (name: string): boolean => name in Object.prototype;
/** An object's own keys, without the two that are never a word of the game. */
export const keysOf = (v: unknown): string[] => Object.keys(obj(v)).filter((k) => k !== "$schema" && k !== "note");
export const defsOf = (v: unknown): Record<string, Record<string, any>> => Object.fromEntries(keysOf(v).map((k) => [k, obj(obj(v)[k])]));
