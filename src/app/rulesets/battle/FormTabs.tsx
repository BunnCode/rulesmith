import { useMemo, type ReactNode } from "react";
import { parseText, type FileText } from "../../../games/battle/files.js";
import { battleJsonSchemas } from "../../../games/battle/format.js";
import { setAt } from "../../lib/paths.js";
import type { Schema } from "../../lib/schema.js";
import { SchemaForm } from "../SchemaForm.js";
import { textOf, type Found } from "./draft.js";
import { FormGuard, FormOrText } from "./FormOrText.js";
import type { Goal } from "./TextFile.js";

/** The tabs of the battle editor that are forms: the rules, and the decks. */

export const RULES = "rules.json";

/** The problems in a file by their place in it, or in the part of it at `inside`. */
export type ErrorsIn = (file: string, inside?: string[]) => Map<string, string[]>;

type Schemas = Record<"rules" | "deck", Schema>;
const known = new WeakMap<object, Schemas>();
/** The schemas with the words of a ruleset, worked out once for all its forms. */
function schemasOf(rules: object): Schemas {
  const schemas = known.get(rules) ?? battleJsonSchemas(rules) as Schemas;
  known.set(rules, schemas);
  return schemas;
}

const without = (schema: Schema, ...fields: string[]): Schema => ({
  ...schema,
  properties: Object.fromEntries(Object.entries(schema.properties!).filter(([k]) => !fields.includes(k))),
  required: schema.required?.filter((k) => !fields.includes(k)),
});

interface FormProps { value: unknown; rules: object; errors: Map<string, string[]>; onChange: (v: unknown) => void }

/** The rules without cards and decks, which have tabs of their own. `rules`: the whole ruleset, whose words the form offers. */
export function RulesTab({ text, goal, children, ...form }: Omit<FormProps, "value"> & { text: string; goal: Goal | null; children: (open: boolean) => ReactNode }) {
  return <FormOrText path={RULES} text={text} goal={goal} form={(value) => <RulesForm {...form} value={value} />}>{children}</FormOrText>;
}

function RulesForm({ rules, ...form }: FormProps) {
  const root = schemasOf(rules).rules;
  return <SchemaForm schema={without(root, "$schema", "format", "cards", "decks")} root={root} {...form} partial compact />;
}

export function DecksTab({ files, rules, warnings, errorsIn, goal, onChange, textFile }: {
  files: FileText[]; rules: object; warnings: Found[]; errorsIn: ErrorsIn; goal: Goal | null;
  onChange: (path: string, value: unknown) => void; textFile: (path: string, open: boolean) => ReactNode;
}) {
  const paths = files.filter((f) => f.path.startsWith("decks/")).map((f) => f.path);
  // A game in one file has its decks there.
  const parsed = useMemo(() => parseText(textOf(files, RULES) ?? ""), [files]), whole = "value" in parsed ? parsed.value as any : null;
  const decks: unknown = whole?.decks, named = decks !== null && typeof decks === "object" && !Array.isArray(decks);
  // Something else than decks by name is shown as it is.
  const inside: [string[], unknown][] = named ? Object.entries(decks).filter(([k]) => k !== "note").map(([k, v]) => [["decks", k], v])
    : decks === undefined ? [] : [[["decks"], decks]];
  return (
    <div className="decks">
      {paths.map((path) => (
        <div key={path} className="subform">
          <FormOrText path={path} text={textOf(files, path)!} goal={goal} form={(value) => (
            <DeckForm value={value} rules={rules} errors={errorsIn(path)} warnings={warnings.filter((w) => w.file === path)} onChange={(v) => onChange(path, v)} />
          )}>{(open) => textFile(path, open)}</FormOrText>
        </div>
      ))}
      {inside.map(([at, value]) => (
        <div key={at.join("/")} className="subform">
          <h3 className="sub-h">{at[1]} <code>{RULES}</code></h3>
          <FormGuard of={value} instead={<p className="muted">The form can't show this. Its text is in the Rules tab.</p>}>
            <DeckForm inRules={at.length} value={value} rules={rules} errors={errorsIn(RULES, at)}
              warnings={warnings.filter((w) => at.every((k, i) => w.path[i] === k))} onChange={(v) => onChange(RULES, setAt(whole, at, v))} />
          </FormGuard>
        </div>
      ))}
      {!paths.length && !inside.length && <p className="muted">This game has no decks yet.</p>}
    </div>
  );
}

/** `inRules`: for a deck in the rules file, how deep it is there (1: it stands where all the decks should). */
function DeckForm({ value, rules, errors, warnings, onChange, inRules = 0 }: FormProps & { warnings: Found[]; inRules?: number }) {
  const { rules: whole, deck } = schemasOf(rules), all = whole.properties!.decks;
  const schema = inRules === 1 ? all : inRules ? all.additionalProperties as Schema : without(deck, "$schema");
  return (
    <>
      <DeckSize value={value} />
      {warnings.map((w, i) => <div key={i} className="ft-note warning">{w.message}</div>)}
      <SchemaForm schema={schema} root={inRules ? whole : deck} value={value} errors={errors} onChange={onChange} partial compact />
    </>
  );
}

/** "30 cards, 10 different". */
function DeckSize({ value }: { value: unknown }) {
  const cards = (value as { cards?: unknown } | null)?.cards;
  if (cards === null || typeof cards !== "object" || Array.isArray(cards)) return null;
  const counts = Object.values(cards).filter((n) => typeof n === "number"), total = counts.reduce((a, b) => a + b, 0);
  return <div className="muted small">{total} card{total === 1 ? "" : "s"}, {counts.length} different</div>;
}
