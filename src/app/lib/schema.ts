/**
 * The subset of JSON Schema the app's generated forms understand (what z.toJSONSchema
 * produces for the family and experiment schemas).
 */
export type Schema = {
  type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: Schema | boolean;
  propertyNames?: Schema; items?: Schema | false; prefixItems?: Schema[]; enum?: unknown[]; const?: unknown; default?: unknown; description?: string;
  minimum?: number; maximum?: number; exclusiveMinimum?: number; minLength?: number; pattern?: string; minItems?: number; maxItems?: number;
  anyOf?: Schema[]; oneOf?: Schema[];
  /** A definition of the root schema: "#/$defs/<name>". */
  $ref?: string; $defs?: Record<string, Schema>;
};

/**
 * The kind of editor a schema needs: "enum" (one of some words), "record" (an object keyed by free
 * names), "choice" (one of several forms), or its JSON type. A `$ref` has to be followed first.
 */
export const typeOf = (s: Schema): string | undefined => {
  if (s.enum || s.const !== undefined) return "enum";
  if (s.anyOf) return "choice";
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  if (t === "object" && !s.properties && s.additionalProperties && typeof s.additionalProperties === "object") return "record";
  return t;
};

/** The values of an "enum". */
export const wordsOf = (s: Schema): unknown[] => s.enum ?? [s.const];

/** A schema with its `$ref` looked up in `root`. A description beside the `$ref` counts more than the definition's. */
export function follow(s: Schema, root: Schema): Schema {
  if (!s.$ref) return s;
  const { $ref, ...beside } = s;
  return { ...follow(root.$defs?.[$ref.slice("#/$defs/".length)] ?? {}, root), ...beside };
}

// ---- forms a value can take --------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

const fitsType = (type: string | undefined, v: unknown): boolean => {
  switch (type) {
    case "object": case "record": return isObject(v);
    case "array": return Array.isArray(v);
    case "integer": case "number": return typeof v === "number";
    case "string": case "boolean": return typeof v === type;
    default: return true;
  }
};

/** How well a value fits: Infinity = entirely, 0 = it is of another kind, and in between the more of its fields are known the better. */
function fit(schema: Schema, v: unknown, root: Schema): number {
  const s = follow(schema, root), type = typeOf(s), all = (ok: boolean) => (ok ? Infinity : 1);
  if (v === undefined) return 0;
  if (type === "choice") return Math.max(...s.anyOf!.map((branch) => fit(branch, v, root)));
  if (type === "enum") return wordsOf(s).some((w) => JSON.stringify(w) === JSON.stringify(v)) ? Infinity : 0;
  if (!fitsType(type, v)) return 0;
  if (Array.isArray(v)) return all(v.every((x, i) => fit(s.prefixItems?.[i] ?? (s.items || {}), x, root) === Infinity));
  if (!isObject(v)) return all(typeof v !== "number" || (v >= (s.minimum ?? -Infinity) && v <= (s.maximum ?? Infinity)));
  const named = typeof s.additionalProperties === "object" ? s.additionalProperties : undefined;
  const fields = Object.entries(v).map(([k, x]) => ({ known: s.properties?.[k] ?? named, x }));
  const missing = (s.required ?? []).filter((k) => v[k] === undefined).length, unknown = fields.filter((f) => !f.known).length;
  if (!missing && !unknown && fields.every(({ known, x }) => fit(known!, x, root) === Infinity)) return Infinity;
  // The first required field is the word that such an object goes by.
  const word = s.required?.length && v[s.required[0]] !== undefined ? 100 : 0;
  return Math.max(1, 50 + word + fields.length - 2 * unknown - missing);
}

/** Which branch of a schema's `anyOf` a value was written with: the one it fits, or else comes closest to; -1 if none is of its kind. */
export function branchOf(schema: Schema, value: unknown, root: Schema): number {
  const fits = (follow(schema, root).anyOf ?? []).map((branch) => fit(branch, value, root)), best = Math.max(...fits);
  return best > 0 ? fits.indexOf(best) : -1;
}

/** One form that a value can take, for a menu. */
export interface Choice { label: string; schema: Schema }

/** The forms that a "choice" offers: those of a branch that is a choice itself stand among the others, and so does each word. */
export function choicesOf(schema: Schema, root: Schema): Choice[] {
  return (follow(schema, root).anyOf ?? []).flatMap((branch): Choice[] => {
    const s = follow(branch, root), type = typeOf(s);
    if (type === "choice") return choicesOf(s, root);
    if (type === "enum") return wordsOf(s).map((w) => ({ label: String(w), schema: { const: w } }));
    return [{ label: labelOf(branch, s), schema: branch }];
  });
}

/** A name and the first sentence of its description, for a menu: a menu is as wide as its longest line. */
export function menuLine(name: string, s: Schema): string {
  return s.description ? `${name}: ${s.description.split(/(?<!\b\w\.\w)\. /)[0]}` : name;                // not after "e.g."
}

function labelOf(branch: Schema, s: Schema): string {
  const name = branch.$ref?.split(/[/.]/).pop();
  if (name) return menuLine(name, s);
  switch (typeOf(s)) {
    case "array": return "a list";
    case "integer": case "number": return "a number";
    case "object": return Object.keys(s.properties ?? {}).filter((k) => !ASIDE.includes(k)).join(" / ");
    default: return s.description ?? typeOf(s) ?? "other";
  }
}

/** Fields that any object of a file may have beside its content. */
export const ASIDE = ["$schema", "note"];

/** A value to start from: everything required, as small as it may be. */
export function skeleton(schema: Schema, root: Schema): unknown {
  const s = follow(schema, root);
  if (s.default !== undefined) return s.default;
  switch (typeOf(s)) {
    case "choice": return skeleton(choicesOf(s, root)[0].schema, root);
    case "enum": return wordsOf(s)[0];
    case "boolean": return true;                                                 // whoever adds such a field wants it to be so
    case "integer": case "number": return Math.min(Math.max(0, s.minimum ?? 0), s.maximum ?? Infinity);
    case "string": return "";
    case "array": return s.prefixItems ? s.prefixItems.map((x) => skeleton(x, root)) : s.items && s.minItems ? [skeleton(s.items, root)] : [];
    case "object": case "record": return Object.fromEntries((s.required ?? []).map((k) => [k, skeleton(s.properties![k], root)]));
    default: return null;
  }
}

/** Whether a value is of a schema's kind, right or wrong in its details. */
export const isKind = (schema: Schema, value: unknown, root: Schema): boolean => fit(schema, value, root) > 0;

/** What could take the place of a value of another kind: the same in the right kind, if that can be told, or a start. */
export function insteadOf(schema: Schema, value: unknown, root: Schema): unknown {
  const s = follow(schema, root), type = typeOf(s);
  if (type === "array" && s.items && isKind(s.items, value, root)) return [value];
  if (type === "string" && typeof value === "number") return String(value);
  if ((type === "integer" || type === "number") && typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return skeleton(s, root);
}

/** What a value becomes when another form is chosen: that form's start, with the fields kept that both have. */
export function changeForm(value: unknown, to: Schema, root: Schema): unknown {
  const start = skeleton(to, root), s = follow(to, root);
  if (!isObject(start) || !isObject(value)) return start;
  return { ...start, ...Object.fromEntries(Object.entries(value).filter(([k]) => s.properties?.[k])) };
}
