import { z } from "zod";
import { blocksOf, type Block, type Group } from "./blocks/block.js";
import { crossChecks, numberOf } from "./crosschecks.js";
import { DISTINCT, filled, SAMPLE, takenBy, TAKES, type Taken } from "./defined.js";
import { ANY, partsFor } from "./kinds.js";
import { fieldsNeeded, gather, labelKeys, mistakesIn, nearest, needing, report, unknownWord, type Definition, type Label, type Mistake, type Path } from "./mistakes.js";
import { defsOf, isReserved, keysOf, list, obj, texts } from "./raw.js";
import { BUILT_IN, listed, searched } from "./zones.js";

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
  | "ability" | "effects" | "condition" | "pick" | "filter" | "cost" | "changes"
  /** The parts of a cost that stand in one object, what is added to a cost, and a keyword as a card has it: with what it takes. */
  | "costParts" | "costChange" | "keywordUse"
  /** So much of one resource, or of several. */
  | "gain"
  /** One card or player, where "pick" can also be a list. */
  | "onePick"
  /** A whole number; that, or a number of cards that are counted; how many to choose, and to discard. */
  | "whole" | "amount" | "count" | "discard"
  /** One event's name; conditions on a player; and the names of things the game defines. */
  | "event" | "player" | "card" | "keyword" | "type" | "tag" | "number" | "kind" | "deck" | "phase"
  /** Where a filter looks, and where a card can be put. */
  | "zone" | "place"
  /** A zone that the game adds. */
  | "ownZone";

/** The game's own words, and the schemas that refer to each other. */
export interface Words {
  kinds: string[]; numbers: string[]; types: string[]; tags: string[]; phases: string[];
  /** What costs name: the kinds, `any` and choices of kinds. */
  costs: string[];
  /** Only those that the game adds. */
  zones: string[];
  cards: string[]; decks: string[];
  keywords: Record<string, WordDef>; verbs: Record<string, WordDef>;
  schema: Record<SchemaName, z.ZodType>;
}

const note = z.string().optional().describe("Anything you want to remember; the game ignores it");
const editorSchema = z.string().optional().describe("For editors: the schema this file follows");
const whole = z.number().int().min(0).max(1000);
/** Beside the zones, a filter can look in these. */
const PLACES = ["in play", "any"];

// ---------------------------------------------------------------------------------------------
// The game's words and the schemas made from them

/** Words made without a game: any word may stand where a word of the game belongs. */
const isOpen = new WeakSet<Words>();

interface Choice { blocks: Map<string, z.ZodType>; bare: string[]; own: boolean; nothing?: string }
/** Schemas that editors get once, under "$defs". `choice`: a place for one of several blocks. */
const shared = new WeakMap<object, { name: string; schema: () => z.ZodType; choice?: () => Choice }>();

function named<T extends z.ZodType>(name: string, schema: T, choice?: () => Choice): T {
  shared.set(schema._zod.def, { name, schema: () => schema, choice });
  return schema;
}

/** A named schema that isn't made yet, for a place inside itself: a filter within a filter. */
function within(name: string, get: () => z.ZodType): z.ZodType {
  const schema = z.any().superRefine((v, ctx) => report(ctx, mistakesIn(get(), v)));
  shared.set(schema._zod.def, { name, schema: get });
  return schema;
}

/** A schema that goes by the value: each form gives messages of its own. Editors may choose among all of them. */
function chosenBy(name: string, pick: (v: unknown) => z.ZodType, all: () => z.ZodType[]): z.ZodType {
  const schema = z.any().superRefine((v, ctx) => report(ctx, mistakesIn(pick(v), v)));
  shared.set(schema._zod.def, { name, schema: () => z.union(all()) });
  return schema;
}

/** The words a ruleset defines. Never throws: what can't be read defines nothing. */
export function wordsOf(raw: unknown): Words {
  return makeWords(raw, false);
}

/** `defining`: for editors of the file that defines keywords and verbs, where `$cost` and the like can stand in the place of what a word takes. */
function makeWords(raw: unknown, open: boolean, defining = false): Words {
  const r = obj(raw), fieldsIn = (names: unknown) => texts(names).filter((name) => !isReserved(name)), kinds = fieldsIn(obj(r.resources).kinds);
  const w: Words = {
    kinds,
    numbers: fieldsIn(keysOf(r.types).flatMap((t) => list(obj(r.types[t]).stats))),
    types: keysOf(r.types),
    tags: texts(keysOf(r.cards).flatMap((c) => obj(r.cards[c]).tag)),
    costs: partsFor(kinds, r),
    zones: keysOf(r.zones).filter((zone) => !Object.hasOwn(BUILT_IN, zone)),
    phases: texts(list(r.turn).map((p) => obj(p).phase)),
    cards: keysOf(r.cards),
    decks: keysOf(r.decks),
    keywords: defsOf(r.keywords),
    verbs: defsOf(r.verbs),
    schema: {} as Words["schema"],
  };
  if (open) isOpen.add(w);
  const own = (what: string, from: string, known: string[]) => (open ? z.string() : word({ what, from }, known));
  const s = w.schema;
  const filter = within("filter", () => s.filter), counted = z.strictObject({ count: filter.describe("One for each of these cards"), note });
  const upTo = z.strictObject({ upTo: whole, note });
  const words = [...Object.values(w.keywords), ...Object.values(w.verbs)];
  const taken = (what: Taken): z.ZodType[] =>
    (defining && (open || words.some(({ takes, alsoTakes }) => takes === what || alsoTakes === what)) ? [z.literal(`$${what}`).describe(`What the word takes: "takes": "${what}"`)] : []);
  s.condition = oneOf(w, "condition");
  const one = z.union([whole, counted]);
  const either = z.strictObject({ if: s.condition.describe("What decides"), then: one.describe("The number if it is true"), else: one.describe("The number if it isn't"), note });
  const those = z.strictObject({ count: z.literal("it").describe("One for each card that the last effect or choice dealt with"), note });
  const worked = chosenBy("worked out", (v) => (["if", "then", "else"].some((k) => Object.hasOwn(obj(v), k)) ? either : obj(v).count === "it" ? those : counted), () => [counted, those, either]);
  s.whole = whole;
  s.amount = named("amount", z.union([whole, worked, ...taken("number")]));
  s.count = named("count", z.union([whole, counted, upTo]));
  s.discard = named("discard", z.union([whole, counted, upTo, z.strictObject({ downTo: whole, note }), z.literal("all")]));
  s.event = named("event", word({ what: "event" }, blocksOf("event").map((b) => b.word)));
  s.card = own("card", "cards", w.cards);
  s.deck = own("deck", "decks", w.decks);
  s.type = own("type", "types", w.types);
  s.tag = own("tag", "cards", w.tags);
  s.zone = own("zone", "zones", [...PLACES, "deck", ...searched(w.zones)]);
  s.place = own("zone", "zones", ["hand", "table", "discard", ...w.zones]);
  s.ownZone = own("zone", "zones", w.zones);
  s.number = own("number", "types", w.numbers);
  s.kind = own("resource", "resources", w.kinds);
  s.keyword = own("keyword", "keywords", Object.keys(w.keywords));
  s.keywordUse = usedKeyword(w);
  s.phase = own("phase", "turn", w.phases);
  s.ability = oneOf(w, "ability");
  s.effects = orTaken(z.array(oneOf(w, "effect")), taken("effects"));
  const pick = oneOf(w, "pick");
  s.onePick = orTaken(pick, taken("player"));
  s.pick = named("picks", z.union([pick, z.array(pick).min(1), ...taken("player")]));
  const bound = z.union([whole, s.number, counted]).optional();
  const compared = named("number", z.union([
    whole, s.number, z.strictObject({ atLeast: bound, atMost: bound, exactly: bound, note }), counted,
  ]));
  const anyOf = (one: z.ZodType) => z.union([one, z.array(one).min(1)]).optional();
  s.filter = named("filter", keyed(w, w.numbers, compared, { what: "field", noun: "number", from: "types" }, {
    of: z.enum(["you", "opponent"]).optional().describe("Whose cards"),
    type: anyOf(s.type).describe("Its type, or any of these"),
    tag: anyOf(s.tag).describe("A tag that it has, or any of these"),
    name: anyOf(s.card).describe("Its name, or any of these"),
    keyword: anyOf(s.keyword).describe("A keyword that it has now, or any of these"),
    zone: anyOf(s.zone).describe("Where it is, or any of these; if left out, in play. `\"stack\"` means while it is being played, `\"any\"` every zone whose cards everybody sees"),
    other: z.boolean().optional().describe("true: not this card itself"),
    ready: z.boolean().optional(),
    attacking: z.boolean().optional(),
    defending: z.boolean().optional(),
    defended: z.boolean().optional().describe("Whether something defends against its attack. Before that is settled, an attacker is neither"),
    here: z.enum(["since your turn began"]).optional().describe("Since when it has been in play"),
    cost: compared.optional().describe("What it costs in all, as printed"),
    damage: compared.optional().describe("The damage on it"),
    not: filter.optional().describe("Not a card like this"),
    anyOf: z.array(filter).min(1).optional().describe("Like at least one of these"),
  }));
  s.player = named("player", keyed(w, w.kinds, compared, { what: "field", noun: "resource", from: "resources" }, { life: compared.optional() }));
  const resource = { what: "cost", noun: "resource", from: "resources" };
  const costParts = s.costParts = parts(w, "cost", resource), costList = z.array(orTaken(costParts, taken("cost"))).min(1);
  s.cost = chosenBy("cost", (v) => (Array.isArray(v) ? costList : costParts), () => [costParts, costList, ...taken("cost")]);
  s.costChange = named("costChange", keyed(w, w.costs, z.number().int().min(-1000).max(1000), resource));
  s.gain = keyed(w, w.kinds, whole, { what: "resource", from: "resources" });
  s.changes = named("changes", parts(w, "change", { what: "change", noun: "number", from: "types" }));
  return w;
}

/** This, or what a word takes in its definition. */
const orTaken = (schema: z.ZodType, taken: z.ZodType[]): z.ZodType => (taken.length ? z.union([schema, ...taken]) : schema);

/** What can be given to a word that takes this. */
function givenTo(w: Words, takes: unknown): z.ZodType {
  switch (takes) {
    case "cost": return w.schema.cost;
    case "effects": return w.schema.effects;
    case "number": return whole;
    case "player": return z.enum(["you", "opponent"]);
    default: return z.any();                                                     // what is wrong with it is said where the word is defined
  }
}

const A: Record<Taken, string> = { cost: "a cost", effects: "a list of effects", number: "a number", player: "a player" };

/** A keyword as a card has it: its name, or its name with what it takes. */
function usedKeyword(w: Words): z.ZodType {
  const names = Object.keys(w.keywords), takes = (k: string) => w.keywords[k].takes as Taken;
  const bare = names.filter((k) => !takes(k));
  let made: Map<string, z.ZodType> | undefined;
  const blocks = () => (made ??= new Map(names.filter(takes).map((k) => [k, z.strictObject({ [k]: givenTo(w, takes(k)), note })])));
  const check = (v: unknown): Mistake[] => {
    if (typeof v === "string" && blocks().has(v)) return [{ path: [], word: true, message: `"${v}" takes ${A[takes(v)] ?? "something"}, so it is written { ${JSON.stringify(v)}: … }` }];
    const keys = keysOf(v), [k] = keys;
    if (!k) return mistakesIn(w.schema.keyword, v);
    if (keys.length > 1) return [{ path: [], message: `one keyword at a time: this has both "${k}" and "${keys[1]}"` }];
    if (!names.includes(k)) return [unknownWord({ what: "keyword", from: "keywords" }, k, names, [k])];
    if (!takes(k)) return [{ path: [k], word: true, message: `"${k}" takes nothing, so it stands alone: ${JSON.stringify(k)}` }];
    return mistakesIn(blocks().get(k)!, v);
  };
  const schema = z.any().superRefine((v, ctx) => { if (!isOpen.has(w)) report(ctx, check(v)); });
  const any = () => z.union([z.string(), z.record(z.string(), z.any())]);
  shared.set(schema._zod.def, { name: "keywordUse", schema: any, ...(names.length && !isOpen.has(w) && { choice: () => ({ blocks: blocks(), bare, own: false }) }) });
  return schema;
}

/** The definition of a keyword or a verb. What it takes may stand in it as `$cost` and the like. */
function definition(w: Words, name: string, inner: z.ZodType): z.ZodType {
  const schema = z.any().superRefine((v, ctx) => {
    const found = [...takenWrongly(v), ...mistakesIn(inner, filled(v, SAMPLE))];
    // If a verb has taken the sample's word, that is said where the verb is defined.
    const sound = !found.length && !mistakesIn(w.schema.effects, DISTINCT.effects).length;
    report(ctx, sound ? misplaced(v, mistakesIn(inner, filled(v, DISTINCT))) : found);
  });
  shared.set(schema._zod.def, { name, schema: () => inner, choice: shared.get(inner._zod.def)?.choice });
  return schema;
}

/** Where `$cost` and the like stand in the place of something else: what is wrong there if they are what they say. */
function misplaced(v: unknown, found: Mistake[]): Mistake[] {
  const places = new Map<string, Mistake>();
  for (const { path } of found) {
    let at: any = v, depth = 0;
    while (depth < path.length && !takenBy(at)) at = at?.[path[depth++]];
    const what = takenBy(at), here = path.slice(0, depth);
    if (what) places.set(here.join(), { path: here, message: `"$${what}" stands for ${A[what]}, and something else belongs here` });
  }
  return [...places.values()];
}

/** What a definition says of what its word takes, and doesn't mean. */
function takenWrongly(v: unknown): Mistake[] {
  const { takes, alsoTakes } = obj(v), said = [takes, alsoTakes].filter((what) => what !== undefined), found: Mistake[] = [];
  if (said.some((what) => !TAKES.includes(what))) return [];                      // its schema says so
  const used = new Set<Taken>();
  const walk = (x: unknown, path: Path): void => {
    const what = takenBy(x);
    if (what) {
      used.add(what);
      if (!said.includes(what)) found.push({ path, message: `"$${what}" stands for what the word takes, and it doesn't take ${A[what]}; "takes": "${what}" says so` });
    } else if (Array.isArray(x)) x.forEach((item, i) => walk(item, [...path, i]));
    else for (const k of keysOf(x)) walk(obj(x)[k], [...path, k]);
  };
  walk(v, []);
  if (alsoTakes !== undefined && (takes === undefined || takes === alsoTakes)) found.push({ path: ["alsoTakes"], message: '"alsoTakes" is for a second thing, beside what the word "takes"' });
  for (const what of new Set(said as Taken[])) if (!used.has(what)) found.push({ path: [], message: `it takes ${A[what]}, but "$${what}" stands nowhere in it` });
  return found;
}

/** A text that must be one of these words. Editors offer them as choices. */
function word(label: Label, known: string[]): z.ZodType<string> {
  const schema = z.string().superRefine((v, ctx) => {
    if (!known.includes(v)) report(ctx, [unknownWord(label, v, known, [])]);
  });
  return known.length ? schema.meta({ enum: known }) : schema;
}

/** An object whose keys are words of the game, beside some fixed fields. */
function keyed(w: Words, words: string[], value: z.ZodType, label: Label, fields: Record<string, z.ZodType> = {}): z.ZodType {
  const shape = { ...fields, note };
  const schema = isOpen.has(w)
    ? z.object(shape).catchall(value)
    : z.strictObject({ ...Object.fromEntries(words.map((k) => [k, value.optional()])), ...shape });
  labelKeys(schema, label);
  return schema;
}

/** Costs and changes: an object in which several blocks stand side by side. */
function parts(w: Words, group: Group, label: Label): z.ZodType {
  const blocks = blocksOf(group), own = blocks.find((b) => b.own)!;
  const fixed = blocks.filter((b) => b !== own).map((b) => [b.word, b.value(w).optional().describe(b.text)]);
  return keyed(w, group === "cost" ? w.costs : w[own.own!], own.value(w).describe(own.text), label, Object.fromEntries(fixed));
}

/** A name → value object that may also hold a note. */
function names<T extends z.ZodType>(value: T, extra: Record<string, z.ZodType> = {}): z.ZodType<Record<string, z.output<T>>> {
  return z.object({ ...extra, note }).catchall(value) as any;
}

const blockSchema = (w: Words, b: Block, beside: Record<string, z.ZodType>) =>
  z.strictObject({ [b.word]: b.value(w), ...b.fields?.(w), ...beside, note }).describe(b.text);

/** An effect that is a verb of the game. */
const verbSchema = (w: Words, verb: string) => {
  const { takes, alsoTakes } = w.verbs[verb];
  return z.strictObject({ [verb]: takes === undefined ? z.literal(true) : givenTo(w, takes), ...(alsoTakes !== undefined && { do: givenTo(w, alsoTakes) }), note })
    .describe("A verb that the game defines");
};

/** The definition of a keyword: an ability, or an extra cost. Its fields stand beside what it takes. */
const KEYWORD = { more: ["play"] as Group[], nothing: "Nothing by itself: a word that filters ask for", beside: { takes: z.enum(TAKES).optional().describe("What cards give it: `{ \"extra\": { \"coin\": 1 } }`. In the definition, `$cost` and the like stand for it") } };

/** A place where one block of this group (or of `more`) stands, or a block's word alone: the word decides which schema checks it. `nothing`: it can be empty, and what that means. */
function oneOf(w: Words, group: Group, { more = [], beside = {}, nothing }: { more?: Group[]; beside?: Record<string, z.ZodType>; nothing?: string } = {}): z.ZodType {
  const all = () => [group, ...more].flatMap(blocksOf), verbs = () => (group === "effect" ? Object.keys(w.verbs) : []);
  const bare = blocksOf(group).filter((b) => b.alone).map((b) => b.word);
  let made: Map<string, z.ZodType> | undefined;
  const known = () => (made ??= new Map([
    ...all().filter((b) => !b.alone).map((b) => [b.word, blockSchema(w, b, beside)] as const), ...verbs().map((verb) => [verb, verbSchema(w, verb)] as const),
  ]));
  const fields = () => new Set([...all().flatMap((b) => Object.keys(b.fields?.(w) ?? {})), ...Object.keys(beside)]);
  const schema = z.any().superRefine((v, ctx) => {
    if (typeof v === "string" && bare.length) {
      if (!bare.includes(v)) report(ctx, [unknownWord({ what: group }, v, bare, [])]);
      return;
    }
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      const [needs, like] = fieldsNeeded(typeof v === "string" && known().has(v) ? v : [...known().keys()][0]);
      report(ctx, [{ ...needing([], [...bare.map((b) => JSON.stringify(b)), needs].join(", ").replace(/, (?=fields)/, " or "), like), otherKind: true }]);
      return;
    }
    const keys = keysOf(v), blocks = known(), words = keys.filter((k) => blocks.has(k));
    if (words.length > 1) {
      report(ctx, [{ path: [], message: `one ${group} at a time: this has both "${words[0]}" and "${words[1]}"` }]);
    } else if (words.length === 1) {
      report(ctx, mistakesIn(blocks.get(words[0])!, v).map((m) =>
        (m.missing && m.path.length === 1 ? { ...m, message: `"${words[0]}" ${m.message}` } : m)));
    } else if (!keys.length) {
      if (nothing === undefined) report(ctx, [{ path: [], message: `this ${group} is empty` }]);
    } else {
      const others = fields(), candidates = keys.filter((k) => !others.has(k)), all = [...blocks.keys()];
      const wrong = candidates.find((k) => nearest(k, all) !== null) ?? candidates[0] ?? keys[0];
      report(ctx, [unknownWord({ what: group, from: group === "effect" ? "verbs" : undefined }, wrong, all, [wrong])]);
    }
  });
  return named(group, schema, () => ({ blocks: known(), bare, own: group === "effect" && isOpen.has(w), nothing }));
}

// ---------------------------------------------------------------------------------------------
// The files

/** The fields that a card of any type can have; its type's numbers stand beside them. */
const cardFields = (w: Words) => ({
  type: z.union([w.schema.type, z.array(w.schema.type).min(1)]).describe("One of the game's card types, or several: filters find it by each of them, it has the numbers of all, and the first says how it is played") as z.ZodType<string | string[]>,
  tag: z.array(z.string().min(1)).optional().describe("What else it is, for filters to ask for"),
  cost: (w.schema.cost as z.ZodType<Record<string, any>>).optional(),
  keywords: z.array(w.schema.keywordUse as z.ZodType<any>).optional(),
  abilities: z.array(w.schema.ability as z.ZodType<any>).optional(),
  do: (w.schema.effects as z.ZodType<any[]>).optional().describe("What happens when it is played, in order"),
  token: z.boolean().optional().describe("Only made by other cards, never in a deck"),
  simplified: z.string().optional().describe("What the card does differently from what it stands for; read out with it"),
  note,
});
type CardFields = z.output<z.ZodObject<ReturnType<typeof cardFields>>>;
/** A card; the other keys are the numbers of its type. */
export interface CardRules extends CardFields { [number: string]: any }

const cardSchema = (w: Words) =>
  keyed(w, w.numbers, whole, { what: "field", noun: "number", from: "types" }, cardFields(w)) as z.ZodType<CardRules>;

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
  const block = z.strictObject({
    style: z.enum(["block"]).describe("block: each defending card on the table stands in the way of one attacker, which then doesn't hit what it attacked"),
    who: filter.describe("Which cards can defend"),
    perAttacker: z.enum(["any"]).describe("How many can defend against one attacker: any number"),
    note,
  });
  const addUp = z.strictObject({
    style: z.enum(["add up"]).describe("add up: the numbers of all defending cards together"),
    stat: number.describe("The number that defends"),
    from: z.array(z.enum(["hand"])).min(1).describe("Where defending cards come from"),
    note,
  });
  const defences = { "add up": addUp, block }, noStyle = z.looseObject({ style: z.enum(Object.keys(defences) as ["add up", "block"]) });
  const defence = chosenBy("defence", (v) => defences[obj(v).style as keyof typeof defences] ?? noStyle, () => [addUp, block]) as z.ZodType<z.output<typeof addUp> | z.output<typeof block>>;
  const income = z.strictObject({
    first: whole.describe("How many you get on your first turn"),
    growsBy: whole.optional().describe("How many more you get each turn after that"),
    max: whole.optional().describe("The most you get in one turn"),
    note,
  });
  const label = z.string().min(1).describe("What players call it");
  const renamed = Object.fromEntries(Object.keys(BUILT_IN).map((zone) => [zone, z.strictObject({ label, note }).optional()]));
  const zone = z.strictObject({ label, seenBy: z.enum(["everyone"]).describe("Who sees the cards there"), note });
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
      emptyAt: z.enum(["yourTurnStarts", "phaseEnds"]).describe("When unspent resources vanish: your own as your next turn starts, or everybody's as each phase ends"),
      paying: z.enum(["automatic"]).optional().describe("automatic: cards with an ability `whilePaying` pay for others by themselves, and the tool picks which"),
      note,
    }),
    types: names(z.strictObject({
      play: z.enum(["main", "anytime"]).describe("main: on your own turn with nothing waiting; anytime: also as an answer"),
      goesTo: z.enum(["table", "discard"]).describe("Where it goes when it has been played"),
      perTurn: z.number().int().min(1).max(1000).optional().describe("The most cards of this type that a player can play in one turn; left out: as many as they like"),
      respond: z.literal(false).optional().describe("false: nobody can answer such a card, it happens at once"),
      stats: z.array(z.string().min(1)).optional().describe("The numbers that these cards have"),
      note,
    })).describe("The kinds of cards"),
    zones: (names(zone, renamed) as z.ZodType<Record<string, { label: string; seenBy?: "everyone"; note?: string }>>).optional()
      .describe("More places for cards, such as an exile. A built-in one can get another label"),
    setup: z.strictObject({
      openingHand: z.number().int().min(0).max(100).describe("Cards each player starts with"),
      mulligan: z.enum(["redraw once", "redraw, then put one card back per redraw"]).optional()
        .describe("Whether players may replace their opening hand: once, or as often as they like, but then they put as many of their cards at the bottom of their deck. Left out: no"),
      firstPlayerSkipsDraw: z.boolean().optional().describe("true: the phases of the first turn draw no cards"),
      secondPlayerExtraCards: z.number().int().min(0).max(100).optional().describe("Extra cards for the player who goes second"),
      note,
    }),
    turn: z.array(z.strictObject({
      phase: z.string().min(1).describe("The phase's name"),
      do: effects.optional().describe("What happens as it starts"),
      act: z.boolean().optional().describe("The player can play cards and use abilities"),
      combat: z.union([z.enum(["any time"]), z.literal(true)]).optional().describe("The player can attack: `true` for a phase of attacks, \"any time\" for attacks among their other moves"),
      respond: z.boolean().optional().describe("true: players can also answer when nothing waits: as the player leaves the phase, or after its `do` if nobody plays cards in it"),
      note,
    })).describe("The phases of a turn, in order"),
    responses: z.boolean().describe("Whether players can answer each other"),
    combat: z.strictObject({
      attackers: z.enum(["one at a time", "together"]).describe("How cards attack: each on its own, or all that attack in a phase at the same time"),
      who: filter.describe("Which cards can attack"),
      tapToAttack: z.union([z.boolean(), z.strictObject({ unless: filter.describe("The cards that stay ready"), note })]).optional()
        .describe("Whether attacking taps the card; `{ \"unless\": … }`: it does, except for cards like these"),
      canAttack: z.array(z.union([z.literal("opponent"), filter])).min(1).describe("What can be attacked: the opponent, or cards like these"),
      defence: defence.describe("How cards defend"),
      damage: z.strictObject({
        style: z.enum(["difference", "fight"]).describe("difference: the attack minus the defence is dealt; fight: attackers and the cards that defend against them hit each other at the same moment"),
        power: number.describe("The number that attacks"),
        note,
      }),
      note,
    }).optional().describe("How cards attack; left out: nothing attacks"),
    keywords: names(definition(w, "keyword", oneOf(w, "ability", KEYWORD)) as z.ZodType<WordDef>).optional()
      .describe("The game's own words for cards: each stands for an ability or an extra cost, or for nothing but itself (`{}`) if only filters ask for it"),
    verbs: names(definition(w, "verb", z.strictObject({
      takes: z.enum(TAKES).optional().describe("What stands after it: `{ \"peek\": 2 }`. In the definition, `$number` and the like stand for it"),
      alsoTakes: z.enum(["effects"]).optional().describe("What stands in a `do` beside it, `$effects` in the definition"),
      do: effects.describe("The effects that it stands for"),
      note,
    })) as z.ZodType<WordDef>).optional().describe("The game's own words for what happens: each stands for some effects"),
    gameRules: z.array(ability).optional().describe("Abilities that always apply"),
    loses: z.array(w.schema.condition as z.ZodType<any>).describe("A player loses as soon as one of these is true"),
    maxTurns: z.number().int().min(1).max(1000).describe("The game is a draw after this many turns (both players' turns count)"),
    deckRules: z.strictObject({
      size: z.union([z.number().int().min(1).max(1000), z.strictObject({ min: z.number().int().min(1).max(1000).describe("The fewest cards in a deck"), note })]).optional()
        .describe("Cards in a deck: exactly this many, or at least `min`"),
      copies: z.number().int().min(1).max(100).optional().describe("The most copies of one card"),
      anyNumberOf: z.strictObject({ tag: w.schema.tag.describe("A tag that these cards have") as z.ZodType<string>, note }).optional().describe("Cards for which `copies` doesn't count"),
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
  const zones = (value: (zone: string) => z.ZodType) => Object.fromEntries(listed(w.zones).map((zone) => [zone, value(zone).optional()]));
  const resources = { what: "field", noun: "resource", from: "resources" };
  const inPlay = z.strictObject({
    card,
    ready: z.boolean().optional(),
    damage: whole.optional(),
    new: z.boolean().optional().describe("true: it came into play this turn"),
    note,
  });
  const start = keyed(w, w.kinds, whole, resources, {
    life: count.optional(), ...zones((zone) => z.array(zone === "table" ? z.union([card, inPlay]) : card)),
  }).optional();
  const end = keyed(w, w.kinds, whole, resources, {
    life: count.optional(), ...zones(() => z.union([whole, z.array(card)])),
  }).optional();
  const moves = z.array(z.string());
  return z.strictObject({
    $schema: editorSchema,
    name: z.string().min(1).describe("What this shows"),
    card: (card as z.ZodType<string>).optional().describe("The card it is about"),
    note,
    start: z.strictObject({
      turn: z.number().int().min(1).optional(), phase: w.schema.phase.optional(), you: start, opponent: start, note,
    }).optional().describe("How the game stands. What you leave out: life is as in the rules, resources are 0, all zones but the deck are empty, and the deck is the whole deck"),
    moves: moves.describe("The moves, as the game writes them"),
    legal: moves.optional().describe("Moves that must be possible afterwards"),
    notLegal: moves.optional().describe("Moves that must not be possible afterwards"),
    expect: z.strictObject({
      you: end, opponent: end,
      cards: names(keyed(w, w.numbers, count, { what: "field", noun: "number", from: "types" }, { ready: z.boolean().optional(), damage: whole.optional() })).optional(),
      winner: z.enum(["you", "opponent", "draw"]).optional(),
      ending: z.string().optional().describe("Why the game ended"),
      note,
    }).optional().describe("How it must stand in the end"),
  });
};
/** A small test of a game's rules. Its file holds one or a list. */
export interface Scenario extends Omit<z.output<ReturnType<typeof scenarioSchema>>, "$schema"> {}

/** Everything wrong with a scenario for this game. */
export const scenarioMistakes = (rules: BattleRules, scenario: unknown): Mistake[] => mistakesIn(scenarioSchema(wordsOf(rules)), scenario);

// ---------------------------------------------------------------------------------------------
// The whole ruleset

/** Where the game defines its words. A type's numbers are known to all cards, but belong to that type. */
function definitionsOf(raw: unknown, w: Words): Definition[] {
  const r = obj(raw);
  const inList = (v: unknown, noun: string, what: string, path: (string | number)[]): Definition[] =>
    list(v).flatMap((word, i) => (typeof word === "string" ? [{ noun, what, word, path: [...path, i] }] : []));
  return [
    ...w.types.map((word) => ({ noun: "type", what: "type", word, path: ["types", word] })),
    ...w.types.flatMap((t) => ["number", numberOf(t)].flatMap((noun) => inList(obj(r.types[t]).stats, noun, "number", ["types", t, "stats"]))),
    ...inList(obj(r.resources).kinds, "resource", "resource", ["resources", "kinds"]),
    ...Object.keys(w.keywords).map((word) => ({ noun: "keyword", what: "keyword", word, path: ["keywords", word] })),
    ...Object.keys(w.verbs).map((word) => ({ noun: "effect", what: "verb", word, path: ["verbs", word] })),
    ...w.zones.map((word) => ({ noun: "zone", what: "zone", word, path: ["zones", word] })),
  ];
}

/** Every key and text in a ruleset, except where words are defined: a word that isn't among them is never used. */
function usedWords(raw: unknown): Set<string> {
  const used = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") used.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else for (const k of keysOf(v)) {
      for (const word of [k, ...k.split("/")]) used.add(word);                    // a cost can name a choice of kinds
      walk(obj(v)[k]);
    }
  };
  const { types, resources, keywords, verbs, zones: _, ...rest } = obj(raw);
  const { kinds, ...income } = obj(resources);
  walk([rest, income, Object.values(obj(keywords)), Object.values(obj(verbs)), Object.values(obj(types)).map((t) => ({ ...obj(t), stats: [] }))]);
  return used;
}

/** Words of the game that already mean something in the format where the game would use them. */
function takenWords(definitions: Definition[], w: Words): Mistake[] {
  const plain = makeWords({}, true), keys = (s: z.ZodType) => Object.keys((s as z.ZodObject).shape);
  const taken: Record<string, string[]> = {
    number: [...Object.keys(cardFields(w)), ...keys(plain.schema.filter), ...keys(plain.schema.changes)],
    resource: [ANY, ...keys(plain.schema.costParts), ...keys(plain.schema.player), ...listed([])],
    zone: [...PLACES, ...keys(plain.schema.player)],
    effect: blocksOf("effect").flatMap((b) => [b.word, ...Object.keys(b.fields?.(plain) ?? {})]),
  };
  return definitions.filter((d) => taken[d.noun]?.includes(d.word)).map((d) => (
    { path: d.path, word: true, message: `"${d.word}" is a word of the format, so it can't name a ${d.what}` }));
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
  found.push(...crossChecks(raw, w, found, Object.keys(cardFields(w))));
  const definitions = definitionsOf(raw, w), taken = takenWords(definitions, w), lost = new Set(found.map(unreadable));
  const names = new Set(definitions.filter((d) => taken.some((m) => m.path === d.path)).map((d) => d.word));
  const own = found.filter((m) => (m.from === undefined || !lost.has(m.from)) && !names.has(m.path.at(-1) as string));
  return [...taken, ...gather(own, definitions, usedWords(raw))];
}

/** Notes among a game's own names would look like a card or a deck to whoever goes through them. */
function withoutNotes(raw: any): BattleRules {
  const rules = structuredClone(raw);
  const decks = Object.values(rules.decks).map((d: any) => d.cards);
  for (const named of [rules.types, rules.zones, rules.resources.income, rules.keywords, rules.verbs, rules.cards, rules.decks, ...decks]) {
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
        const make = () => (def.choice ? choices(def.name, def.choice()) : convert(def.schema()));
        Object.assign(c.jsonSchema, define(def.name, make), description && { description });
      },
    });
    return json;
  };
  const choices = (name: string, { blocks, bare, own, nothing }: Choice) => ({
    anyOf: [
      ...(bare.length ? [{ type: "string", enum: bare }] : []),
      ...[...blocks].map(([word, s]) => define(`${name}.${word}`, () => convert(s))),
      ...(own ? [define(`${name}.own`, () => ({
        type: "object", minProperties: 1, propertyNames: { pattern: `^(?!(${[...blocks.keys()].join("|")})$).+$` },
        description: "A verb that the game defines",
      }))] : []),
      ...(nothing === undefined ? [] : [define(`${name}.nothing`, () => convert(z.strictObject({ note }).describe(nothing)))]),
    ],
  });
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...convert(schema), $defs: defs };
}

/** One schema per kind of file, for editors and forms. With a ruleset, its own words are the choices. */
export function battleJsonSchemas(raw?: unknown): Record<"rules" | "cards" | "deck" | "scenario", object> {
  const w = makeWords(raw, raw === undefined);
  const rules = jsonSchema(rulesSchema(makeWords(raw, raw === undefined, true)));
  rules.required = rules.required.filter((k: string) => k !== "cards" && k !== "decks");      // they usually have files of their own
  const scenario = scenarioSchema(w);
  return {
    rules,
    cards: jsonSchema(names(cardSchema(w), { $schema: editorSchema })),
    deck: jsonSchema(z.strictObject({ ...deckFields(w), name: z.string().min(1).describe("The deck's name") })),
    scenario: jsonSchema(z.union([scenario, z.array(scenario)])),
  };
}
