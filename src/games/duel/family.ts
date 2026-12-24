import { z } from "zod";
import type { Family, Seating } from "../family.js";
import { PRESETS as RAW_PRESETS, RESOURCE_CARDS } from "./cards.js";
import { duelContent } from "./content.js";
import { Duel } from "./duel.js";
import { duelProfile } from "./profile.js";
import { DuelRulesSchema, type DuelRules } from "./rules.js";

const PRESETS: Record<string, DuelRules> = Object.fromEntries(
  Object.entries(RAW_PRESETS).map(([k, r]) => [k, DuelRulesSchema.parse(r)]),
);

/** Decks without their resource cards. */
function stripResources(r: DuelRules): DuelRules["decks"] {
  return Object.fromEntries(Object.entries(r.decks).map(([name, list]) => [
    name, Object.fromEntries(Object.entries(list).filter(([card]) => r.cards[card]?.type !== "resource")),
  ]));
}

/**
 * Switch a ruleset to another resource system, keeping its cards and decks:
 * anyCard (any card as a resource), cards (`count` resource cards added to every deck, split
 * by the colours each deck needs), or steady (+1 every turn, no resource plays).
 */
function resourceSystem(r: DuelRules, a: { system: "anyCard" | "cards" | "steady"; count: number }): DuelRules {
  const decks = stripResources(r);
  const res = { ...r.resources, gainPerTurn: 0, anyCardAsResource: false, playsPerTurn: 1 };
  if (a.system === "anyCard") return { ...r, decks, resources: { ...res, anyCardAsResource: true } };
  if (a.system === "steady") return { ...r, decks, resources: { ...res, gainPerTurn: 1, playsPerTurn: 0 } };
  const cards = { ...r.cards };
  const sourceFor = (colour: string | null) => {
    const existing = Object.entries(cards).find(([, c]) => c.type === "resource" && (c.colour ?? null) === colour);
    if (existing) return existing[0];
    const name = colour ? `${colour[0].toUpperCase()}${colour.slice(1)} Source` : "Crystal";
    cards[name] = { type: "resource", cost: 0, needs: {}, colour: colour ?? undefined, attack: 0, health: 1, keywords: [], effects: [] };
    return name;
  };
  for (const [name, list] of Object.entries(decks)) {
    const need: Record<string, number> = {};
    for (const [card, k] of Object.entries(list)) {
      for (const [col, n] of Object.entries(r.cards[card].needs)) need[col] = (need[col] ?? 0) + n * k;
    }
    const cols = Object.keys(need);
    if (!cols.length) { list[sourceFor(null)] = a.count; continue; }
    const all = cols.reduce((s, c) => s + need[c], 0);
    let left = a.count;
    cols.forEach((col, i) => {
      const k = i === cols.length - 1 ? left : Math.round((a.count * need[col]) / all);
      if (k > 0) list[sourceFor(col)] = k;
      left -= k;
    });
    decks[name] = list;
  }
  return { ...r, cards, decks, resources: res };
}

/**
 * Stats of a plain ("vanilla") unit of a given cost, fitted on the pool's own plain units
 * (no keywords, no effects): total stats = a + b × cost by least squares, split with attack
 * ≤ health. With fewer than two distinct costs to fit on, total = 2 × cost + 1 (the sample
 * pool's curve). This is the "vanilla test" of card design: what an average card of that
 * cost is worth.
 */
export function vanillaStats(r: DuelRules, cost: number): { attack: number; health: number } {
  const plain = Object.values(r.cards).filter((c) => c.type === "unit" && c.cost > 0 && !c.keywords.length && !c.effects.length);
  let a = 1, b = 2;
  if (new Set(plain.map((c) => c.cost)).size >= 2) {
    const n = plain.length;
    const mx = plain.reduce((s, c) => s + c.cost, 0) / n;
    const my = plain.reduce((s, c) => s + c.attack + c.health, 0) / n;
    const sxx = plain.reduce((s, c) => s + (c.cost - mx) ** 2, 0);
    const sxy = plain.reduce((s, c) => s + (c.cost - mx) * (c.attack + c.health - my), 0);
    b = sxy / sxx;
    a = my - b * mx;
  }
  const total = Math.max(2, Math.round(a + b * cost));
  const attack = Math.min(20, Math.floor(total / 2));
  return { attack, health: Math.max(1, Math.min(30, total - attack)) };
}

/**
 * The ban test: remove every copy of a card from the decks (all, or one) and fill the gap
 * with a replacement, so deck size and curve stay as they were:
 *  - "vanilla" (default): a plain unit of the same cost and colour needs (vanillaStats);
 *    for a resource card this is the same as "none";
 *  - another card of the pool, by name;
 *  - "none": the deck just gets smaller (fatigue comes sooner, draws are more consistent).
 */
function banCard(r: DuelRules, a: { card: string; deck?: string; replaceWith: string }): DuelRules {
  const banned = r.cards[a.card];
  if (!banned) throw new Error(`banCard: unknown card "${a.card}"`);
  if (a.deck !== undefined && !r.decks[a.deck]) throw new Error(`banCard: unknown deck "${a.deck}"`);
  const cards = { ...r.cards };
  let replacement: string | null = null;
  if (a.replaceWith === "vanilla" && banned.type !== "resource") {
    const colours = Object.entries(banned.needs).sort(([x], [y]) => x.localeCompare(y));
    replacement = `Vanilla ${banned.cost}${colours.map(([c, k]) => ` ${k}${c}`).join("")}`;
    if (!cards[replacement]) {
      cards[replacement] = {
        type: "unit", cost: banned.cost, needs: { ...banned.needs }, colour: banned.colour, ...vanillaStats(r, banned.cost),
        keywords: [], effects: [],
      };
    }
  } else if (a.replaceWith !== "none" && a.replaceWith !== "vanilla") {
    if (!cards[a.replaceWith]) throw new Error(`banCard: unknown replacement card "${a.replaceWith}"`);
    if (a.replaceWith === a.card) throw new Error("banCard: a card can't replace itself");
    replacement = a.replaceWith;
  }
  let found = false;
  const decks = Object.fromEntries(Object.entries(r.decks).map(([name, list]) => {
    const copies = list[a.card];
    if (!copies || (a.deck !== undefined && name !== a.deck)) return [name, list];
    found = true;
    const out = { ...list };
    delete out[a.card];
    if (replacement) out[replacement] = (out[replacement] ?? 0) + copies;
    return [name, out];
  }));
  if (!found) throw new Error(`banCard: no deck${a.deck ? ` "${a.deck}"` : ""} has "${a.card}", so the ban would change nothing`);
  return { ...r, cards, decks };
}

const seating: Seating<DuelRules> = {
  noun: "deck",
  entries: (r) => Object.keys(r.decks),
  lineup: (r) => [...r.seats],
  seat: (r, lineup) => ({ ...r, seats: [lineup[0], lineup[1]] }),
};

export const duelFamily: Family<DuelRules> = {
  id: "duel",
  description: "Two-player card duels (TCG-style): units and spells as data, three combat models, resource cards / any card as a resource / colours, decks and matchups. Hidden hands.",
  schema: DuelRulesSchema,
  presets: PRESETS,
  create: (rules) => new Duel(rules),
  quickCheck: { selfPlay: ["ismcts100", "ismcts400"], games: 100, skill: { strong: "ismcts400", weak: "greedy", games: 60 } },
  profile: duelProfile,
  seating,
  meta: seating,
  content: duelContent,
  transforms: {
    banCard: {
      description: "The ban test: remove every copy of a card from the decks (or from one deck) and put a replacement in its place: vanilla (a plain unit of the same cost, stats from the pool's plain units), another card by name, or none (the deck gets smaller). Compare the decks' matchups with the baseline.",
      args: z.strictObject({
        card: z.string().min(1).describe("The card to ban"),
        deck: z.string().min(1).optional().describe("Only from this deck (default: every deck)"),
        replaceWith: z.string().min(1).default("vanilla").describe("vanilla, none, or a card name"),
      }),
      apply: banCard,
    },
    resourceSystem: {
      description: "Switch the resource system, keeping cards and decks: anyCard (any card as a resource), cards (add `count` resource cards to every deck, split by the colours it needs), or steady (+1 resource every turn, no resource plays).",
      args: z.strictObject({
        system: z.enum(["anyCard", "cards", "steady"]),
        count: z.number().int().min(0).max(40).default(RESOURCE_CARDS),
      }),
      apply: resourceSystem,
    },
    mirror: {
      description: "Both seats play the same deck.",
      args: z.strictObject({ deck: z.string().min(1) }),
      apply: (r, a) => ({ ...r, seats: [a.deck, a.deck] }),
    },
    swapSeats: {
      description: "Swap the decks of the two seats.",
      args: z.strictObject({}),
      apply: (r) => ({ ...r, seats: [r.seats[1], r.seats[0]] }),
    },
  },
};
