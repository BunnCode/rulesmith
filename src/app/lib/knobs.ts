import { typeOf, type Schema } from "./schema.js";
import type { Path } from "./paths.js";

/**
 * The knobs of a ruleset: every leaf field of the family's schema (records expanded with
 * the keys the ruleset actually has, e.g. each piece), with its current value. Used to
 * build experiment axes by picking a knob and listing values.
 */
export interface Knob { path: Path; schema: Schema; current: unknown }

export function knobsOf(schema: Schema, rules: unknown, path: Path = []): Knob[] {
  const t = typeOf(schema);
  const obj = rules && typeof rules === "object" && !Array.isArray(rules) ? (rules as Record<string, unknown>) : {};
  if (t === "object" && schema.properties) {
    return Object.entries(schema.properties).flatMap(([k, sub]) => (path.length === 0 && k === "name" ? [] : knobsOf(sub, obj[k], [...path, k])));
  }
  if (t === "record" && typeof schema.additionalProperties === "object") {
    const item = schema.additionalProperties;
    return Object.keys(obj).flatMap((k) => knobsOf(item, obj[k], [...path, k]));
  }
  return [{ path, schema, current: rules === undefined ? schema.default : rules }];
}

/** Starting values for an axis over a knob: both booleans, every enum option, or the current value. */
export function defaultAxisValues(k: Knob): unknown[] {
  const t = typeOf(k.schema);
  if (t === "boolean") return [k.current ?? false, !(k.current ?? false)];
  if (t === "enum") {
    const opts = k.schema.enum ?? [];
    return [k.current, ...opts.filter((o) => JSON.stringify(o) !== JSON.stringify(k.current))];
  }
  return [k.current];
}
