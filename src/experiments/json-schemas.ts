import { z } from "zod";
import { FAMILIES } from "../games/registry.js";
import { ExperimentSchema } from "./experiment.js";
import { BriefSchema } from "../analysis/brief.js";

/**
 * File name -> JSON Schema text for experiments, design briefs and each family's rulesets (input
 * form: defaults optional). A family with `jsonSchemas` gets one file per kind of its files.
 */
export function schemaFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const save = (file: string, json: object) => { out[file] = JSON.stringify(json, null, 2) + "\n"; };
  const write = (file: string, schema: z.ZodType) => save(file, z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }));
  write("experiment.schema.json", ExperimentSchema);
  write("brief.schema.json", BriefSchema);
  for (const f of Object.values(FAMILIES)) {
    if (!f.jsonSchemas) write(`${f.id}.rules.schema.json`, f.schema);
    else for (const [part, json] of Object.entries(f.jsonSchemas())) save(`${f.id}.${part}.schema.json`, json);
  }
  return out;
}
