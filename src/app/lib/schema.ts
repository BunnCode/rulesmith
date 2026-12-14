/**
 * The subset of JSON Schema the app's generated forms understand (what z.toJSONSchema
 * produces for the family and experiment schemas).
 */
export type Schema = {
  type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: Schema | boolean;
  propertyNames?: Schema; items?: Schema; enum?: unknown[]; const?: unknown; default?: unknown; description?: string;
  minimum?: number; maximum?: number; exclusiveMinimum?: number; minLength?: number; pattern?: string; minItems?: number; maxItems?: number;
  anyOf?: Schema[]; oneOf?: Schema[];
};

/** The kind of editor a schema needs: "enum", "record" (an object keyed by free names), or its JSON type. */
export const typeOf = (s: Schema): string | undefined => {
  if (s.enum) return "enum";
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  if (t === "object" && !s.properties && s.additionalProperties && typeof s.additionalProperties === "object") return "record";
  return t;
};
