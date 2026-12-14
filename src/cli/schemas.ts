/**
 * Write JSON Schemas for experiments and every family's rulesets to schemas/, so editors
 * can validate and autocomplete hand-written JSON ("$schema": "../schemas/experiment.schema.json").
 * A test checks that the committed files are current.
 *
 *   npm run schemas
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { schemaFiles } from "../experiments/json-schemas.js";

mkdirSync("schemas", { recursive: true });
for (const [file, content] of Object.entries(schemaFiles())) {
  writeFileSync(`schemas/${file}`, content);
  console.log(`wrote schemas/${file}`);
}
