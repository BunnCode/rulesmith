import { z } from "zod";
import { FAMILIES } from "../games/registry.js";
import { ExperimentSchema } from "./experiment.js";

/** File name -> JSON Schema text for experiments and each family's rulesets (input form: defaults optional). */
export function schemaFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const write = (file: string, schema: z.ZodType) => {
    out[file] = JSON.stringify(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }), null, 2) + "\n";
  };
  write("experiment.schema.json", ExperimentSchema);
  for (const f of Object.values(FAMILIES)) write(`${f.id}.rules.schema.json`, f.schema);
  return out;
}
