import { z } from "zod";
import { blocksOf, type Block, type Group } from "./blocks/block.js";

/**
 * `battle`: two-player card battles whose rules, cards and decks are data.
 *
 * A ruleset is `rules.json` plus `cards` (name → card) and `decks` (name → list). Games define
 * words of their own (resources, card types and their numbers, keywords), so the schemas are
 * built per ruleset: `wordsOf` collects the words, and everything that uses one is checked
 * against them. Blocks (`blocks/`) are chosen by their word and then checked by their own strict
 * schema, because Zod's unions can't say which block was meant.
 */

/** A keyword's or a verb's definition, as it stands in the rules. */
export type WordDef = Record<string, any>;

type SchemaName =
  | "ability" | "effects" | "condition" | "pick" | "filter" | "cost" | "changes" | "amount"
  /** One event's name; conditions on a player; and the names of things the game defines. */
  | "event" | "player" | "card" | "keyword" | "type" | "number" | "kind" | "deck" | "phase";

/** The game's own words, and the schemas that refer to each other. */
export interface Words {
  kinds: string[]; numbers: string[]; types: string[]; tags: string[]; zones: string[]; phases: string[];
  cards: string[]; decks: string[];
  keywords: Record<string, WordDef>; verbs: Record<string, WordDef>;
  schema: Record<SchemaName, z.ZodType>;
}

const note = z.string().optional().describe("Anything you want to remember; the game ignores it");
const editorSchema = z.string().optional().describe("For editors: the schema this file follows");
const amount = z.number().int().min(0).max(1000);
const ZONES = ["deck", "hand", "table", "discard"];

// ---------------------------------------------------------------------------------------------
// Mistakes in the words of the format

type Path = (string | number)[];

/** One mistake. `BattleSchema` puts it in the `params` of its Zod issue. */
export interface Mistake {
  path: Path;
  message: string;
  /** The path ends at a wrong or missing word, which the message names: its place is what holds it. */
  word?: boolean;
  /** The section that defines such words: if that can't be read, this mistake only follows from it. */
  from?: string;
  /** The word that was probably meant. */
  meant?: string;
  /** Something is missing. */
  missing?: boolean;
  /** The value is of another kind altogether (text instead of a list, say). */
  otherKind?: boolean;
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

function unknown(what: string, word: string, known: string[], path: Path, from?: string): Mistake {
  const meant = nearest(word, known) ?? undefined;
  return { path, word: true, from, meant, message: `unknown ${what} "${word}"${meant === undefined ? "" : `. Did you mean "${meant}"?`}` };
}

/** What an object's keys are called in messages, and where they are defined (if not "field"). Keyed by definition, which described copies share. */
const labels = new WeakMap<object, { what: string; from: string }>();

/** Runs a schema and explains what is wrong. It reads the raw issues, because they still know their schema and input. */
function mistakesIn(schema: z.ZodType, value: unknown): Mistake[] {
  const { issues } = schema._zod.run({ value, issues: [] }, { async: false }) as z.core.ParsePayload;
  const found = issues.flatMap(explain);
  const at = (path: Path) => JSON.stringify(path);
  const misspelt = new Set(found.filter((m) => m.meant !== undefined).map((m) => at([...m.path.slice(0, -1), m.meant!])));
  return found.filter((m) => !(m.missing && misspelt.has(at(m.path))));
}

function explain(issue: z.core.$ZodRawIssue): Mistake[] {
  const path = (issue.path ?? []) as Path;
  const def = (issue.inst as z.ZodType | undefined)?._zod.def as any;
  if (issue.code === "custom" && issue.params) return [{ ...(issue.params as Mistake), path }];
  if (issue.input === undefined && path.length) return [{ path, word: true, missing: true, message: `needs "${path.at(-1)}"` }];
  if (issue.code === "unrecognized_keys") {
    const { what, from } = labels.get(def) ?? { what: "field", from: undefined };
    return (issue.keys as string[]).map((key) => unknown(what, key, Object.keys(def.shape), [...path, key], from));
  }
  if (issue.code === "invalid_union") {
    // The shape of the value shows which form was meant: one whose mistakes lie deeper, or at least one of the same kind.
    const tries = (def.options as z.ZodType[]).map((o) => mistakesIn(o, issue.input));
    const meant = tries.find((t) => t.every((m) => m.path.length)) ?? tries.find((t) => !t.some((m) => m.otherKind)) ?? tries[0];
    return meant.map((m) => ({ ...m, path: [...path, ...m.path] }));
  }
  return [{ path, message: z.core.util.finalizeIssue(issue, undefined, z.config()).message, otherKind: issue.code === "invalid_type" }];
}

function report(ctx: { addIssue(issue: any): void }, found: Mistake[]): void {
  for (const m of found) ctx.addIssue({ code: "custom", path: m.path, message: m.message, params: m });
}

// ---------------------------------------------------------------------------------------------
// The game's words and the schemas made from them

const obj = (v: unknown): Record<string, any> => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {});
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const texts = (v: unknown): string[] => [...new Set(list(v).filter((x) => typeof x === "string"))];
/** An object's own keys, without the two that are never a word of the game. */
const keysOf = (v: unknown): string[] => Object.keys(obj(v)).filter((k) => k !== "$schema" && k !== "note");
const defsOf = (v: unknown): Record<string, WordDef> => Object.fromEntries(keysOf(v).map((k) => [k, obj(obj(v)[k])]));

/** Words made without a game: any word may stand where a word of the game belongs. */
const isOpen = new WeakSet<Words>();

interface Choice { blocks: Map<string, z.ZodType>; bare: string[]; own: boolean }
/** Schemas that editors get once, under "$defs". `choice`: a place for one of several blocks. */
const shared = new WeakMap<object, { name: string; choice?: () => Choice }>();

function named<T extends z.ZodType>(name: string, schema: T, choice?: () => Choice): T {
  shared.set(schema._zod.def, { name, choice });
  return schema;
}

/** The words a ruleset defines. Never throws: what can't be read defines nothing. */
export function wordsOf(raw: unknown): Words {
  return makeWords(raw, false);
}

function makeWords(raw: unknown, open: boolean): Words {
  const r = obj(raw);
  const w: Words = {
    kinds: texts(obj(r.resources).kinds),
    numbers: texts(keysOf(r.types).flatMap((t) => list(obj(r.types[t]).stats))),
    types: keysOf(r.types),
    tags: texts(keysOf(r.cards).flatMap((c) => obj(r.cards[c]).tag)),
    zones: ZONES,
    phases: texts(list(r.turn).map((p) => obj(p).phase)),
    cards: keysOf(r.cards),
    decks: keysOf(r.decks),
    keywords: defsOf(r.keywords),
    verbs: defsOf(r.verbs),
    schema: {} as Words["schema"],
  };
  if (open) isOpen.add(w);
  const own = (what: string, from: string, known: string[]) => (open ? z.string() : word(what, known, from));
  const s = w.schema;
  s.amount = amount;
  s.event = named("event", word("event", blocksOf("event").map((b) => b.word)));
  s.card = own("card", "cards", w.cards);
  s.deck = own("deck", "decks", w.decks);
  s.type = own("type", "types", w.types);
  s.number = own("number", "types", w.numbers);
  s.kind = own("resource", "resources", w.kinds);
  s.keyword = own("keyword", "keywords", Object.keys(w.keywords));
  s.phase = own("phase", "turn", w.phases);
  s.ability = oneOf(w, "ability");
  s.effects = z.array(oneOf(w, "effect"));
  s.condition = oneOf(w, "condition");
  s.pick = oneOf(w, "pick", ["this", "it", "you", "opponent"]);
  const bound = z.union([amount, s.number]).optional();
  const compared = named("number", z.union([
    amount, s.number, z.strictObject({ atLeast: bound, atMost: bound, exactly: bound, note }),
  ]));
  s.filter = named("filter", keyed(w, w.numbers, compared, { what: "field", from: "types" }, {
    of: z.enum(["you", "opponent"]).optional().describe("Whose cards"),
    type: s.type.optional(),
    other: z.boolean().optional().describe("true: not this card itself"),
    ready: z.boolean().optional(),
    attacking: z.boolean().optional(),
    here: z.enum(["since your turn began"]).optional().describe("Since when it has been in play"),
    damage: compared.optional().describe("The damage on it"),
  }));
  s.player = named("player", keyed(w, w.kinds, compared, { what: "field", from: "resources" }, { life: compared.optional() }));
  s.cost = named("cost", parts(w, "cost", "resources"));
  s.changes = named("changes", parts(w, "change", "types"));
  return w;
}

/** A text that must be one of these words. Editors offer them as choices. */
function word(what: string, known: string[], from?: string): z.ZodType<string> {
  const schema = z.string().superRefine((v, ctx) => {
    if (!known.includes(v)) report(ctx, [unknown(what, v, known, [], from)]);
  });
  return known.length ? schema.meta({ enum: known }) : schema;
}

/** An object whose keys are words of the game, beside some fixed fields. */
function keyed(w: Words, words: string[], value: z.ZodType, label: { what: string; from: string }, fields: Record<string, z.ZodType> = {}): z.ZodType {
  const shape = { ...fields, note };
  const schema = isOpen.has(w)
    ? z.object(shape).catchall(value)
    : z.strictObject({ ...Object.fromEntries(words.map((k) => [k, value.optional()])), ...shape });
  labels.set(schema._zod.def, label);
  return schema;
}

/** Costs and changes: an object in which several blocks stand side by side. */
function parts(w: Words, group: Group, from: string): z.ZodType {
  const blocks = blocksOf(group), own = blocks.find((b) => b.own)!;
  const fixed = blocks.filter((b) => b !== own).map((b) => [b.word, b.value(w).optional().describe(b.text)]);
  return keyed(w, w[own.own!], own.value(w).describe(own.text), { what: group, from }, Object.fromEntries(fixed));
}

/** A name → value object that may also hold a note. */
function names<T extends z.ZodType>(value: T, extra: Record<string, z.ZodType> = {}): z.ZodType<Record<string, z.output<T>>> {
  return z.object({ ...extra, note }).catchall(value) as any;
}

const blockSchema = (w: Words, b: Block) => z.strictObject({ [b.word]: b.value(w), ...b.fields?.(w), note }).describe(b.text);

/** A place where one block of this group stands, or one of the bare words: the word decides which schema checks it. */
function oneOf(w: Words, group: Group, bare: string[] = []): z.ZodType {
  let made: Map<string, z.ZodType> | undefined;
  const known = () => (made ??= new Map(blocksOf(group).map((b) => [b.word, blockSchema(w, b)])));
  const fields = () => new Set(blocksOf(group).flatMap((b) => Object.keys(b.fields?.(w) ?? {})));
  const schema = z.any().superRefine((v, ctx) => {
    if (typeof v === "string" && bare.length) {
      if (!bare.includes(v)) report(ctx, [unknown(group, v, bare, [])]);
      return;
    }
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      ctx.addIssue({ code: "invalid_type", expected: "object", input: v });
      return;
    }
    const keys = keysOf(v), blocks = known(), words = keys.filter((k) => blocks.has(k));
    if (words.length > 1) {
      report(ctx, [{ path: [], message: `one ${group} at a time: this has both "${words[0]}" and "${words[1]}"` }]);
    } else if (words.length === 1) {
      report(ctx, mistakesIn(blocks.get(words[0])!, v).map((m) =>
        (m.missing && m.path.length === 1 ? { ...m, message: `"${words[0]}" ${m.message}` } : m)));
    } else if (!keys.length) {
      report(ctx, [{ path: [], message: `this ${group} is empty` }]);
    } else {
      const beside = fields(), candidates = keys.filter((k) => !beside.has(k)), all = [...blocks.keys()];
      const wrong = candidates.find((k) => nearest(k, all) !== null) ?? candidates[0] ?? keys[0];
      report(ctx, [unknown(group, wrong, all, [wrong], group === "effect" ? "verbs" : undefined)]);
    }
  });
  return named(group, schema, () => ({ blocks: known(), bare, own: group === "effect" && isOpen.has(w) }));
}

// ---------------------------------------------------------------------------------------------
// The files

/** The fields that a card of any type can have; its type's numbers stand beside them. */
const cardFields = (w: Words) => ({
  type: w.schema.type.describe("One of the game's card types") as z.ZodType<string>,
  cost: (w.schema.cost as z.ZodType<Record<string, any>>).optional(),
  keywords: z.array(w.schema.keyword as z.ZodType<string>).optional(),
  abilities: z.array(w.schema.ability as z.ZodType<any>).optional(),
  do: (w.schema.effects as z.ZodType<any[]>).optional().describe("What happens when it is played, in order"),
  token: z.boolean().optional().describe("Only made by other cards, never in a deck"),
  note,
});
type CardFields = z.output<z.ZodObject<ReturnType<typeof cardFields>>>;
/** A card; the other keys are the numbers of its type. */
export interface CardRules extends CardFields { [number: string]: any }

const cardSchema = (w: Words) =>
  keyed(w, w.numbers, amount, { what: "field", from: "types" }, cardFields(w)) as z.ZodType<CardRules>;

const deckFields = (w: Words) => ({
  $schema: editorSchema,
  note,
  cards: keyed(w, w.cards, z.number().int().min(1).max(100), { what: "card", from: "cards" })
    .describe("Card name → how many") as z.ZodType<Record<string, number>>,
});

const rulesSchema = (w: Words) => {
  const effects = w.schema.effects as z.ZodType<any[]>, filter = w.schema.filter as z.ZodType<Record<string, any>>;
  const ability = w.schema.ability as z.ZodType<any>, number = w.schema.number as z.ZodType<string>;
  const deck = w.schema.deck as z.ZodType<string>;
  const income = z.strictObject({
    first: amount.describe("How many you get on your first turn"),
    growsBy: amount.optional().describe("How many more you get each turn after that"),
    max: amount.optional().describe("The most you get in one turn"),
    note,
  });
  return z.strictObject({
    $schema: editorSchema,
    format: z.literal(1).describe("The version of the file format"),
    name: z.string().min(1).describe("The game's name"),
    note,
    players: z.strictObject({ life: z.number().int().min(1).max(1000).describe("The life each player starts with"), note }),
    resources: z.strictObject({
      kinds: z.array(z.string().min(1)).describe("What cards are paid with"),
      income: (keyed(w, w.kinds, income, { what: "resource", from: "resources" }) as z.ZodType<Record<string, z.output<typeof income>>>)
        .optional().describe("What each player gets at the start of their turns"),
      emptyAt: z.enum(["yourTurnStarts"]).describe("When unspent resources vanish"),
      note,
    }),
    types: names(z.strictObject({
      play: z.enum(["main", "anytime"]).describe("main: on your own turn with nothing waiting; anytime: also as an answer"),
      goesTo: z.enum(["table", "discard"]).describe("Where it goes when it has been played"),
      stats: z.array(z.string().min(1)).optional().describe("The numbers that these cards have"),
      note,
    })).describe("The kinds of cards"),
    setup: z.strictObject({
      openingHand: z.number().int().min(0).max(100).describe("Cards each player starts with"),
      mulligan: z.enum(["redraw once"]).optional().describe("Whether players may replace their opening hand; left out: no"),
      secondPlayerExtraCards: z.number().int().min(0).max(100).optional().describe("Extra cards for the player who goes second"),
      note,
    }),
    turn: z.array(z.strictObject({
      phase: z.string().min(1).describe("The phase's name"),
      do: effects.optional().describe("What happens as it starts"),
      act: z.boolean().optional().describe("The player can play cards and use abilities"),
      combat: z.enum(["any time"]).optional().describe("The player can attack"),
      note,
    })).describe("The phases of a turn, in order"),
    responses: z.boolean().describe("Whether players can answer each other"),
    combat: z.strictObject({
      attackers: z.enum(["one at a time"]).describe("How cards attack"),
      who: filter.describe("Which cards can attack"),
      tapToAttack: z.boolean().optional().describe("Whether attacking taps the card"),
      canAttack: z.array(z.union([z.literal("opponent"), filter])).min(1).describe("What can be attacked: the opponent, or cards like these"),
      defence: z.strictObject({
        style: z.enum(["add up"]).describe("add up: the numbers of all defending cards together"),
        stat: number.describe("The number that defends"),
        from: z.array(z.enum(["hand"])).min(1).describe("Where defending cards come from"),
        note,
      }),
      damage: z.strictObject({
        style: z.enum(["difference"]).describe("difference: the attack minus the defence is dealt"),
        power: number.describe("The number that attacks"),
        note,
      }),
      note,
    }),
    keywords: names(ability).optional().describe("The game's own words: each stands for an ability"),
    gameRules: z.array(ability).optional().describe("Abilities that always apply"),
    loses: z.array(w.schema.condition as z.ZodType<any>).describe("A player loses as soon as one of these is true"),
    maxTurns: z.number().int().min(1).max(1000).describe("The game is a draw after this many turns (both players' turns count)"),
    deckRules: z.strictObject({
      size: z.number().int().min(1).max(1000).optional().describe("Cards in a deck"),
      copies: z.number().int().min(1).max(100).optional().describe("The most copies of one card"),
      note,
    }).optional().describe("Decks that break these get a warning, but can be played"),
    cards: names(cardSchema(w), { $schema: editorSchema }).describe("The cards by name"),
    decks: names(z.strictObject(deckFields(w))).describe("The decks by name"),
    seats: z.tuple([deck, deck]).describe("The decks of the first and the second player"),
  });
};

/** A whole game as one ruleset: `rules.json` with its cards and decks. */
export interface BattleRules extends z.output<ReturnType<typeof rulesSchema>> {}
export type DeckRules = BattleRules["decks"][string];

const scenarioSchema = (w: Words) => {
  const card = w.schema.card, count = z.number().int().min(-1000).max(1000);
  const zones = (value: (zone: string) => z.ZodType) => Object.fromEntries(w.zones.map((zone) => [zone, value(zone).optional()]));
  const resources = { what: "field", from: "resources" };
  const inPlay = z.strictObject({
    card,
    ready: z.boolean().optional(),
    damage: amount.optional(),
    new: z.boolean().optional().describe("true: it came into play this turn"),
    note,
  });
  const start = keyed(w, w.kinds, amount, resources, {
    life: count.optional(), ...zones((zone) => z.array(zone === "table" ? z.union([card, inPlay]) : card)),
  }).optional();
  const end = keyed(w, w.kinds, amount, resources, {
    life: count.optional(), ...zones(() => z.union([amount, z.array(card)])),
  }).optional();
  const moves = z.array(z.string());
  return z.strictObject({
    $schema: editorSchema,
    name: z.string().min(1).describe("What this shows"),
    card: (card as z.ZodType<string>).optional().describe("The card it is about"),
    note,
    start: z.strictObject({
      turn: z.number().int().min(1).optional(), phase: w.schema.phase.optional(), you: start, opponent: start, note,
    }).optional().describe("How the game stands; what is left out is as at the start of a game"),
    moves: moves.describe("The moves, as the game writes them"),
    legal: moves.optional().describe("Moves that must be possible afterwards"),
    notLegal: moves.optional().describe("Moves that must not be possible afterwards"),
    expect: z.strictObject({
      you: end, opponent: end,
      cards: names(keyed(w, w.numbers, count, { what: "field", from: "types" }, { ready: z.boolean().optional(), damage: amount.optional() })).optional(),
      winner: z.enum(["you", "opponent", "draw"]).optional(),
      ending: z.string().optional().describe("Why the game ended"),
      note,
    }).optional().describe("How it must stand in the end"),
  });
};
/** A small test of a game's rules. Its file holds one or a list. */
export interface Scenario extends Omit<z.output<ReturnType<typeof scenarioSchema>>, "$schema"> {}

// ---------------------------------------------------------------------------------------------
// The whole ruleset

/** What no single field can see. */
function crossChecks(raw: unknown, w: Words, found: Mistake[]): Mistake[] {
  const r = obj(raw), out: Mistake[] = [];
  for (const [section, what, all] of [["cards", "card", w.cards], ["decks", "deck", w.decks]] as const) {
    for (const name of all) {
      if (/[#>[\]]/.test(name)) out.push({ path: [section, name], message: `a ${what}'s name can't contain #, >, [ or ]` });
    }
  }
  const fixed = Object.keys(cardFields(w));
  for (const name of w.cards) {
    const card = obj(r.cards[name]);
    if (!w.types.includes(card.type)) continue;
    const stats = list(obj(r.types[card.type]).stats);
    for (const n of w.numbers) {
      if (Object.hasOwn(card, n) && !stats.includes(n) && !fixed.includes(n)) {
        out.push({ path: ["cards", name, n], word: true, from: "types", message: `type "${card.type}" has no number "${n}"` });
      }
    }
  }
  if (!found.some((m) => m.path[0] === "turn" || m.meant === "turn")) {
    const phases = list(r.turn).map(obj);
    if (!phases.some((p) => p.act)) out.push({ path: ["turn"], message: 'no phase has "act": true, so nobody could ever do anything' });
    if (!phases.some((p) => p.combat)) out.push({ path: ["combat"], message: 'no phase has "combat": "any time", so nobody could ever attack' });
  }
  return out;
}

/** The section whose words can't be known because of this mistake. */
function unreadable(m: Mistake): string | null {
  const [section, name, field] = m.meant === undefined ? m.path : [...m.path.slice(0, -1), m.meant];
  if (name === undefined) return section as string;
  if (section === "types" && (field === undefined || field === "stats")) return "types";
  return section === "resources" && name === "kinds" ? "resources" : null;
}

/** Everything wrong with a ruleset, except what only follows from another mistake. */
function mistakesOf(raw: unknown): Mistake[] {
  const w = wordsOf(raw), found = mistakesIn(rulesSchema(w), raw);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return found;
  found.push(...crossChecks(raw, w, found));
  const lost = new Set(found.map(unreadable));
  return found.filter((m) => m.from === undefined || !lost.has(m.from));
}

/** Notes among a game's own names would look like a card or a deck to whoever goes through them. */
function withoutNotes(raw: any): BattleRules {
  const rules = structuredClone(raw);
  const decks = Object.values(rules.decks).map((d: any) => d.cards);
  for (const named of [rules.types, rules.resources.income, rules.keywords, rules.cards, rules.decks, ...decks]) {
    if (named) { delete named.$schema; delete named.note; }
  }
  return rules;
}

/** Takes the words from the input, then checks with them. Its output passes unchanged. */
export const BattleSchema: z.ZodType<BattleRules> = z.any().transform((raw, ctx) => {
  const found = mistakesOf(raw);
  report(ctx, found);
  return found.length ? z.NEVER : withoutNotes(raw);
});

// ---------------------------------------------------------------------------------------------
// Schemas for editors and forms

function jsonSchema(schema: z.ZodType): any {
  const defs: Record<string, object> = {};
  const define = (name: string, make: () => object) => {
    if (!(name in defs)) { defs[name] = {}; defs[name] = make(); }
    return { $ref: `#/$defs/${name}` };
  };
  const convert = (s: z.ZodType): any => {
    const { $schema, ...json } = z.toJSONSchema(s, {
      io: "input", unrepresentable: "any",
      override: (c) => {
        const def = shared.get(c.zodSchema._zod.def);
        if (!def || !c.path.length) return;
        const { description } = c.jsonSchema;
        for (const k of Object.keys(c.jsonSchema)) delete (c.jsonSchema as any)[k];
        const make = () => (def.choice ? choices(def.name, def.choice()) : convert(c.zodSchema as unknown as z.ZodType));
        Object.assign(c.jsonSchema, define(def.name, make), description && { description });
      },
    });
    return json;
  };
  const choices = (name: string, { blocks, bare, own }: Choice) => ({
    anyOf: [
      ...(bare.length ? [{ type: "string", enum: bare }] : []),
      ...[...blocks].map(([word, s]) => define(`${name}.${word}`, () => convert(s))),
      ...(own ? [define(`${name}.own`, () => ({
        type: "object", minProperties: 1, propertyNames: { pattern: `^(?!(${[...blocks.keys()].join("|")})$).+$` },
        description: "A verb that the game defines",
      }))] : []),
    ],
  });
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...convert(schema), $defs: defs };
}

/** One schema per kind of file, for editors and forms. With a ruleset, its own words are the choices. */
export function battleJsonSchemas(raw?: unknown): Record<"rules" | "cards" | "deck" | "scenario", object> {
  const w = makeWords(raw, raw === undefined);
  const rules = jsonSchema(rulesSchema(w));
  rules.required = rules.required.filter((k: string) => k !== "cards" && k !== "decks");      // they usually have files of their own
  const scenario = scenarioSchema(w);
  return {
    rules,
    cards: jsonSchema(names(cardSchema(w), { $schema: editorSchema })),
    deck: jsonSchema(z.strictObject({ ...deckFields(w), name: z.string().min(1).describe("The deck's name") })),
    scenario: jsonSchema(z.union([scenario, z.array(scenario)])),
  };
}
