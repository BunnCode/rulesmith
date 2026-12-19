import { z } from "zod";
import type { Family } from "../family.js";
import { PRESETS as RAW_PRESETS, RESOURCE_CARDS } from "./cards.js";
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

export const duelFamily: Family<DuelRules> = {
  id: "duel",
  description: "Two-player card duels (TCG-style): units and spells as data, three combat models, resource cards / any card as a resource / colours, decks and matchups. Hidden hands.",
  schema: DuelRulesSchema,
  presets: PRESETS,
  create: (rules) => new Duel(rules),
  quickCheck: { selfPlay: ["ismcts100", "ismcts400"], games: 100, skill: { strong: "ismcts400", weak: "greedy", games: 60 } },
  profile: duelProfile,
  transforms: {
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
