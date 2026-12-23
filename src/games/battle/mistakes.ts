import { z } from "zod";
import { oneLine } from "./files.js";

/**
 * Mistakes in a ruleset, in the words of the format: what a schema found wrong, said so that a
 * person editing the file by hand can act on it, and once for each mistake.
 */

export type Path = (string | number)[];

/** One mistake. `BattleSchema` puts it in the `params` of its Zod issue. */
export interface Mistake {
  path: Path;
  message: string;
  /** The path ends at a wrong or missing word, which the message names: its place is what holds it. */
  word?: boolean;
  /** The unknown word, and what kind of thing it should name. */
  unknown?: { noun: string; name: string };
  /** The section that defines such words: if that can't be read, this mistake only follows from it. */
  from?: string;
  /** The word that was probably meant. */
  meant?: string;
  /** This stands for the same mistake in several places: what it says of one, and where they are. */
  folded?: { message: string; paths: Path[] };
  /** Something is missing. */
  missing?: boolean;
  /** The value is of another kind altogether (text instead of a list, say). */
  otherKind?: boolean;
  /** What belongs here instead of the whole value, and what that could look like. */
  needs?: string;
  like?: string;
}

/** The known word closest to this one: edit distance at most 2, else null. */
export function nearest(word: string, known: string[]): string | null {
  let best: string | null = null, least = 3;
  for (const k of known) {
    if (Math.abs(k.length - word.length) >= least) continue;
    let row = Array.from({ length: k.length + 1 }, (_, j) => j);
    for (let i = 1; i <= word.length; i++) {
      const next = [i];
      for (let j = 1; j <= k.length; j++) {
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (word[i - 1] === k[j - 1] ? 0 : 1));
      }
      row = next;
    }
    if (row[k.length] < least) { best = k; least = row[k.length]; }
  }
  return best;
}

/** What a word is called in messages; what it names, if that has another name; and the section that defines it. */
export interface Label { what: string; noun?: string; from?: string }

export function unknownWord({ what, noun = what, from }: Label, name: string, known: string[], path: Path): Mistake {
  const meant = nearest(name, known) ?? undefined;
  const hint = meant === undefined ? "" : `. Did you mean "${meant}"?`;
  return { path, word: true, unknown: { noun, name }, from, meant, message: `unknown ${what} "${name}"${hint}` };
}

/** What an object's keys are, if not just fields. Keyed by definition, which described copies share. */
const labels = new WeakMap<object, Label>();
export function labelKeys(schema: z.ZodType, label: Label): void {
  labels.set(schema._zod.def, label);
}

const issuesOf = (schema: z.ZodType, value: unknown) => (schema._zod.run({ value, issues: [] }, { async: false }) as z.core.ParsePayload).issues;

/** Whether only the number of mistakes matters. A schema that is a part of itself, a filter, would otherwise be asked for an example of an example… */
let counting = false;

/** Runs a schema and explains what is wrong. It reads the raw issues, because they still know their schema and input. */
export function mistakesIn(schema: z.ZodType, value: unknown): Mistake[] {
  const issues = issuesOf(schema, value);
  if (counting) return issues.map(() => ({ path: [], message: "" }));
  const found = issues.flatMap(explain);
  const at = (path: Path) => JSON.stringify(path);
  const misspelt = new Set(found.filter((m) => m.meant !== undefined).map((m) => at([...m.path.slice(0, -1), m.meant!])));
  return found.filter((m) => !(m.missing && misspelt.has(at(m.path))));
}

function explain(issue: z.core.$ZodRawIssue): Mistake[] {
  const path = (issue.path ?? []) as Path;
  const def = (issue.inst as z.ZodType | undefined)?._zod.def as any;
  if (issue.input === undefined && path.length) return [{ path, word: true, missing: true, message: `needs "${path.at(-1)}"` }];
  if (issue.code === "custom" && issue.params) return [{ ...(issue.params as Mistake), path }];
  if (issue.code === "unrecognized_keys") {
    const label = labels.get(def) ?? { what: "field" };
    return (issue.keys as string[]).map((key) => unknownWord(label, key, Object.keys(def.shape), [...path, key]));
  }
  if (issue.code === "invalid_union") {
    // The shape of the value shows which form was meant: one whose mistakes lie deeper, or at least one of the same kind.
    const tries = (def.options as z.ZodType[]).map((o) => mistakesIn(o, issue.input));
    if (tries.every(([m]) => m.needs !== undefined && !m.path.length)) {
      const all = [...new Set(tries.map(([m]) => m.needs!))], last = all.pop()!;
      return [needing(path, all.length ? `${all.join(", ")} or ${last}` : last, tries.find(([m]) => m.like)?.[0].like)];
    }
    const meant = tries.find((t) => t.every((m) => m.path.length)) ?? tries.find((t) => !t.some((m) => m.otherKind)) ?? tries[0];
    return meant.map((m) => ({ ...m, path: [...path, ...m.path] }));
  }
  if (issue.code === "invalid_type") return [{ ...needing(path, ...expected(def, issue.input)), otherKind: true }];
  if (issue.code === "invalid_value") return [needing(path, issue.values.map((v) => JSON.stringify(v)).join(" or "))];
  const message = (issue.code === "too_small" || issue.code === "too_big") && outOfBounds(issue);
  return [{ path, message: message || z.core.util.finalizeIssue(issue, undefined, z.config()).message }];
}

/** Something else belongs here. `like`: an example, where one is sure to help. */
export const needing = (path: Path, needs: string, like?: string): Mistake =>
  ({ path, needs, like, message: `needs ${needs}${like === undefined ? "" : `, like ${like}`}` });

const LIST = "a list in [ ]", FIELDS = "fields in { }";
/** Longer examples don't help. */
const EXAMPLE = 60;

/** `{ "life": … }` */
export const fieldsNeeded = (field: string): [needs: string, like: string] => [FIELDS, `{ ${JSON.stringify(field)}: … }`];

function fits(schema: z.ZodType, value: unknown): boolean {
  const before = counting;
  counting = true;
  try {
    return !issuesOf(schema, value).length;
  } finally {
    counting = before;
  }
}

/** What a schema wants instead of a value of another kind, shown with that value where it only lacks what goes around it. */
function expected(def: any, input: unknown): [needs: string, like?: string] {
  const shown = input !== undefined && oneLine(input).length <= EXAMPLE;
  switch (def?.type) {
    case "array": return shown && fits(def.element, input) ? ["a list", oneLine([input])] : [LIST];
    case "tuple": return [LIST];
    case "object": {
      const fields = Object.entries(def.shape as Record<string, z.ZodType>).filter(([key]) => key !== "$schema" && key !== "note");
      const field = shown && fields.find(([, schema]) => fits(schema, input));
      if (field) return [FIELDS, oneLine({ [field[0]]: input })];
      const first = fields.find(([, schema]) => !(schema instanceof z.ZodOptional));
      return first ? fieldsNeeded(first[0]) : [FIELDS];
    }
    case "number": return typeof input === "string" && /^-?\d+$/.test(input) ? ["a whole number without quotes", input] : ["a whole number"];
    case "boolean": return [`true or false${input === "true" || input === "false" ? ", without quotes" : ""}`];
    default: return ["a text in quotes"];
  }
}

/** A number, text or list that is too small, too long… */
function outOfBounds(issue: z.core.$ZodRawIssue<z.core.$ZodIssueTooSmall | z.core.$ZodIssueTooBig>): string {
  const least = issue.code === "too_small", bound = Number(least ? issue.minimum : issue.maximum), { input } = issue;
  if (!Array.isArray(input) && typeof input !== "string") return `needs ${bound} or ${least ? "more" : "less"}`;
  if (!input.length) return `this ${typeof input === "string" ? "text" : "list"} can't be empty`;
  return `needs ${bound} entries, not ${input.length}`;
}

export function report(ctx: { addIssue(issue: any): void }, found: Mistake[]): void {
  for (const m of found) ctx.addIssue({ code: "custom", path: m.path, message: m.message, params: m });
}

/** A word that the game defines: `noun` as in `Mistake.unknown`, `what` as in messages, and where. */
export interface Definition { noun: string; what: string; word: string; path: Path }

/**
 * One message for a word that is unknown in many places. If several places use it, and a word that
 * nothing uses is close to it, the slip is in that definition. If no word is close at all, the first
 * place stands for all. Otherwise each place has a slip of its own; so has each deck with an unknown card.
 */
export function gather(found: Mistake[], definitions: Definition[], used: Set<string>): Mistake[] {
  const groups = new Map<string, Mistake[]>();
  for (const m of found) {
    if (!m.unknown || m.unknown.noun === "card" || m.unknown.noun === "deck") continue;
    const key = JSON.stringify([m.unknown.noun, m.unknown.name]);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const blamed: Mistake[] = [], gone = new Set<Mistake>(), counted = new Map<Mistake, Path[]>();
  let idle = definitions.filter((d) => !used.has(d.word));
  for (const group of [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length)) {
    const { noun, name } = group[0].unknown!;
    const close = nearest(name, idle.filter((d) => d.noun === noun).map((d) => d.word));
    if (close !== null) {
      const { what, path } = idle.find((d) => d.noun === noun && d.word === close)!;
      idle = idle.filter((d) => d.path.join() !== path.join());                        // one slip per definition
      blamed.push({ path, word: true, message: `nothing uses the ${what} "${close}", but ${group.length} places use "${name}". Did you mean "${name}"?` });
      for (const m of group) gone.add(m);
    } else if (group.every((m) => m.meant === undefined)) {
      counted.set(group[0], group.map((m) => m.path));
      for (const m of group.slice(1)) gone.add(m);
    }
  }
  const rest = found.filter((m) => !gone.has(m));
  return [...blamed, ...rest.map((m) => {
    const paths = counted.get(m);
    return paths ? { ...m, message: inPlaces(m.message, paths.length), folded: { message: m.message, paths } } : m;
  })];
}

export const inPlaces = (message: string, places: number): string => (places > 1 ? `${message} (${places} places use it)` : message);
