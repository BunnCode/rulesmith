import { z } from "zod";
import { blocksOf, type Block, type Group } from "./blocks/block.js";
import { isCardEvent } from "./blocks/events.js";
import { misplacedFilters } from "./filters.js";
import { fieldsNeeded, gather, labelKeys, mistakesIn, nearest, needing, report, unknownWord, type Definition, type Label, type Mistake, type Path } from "./mistakes.js";
import { BUILT_IN, IN_PLAY, listed, searched } from "./zones.js";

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
  /** A whole number; that, or a number of cards that are counted; how many to choose, and to discard. */
  | "whole" | "amount" | "count" | "discard"
  /** One event's name; conditions on a player; and the names of things the game defines. */
  | "event" | "player" | "card" | "keyword" | "type" | "tag" | "number" | "kind" | "deck" | "phase"
  /** Where a filter looks, and where a card can be put. */
  | "zone" | "place";

/** The game's own words, and the schemas that refer to each other. */
export interface Words {
  kinds: string[]; numbers: string[]; types: string[]; tags: string[]; phases: string[];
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
  s.whole = whole;
  s.amount = named("amount", z.union([whole, counted]));
  s.count = named("count", z.union([whole, counted, upTo]));
  s.discard = named("discard", z.union([whole, counted, upTo, z.strictObject({ downTo: whole, note }), z.literal("all")]));
  s.event = named("event", word({ what: "event" }, blocksOf("event").map((b) => b.word)));
  s.card = own("card", "cards", w.cards);
  s.deck = own("deck", "decks", w.decks);
  s.type = own("type", "types", w.types);
  s.tag = own("tag", "cards", w.tags);
  s.zone = own("zone", "zones", [...PLACES, "deck", ...searched(w.zones)]);
  s.place = own("zone", "zones", ["hand", "discard", ...w.zones]);
  s.number = own("number", "types", w.numbers);
  s.kind = own("resource", "resources", w.kinds);
  s.keyword = own("keyword", "keywords", Object.keys(w.keywords));
  s.phase = own("phase", "turn", w.phases);
  s.ability = oneOf(w, "ability");
  s.effects = z.array(oneOf(w, "effect"));
  s.condition = oneOf(w, "condition");
  const pick = oneOf(w, "pick");
  s.pick = named("picks", z.union([pick, z.array(pick).min(1)]));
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
    here: z.enum(["since your turn began"]).optional().describe("Since when it has been in play"),
    cost: compared.optional().describe("What it costs in all, as printed"),
    damage: compared.optional().describe("The damage on it"),
    not: filter.optional().describe("Not a card like this"),
    anyOf: z.array(filter).min(1).optional().describe("Like at least one of these"),
  }));
  s.player = named("player", keyed(w, w.kinds, compared, { what: "field", noun: "resource", from: "resources" }, { life: compared.optional() }));
  s.cost = named("cost", parts(w, "cost", { what: "cost", noun: "resource", from: "resources" }));
  s.changes = named("changes", parts(w, "change", { what: "change", noun: "number", from: "types" }));
  return w;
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
  return keyed(w, w[own.own!], own.value(w).describe(own.text), label, Object.fromEntries(fixed));
}

/** A name → value object that may also hold a note. */
function names<T extends z.ZodType>(value: T, extra: Record<string, z.ZodType> = {}): z.ZodType<Record<string, z.output<T>>> {
  return z.object({ ...extra, note }).catchall(value) as any;
}

const blockSchema = (w: Words, b: Block) => z.strictObject({ [b.word]: b.value(w), ...b.fields?.(w), note }).describe(b.text);

/** A place where one block of this group stands, or a block's word alone: the word decides which schema checks it. */
function oneOf(w: Words, group: Group): z.ZodType {
  const bare = blocksOf(group).filter((b) => b.alone).map((b) => b.word);
  let made: Map<string, z.ZodType> | undefined;
  const known = () => (made ??= new Map(blocksOf(group).filter((b) => !b.alone).map((b) => [b.word, blockSchema(w, b)])));
  const fields = () => new Set(blocksOf(group).flatMap((b) => Object.keys(b.fields?.(w) ?? {})));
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
      report(ctx, [{ path: [], message: `this ${group} is empty` }]);
    } else {
      const beside = fields(), candidates = keys.filter((k) => !beside.has(k)), all = [...blocks.keys()];
      const wrong = candidates.find((k) => nearest(k, all) !== null) ?? candidates[0] ?? keys[0];
      report(ctx, [unknownWord({ what: group, from: group === "effect" ? "verbs" : undefined }, wrong, all, [wrong])]);
    }
  });
  return named(group, schema, () => ({ blocks: known(), bare, own: group === "effect" && isOpen.has(w) }));
}

// ---------------------------------------------------------------------------------------------
// The files

/** The fields that a card of any type can have; its type's numbers stand beside them. */
const cardFields = (w: Words) => ({
  type: w.schema.type.describe("One of the game's card types") as z.ZodType<string>,
  tag: z.array(z.string().min(1)).optional().describe("What else it is, for filters to ask for"),
  cost: (w.schema.cost as z.ZodType<Record<string, any>>).optional(),
  keywords: z.array(w.schema.keyword as z.ZodType<string>).optional(),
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
      emptyAt: z.enum(["yourTurnStarts"]).describe("When unspent resources vanish"),
      note,
    }),
    types: names(z.strictObject({
      play: z.enum(["main", "anytime"]).describe("main: on your own turn with nothing waiting; anytime: also as an answer"),
      goesTo: z.enum(["table", "discard"]).describe("Where it goes when it has been played"),
      stats: z.array(z.string().min(1)).optional().describe("The numbers that these cards have"),
      note,
    })).describe("The kinds of cards"),
    zones: (names(zone, renamed) as z.ZodType<Record<string, { label: string; seenBy?: "everyone"; note?: string }>>).optional()
      .describe("More places for cards, such as an exile. A built-in one can get another label"),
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

/** What no single field can see. */
function crossChecks(raw: unknown, w: Words, found: Mistake[]): Mistake[] {
  const r = obj(raw), out: Mistake[] = [];
  for (const [section, what, all] of [["cards", "card", w.cards], ["decks", "deck", w.decks], ["zones", "zone", w.zones]] as const) {
    for (const name of all) {
      const path = [section, name];
      if (name === "") out.push({ path, message: `a ${what}'s name can't be empty` });
      else if (name !== name.trim()) out.push({ path, message: `a ${what}'s name can't start or end with a space, as "${name}" does` });
      else if (/[#>[\]]/.test(name)) out.push({ path, message: `a ${what}'s name can't contain #, >, [ or ]` });
      // Moves are found by their texts: "choose P2", "play X > P2 Y" and "use X (2)" must mean one thing each.
      else if (what === "card" && /^P[12]( |$)/.test(name)) {
        out.push({ path, message: "a card's name can't be P1 or P2, or start with one of them: that is what moves call the players" });
      } else if (what === "card" && / \(\d+\)$/.test(name)) {
        out.push({ path, message: "a card's name can't end with a number in brackets: that is how moves count abilities" });
      }
    }
  }
  // "__proto__" is no ordinary name in JavaScript: what goes by it is skipped unchecked, or not found.
  const reserved = (path: (string | number)[], what: string) => out.push({ path, message: `a ${what}'s name can't be "__proto__"` });
  for (const name of w.cards) if (name === "__proto__") reserved(["cards", name], "card");
  for (const name of w.decks) if (name === "__proto__") reserved(["decks", name], "deck");
  for (const name of w.zones) {
    if (name === "__proto__") reserved(["zones", name], "zone");
    if (w.kinds.includes(name)) out.push({ path: ["zones", name], message: `"${name}" is a resource already, so it can't name a zone` });
  }
  const fixed = Object.keys(cardFields(w));
  for (const name of w.cards) {
    const card = obj(r.cards[name]);
    if (!w.types.includes(card.type)) continue;
    const stats = list(obj(r.types[card.type]).stats);
    for (const n of w.numbers) {
      if (Object.hasOwn(card, n) && !stats.includes(n) && !fixed.includes(n)) {
        out.push({
          path: ["cards", name, n], word: true, from: "types", unknown: { noun: numberOf(card.type), name: n },
          message: `type "${card.type}" has no number "${n}"`,
        });
      }
    }
  }
  if (!found.some((m) => m.path[0] === "turn" || m.meant === "turn")) {
    const phases = list(r.turn).map(obj);
    if (!phases.some((p) => p.act)) out.push({ path: ["turn"], message: 'no phase has "act": true, so nobody could ever do anything' });
    if (!phases.some((p) => p.combat)) out.push({ path: ["combat"], message: 'no phase has "combat": "any time", so nobody could ever attack' });
  }
  for (const name of w.phases) {
    const n = list(r.turn).filter((p) => obj(p).phase === name).length;
    if (n > 1) out.push({ path: ["turn"], message: `${n} phases are called "${name}"; moves and scenarios go by the name, so each needs its own` });
  }
  // A number's name means this card's number. The rules of the game stand on no card.
  list(r.loses).forEach((condition, i) => {
    const you = obj(obj(condition).you);
    for (const what of keysOf(you)) {
      const names = [you[what], ...Object.values(obj(you[what]))].filter((v) => w.numbers.includes(v));
      for (const name of new Set(names)) {
        out.push({ path: ["loses", i, "you", what], message: `there is no card here that could have a number "${name}"` });
      }
    }
  });
  out.push(...neverPlayable(r, w), ...misplacedFilters(r));
  return out;
}

/** What each part of the format allows, but what could never happen, or never be paid, where it stands. */
function neverPlayable(r: Record<string, any>, w: Words): Mistake[] {
  const out: Mistake[] = [];
  const unasked = (path: Path, picks: unknown) => {
    if ([picks].flat().some((pick) => Object.hasOwn(obj(pick), "target"))) {
      out.push({ path, message: 'nobody is asked for a "target" here; "each" means all cards like this' });
    }
  };
  /** Cards are chosen and found while effects happen. */
  const unsettled = (path: Path, picks: unknown) => {
    const word = ["choose", "top"].find((w) => [picks].flat().some((pick) => Object.hasOwn(obj(pick), w)));
    if (word) out.push({ path, message: `"${word}" is settled as an effect happens, and this ability has no effects; "each" means all cards like this` });
  };
  const forCards = (path: Path, node: any) => {
    if (!Object.hasOwn(obj(node), "give")) return;
    for (const pick of new Set([node.to].flat())) {
      if (pick === "you" || pick === "opponent") out.push({ path, message: `"${pick}" is a player, and only cards have numbers and keywords` });
    }
  };
  /** `asked`: there is a moment at which the player chooses targets. */
  const effects = (path: Path, node: any, asked: boolean) => list(obj(node).do).forEach((effect, i) => {
    const at = [...path, "do", i], { type } = obj(obj(r.cards)[obj(effect).create]);
    if (obj(obj(r.types)[type]).goesTo === "discard") {
      out.push({ path: at, message: `"${effect.create}" can't come into play: cards of type "${type}" go to the discard pile` });
    }
    if (!asked) unasked(at, Object.values(obj(effect)).flat());
    const { count, ...rest } = obj(effect), chooses = Object.values(rest).flat().some((pick) => Object.hasOwn(obj(pick), "choose"));
    if (count !== undefined && !chooses && !Object.hasOwn(rest, "create")) {
      out.push({ path: at, message: '"count" says how many cards to "choose", and this effect lets nobody choose' });
    }
    forCards(at, effect);
  });
  const ability = (path: Path, node: any) => {
    effects(path, node, !Object.hasOwn(obj(node), "asSoonAs"));
    const { to } = obj(node);                                                      // of "while" and "always"
    unasked(path, to);
    unsettled(path, to);
    for (const pick of new Set([to].flat())) {
      const outside = [obj(obj(pick).each).zone ?? []].flat().find((zone) => !["in play", ...IN_PLAY].includes(zone));
      if (outside !== undefined) out.push({ path, message: `only cards in play can be changed, so "zone" can't be "${outside}" here` });
    }
    if ([to].flat().includes("it")) {
      out.push({ path, message: '"it" is what an effect dealt with, and this ability has no effects; "this" means the card itself' });
    }
    forCards(path, node);
  };
  for (const name of w.cards) {
    const card = obj(r.cards[name]), path = ["cards", name];
    if (obj(card.cost).tap === "this") {
      out.push({ path: [...path, "cost"], message: "a card is played from the hand, where it can't be tapped" });
    }
    if (obj(card.cost).sacrifice === "this") {
      out.push({ path: [...path, "cost"], message: "a card is played from the hand, where it can't be sacrificed; \"discard\" is for cards in the hand" });
    }
    const keywords = list(card.keywords);
    for (const k of new Set(keywords.filter((k, i) => keywords.indexOf(k) < i))) out.push({ path, message: `the keyword "${k}" is here twice` });
    effects(path, card, true);
    list(card.abilities).forEach((a, i) => ability([...path, "abilities", i], a));
  }
  for (const [name, keyword] of Object.entries(w.keywords)) ability(["keywords", name], keyword);
  list(r.turn).forEach((phase, i) => effects(["turn", i], phase, false));
  list(r.gameRules).forEach((rule, i) => {
    const path = ["gameRules", i], event = [obj(rule).when].flat().find(isCardEvent);
    if (event) out.push({ path, message: `"${event}" happens to a card, and a rule of the game stands on none` });
    if (Object.hasOwn(obj(rule), "pay")) out.push({ path, message: '"pay" needs a card whose player pays; a rule of the game stands on none' });
    for (const word of ["while", "always"]) {
      if (Object.hasOwn(obj(rule), word)) out.push({ path, message: `"${word}" lasts as long as its card is in play, and a rule of the game stands on none` });
    }
    ability(path, rule);
  });
  return out;
}

const numberOf = (type: string) => `number of ${type}`;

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
    ...w.zones.map((word) => ({ noun: "zone", what: "zone", word, path: ["zones", word] })),
  ];
}

/** Every key and text in a ruleset, except where words are defined: a word that isn't among them is never used. */
function usedWords(raw: unknown): Set<string> {
  const used = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") used.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else for (const k of keysOf(v)) { used.add(k); walk(obj(v)[k]); }
  };
  const { types, resources, keywords, zones: _, ...rest } = obj(raw);
  const { kinds, ...income } = obj(resources);
  walk([rest, income, Object.values(obj(keywords)), Object.values(obj(types)).map((t) => ({ ...obj(t), stats: [] }))]);
  return used;
}

/** Words of the game that already mean something in the format where the game would use them. */
function takenWords(definitions: Definition[], w: Words): Mistake[] {
  const plain = makeWords({}, true), keys = (s: z.ZodType) => Object.keys((s as z.ZodObject).shape);
  const taken: Record<string, string[]> = {
    number: [...Object.keys(cardFields(w)), ...keys(plain.schema.filter), ...keys(plain.schema.changes)],
    resource: [...keys(plain.schema.cost), ...keys(plain.schema.player), ...listed([])],
    zone: [...PLACES, ...keys(plain.schema.player)],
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
  found.push(...crossChecks(raw, w, found));
  const definitions = definitionsOf(raw, w), taken = takenWords(definitions, w), lost = new Set(found.map(unreadable));
  const names = new Set(definitions.filter((d) => taken.some((m) => m.path === d.path)).map((d) => d.word));
  const own = found.filter((m) => (m.from === undefined || !lost.has(m.from)) && !names.has(m.path.at(-1) as string));
  return [...taken, ...gather(own, definitions, usedWords(raw))];
}

/** Notes among a game's own names would look like a card or a deck to whoever goes through them. */
function withoutNotes(raw: any): BattleRules {
  const rules = structuredClone(raw);
  const decks = Object.values(rules.decks).map((d: any) => d.cards);
  for (const named of [rules.types, rules.zones, rules.resources.income, rules.keywords, rules.cards, rules.decks, ...decks]) {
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
