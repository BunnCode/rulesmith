import { ASIDE, follow, typeOf, wordsOf, type Schema } from "./schema.js";
import type { Path } from "./paths.js";

/**
 * The knobs of a ruleset: every leaf field of the family's schema (records expanded with
 * the keys the ruleset actually has, e.g. each piece), with its current value. Used to
 * build experiment axes by picking a knob and listing values. `root`: where the schema's
 * definitions are, if it has any. A definition within itself (a filter in a filter) is shown only
 * where the ruleset has one: there is no end to them.
 */
export interface Knob { path: Path; schema: Schema; current: unknown; root?: Schema }

export function knobsOf(of: Schema, rules: unknown, path: Path = [], root: Schema = of, within: string[] = []): Knob[] {
  if (of.$ref && rules === undefined && within.includes(of.$ref)) return [];
  const inside = of.$ref ? [...within, of.$ref] : within;
  const schema = follow(of, root), t = typeOf(schema);
  const obj = rules && typeof rules === "object" && !Array.isArray(rules) ? (rules as Record<string, unknown>) : {};
  if (t === "object" && schema.properties) {
    const { properties, additionalProperties: named } = schema;
    const own = Object.entries(properties).filter(([k]) => !ASIDE.includes(k) && !(path.length === 0 && k === "name"));
    // Beside its own fields, an object may hold names of the writer's choosing (cards, decks…): of these, what they have.
    const names = typeof named === "object" ? Object.keys(obj).filter((k) => !properties[k] && !ASIDE.includes(k)) : [];
    return [
      ...own.flatMap(([k, sub]) => knobsOf(sub, obj[k], [...path, k], root, inside)),
      ...names.flatMap((k) => knobsOf(named as Schema, obj[k], [...path, k], root, inside)).filter((k) => k.current !== undefined),
    ];
  }
  if (t === "record" && typeof schema.additionalProperties === "object") {
    const item = schema.additionalProperties;
    return Object.keys(obj).flatMap((k) => knobsOf(item, obj[k], [...path, k], root, inside));
  }
  return [{ path, schema, current: rules === undefined ? schema.default : rules, ...(root.$defs && { root }) }];
}

/** Starting values for an axis over a knob: both booleans, every enum option, or the current value. */
export function defaultAxisValues(k: Knob): unknown[] {
  const t = typeOf(k.schema);
  if (t === "boolean") return [k.current ?? false, !(k.current ?? false)];
  if (t === "enum") {
    const opts = wordsOf(k.schema);
    return [k.current, ...opts.filter((o) => JSON.stringify(o) !== JSON.stringify(k.current))];
  }
  return [k.current];
}
