import { z } from "zod";

/**
 * `tricks`: generic trick-taking. A deck of `suits` × `ranks` cards (rank 1 lowest) is
 * dealt one card at a time (chance plies). In each trick every player plays one card,
 * the leader's suit must be followed if possible (knob), and the highest trump, else
 * the highest card of the led suit, wins the trick and leads the next. Hands are hidden:
 * agents see only their own hand, the table and what has been played.
 *
 * Knobs: players and partnerships, deck shape and hand size (undealt cards stay hidden),
 * trump (none, a fixed suit, or a suit drawn each hand), follow-suit, what scores
 * (tricks, avoiding tricks, or card points), and hands per game.
 */
export const TricksRulesSchema = z.object({
  name: z.string().min(1).describe("Ruleset name"),
  players: z.number().int().min(2).max(6).describe("Number of players"),
  partnerships: z.boolean().default(false)
    .describe("Players sit in two teams, alternating around the table (needs an even number of players); a team scores together"),
  suits: z.number().int().min(1).max(6).describe("Suits in the deck"),
  ranks: z.number().int().min(2).max(16).describe("Cards per suit (rank 1 is lowest)"),
  handSize: z.number().int().min(1).max(20).describe("Cards dealt to each player per hand; leftover cards stay face down, unseen"),
  trump: z.enum(["none", "fixed", "random"]).default("none")
    .describe("none; fixed = the first suit is always trump; random = a trump suit is drawn (openly) before each hand"),
  mustFollow: z.boolean().default(true).describe("Players must follow the led suit if they can"),
  scoring: z.enum(["tricks", "avoid", "points"]).default("tricks")
    .describe("tricks: +1 per trick won; avoid: -1 per trick won; points: the cards won score (rank minus ranks-5, if positive: the top five ranks score 1-5)"),
  hands: z.number().int().min(1).max(10).default(1).describe("Hands per game; the first leader rotates each hand"),
}).superRefine((r, ctx) => {
  const issue = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
  if (r.players * r.handSize > r.suits * r.ranks) issue(`${r.players} × ${r.handSize} cards needs a bigger deck than ${r.suits} × ${r.ranks}`, "handSize");
  if (r.partnerships && (r.players % 2 !== 0 || r.players < 4)) issue("partnerships need 4 or 6 players", "partnerships");
  if (r.suits * r.ranks > 64) issue("at most 64 cards", "ranks");
  if (r.trump !== "none" && r.suits < 2) issue("trump needs at least 2 suits", "trump");
});

export type TricksRules = z.output<typeof TricksRulesSchema>;

const base = { partnerships: false, trump: "none", mustFollow: true, scoring: "tricks", hands: 1 } as const;

export const PRESETS: Record<string, TricksRules> = {
  /** Three players, small deck, no trump: the quick sweep base. */
  three: { ...base, name: "tricks-3p", players: 3, suits: 4, ranks: 6, handSize: 6 },
  /** Four players in two partnerships, trump drawn each hand, two hands. */
  partners: { ...base, name: "tricks-partners", players: 4, partnerships: true, suits: 4, ranks: 8, handSize: 8, trump: "random", hands: 2 },
  /** Four players, every trick is bad: avoid winning them. */
  avoid: { ...base, name: "tricks-avoid", players: 4, suits: 4, ranks: 7, handSize: 7, scoring: "avoid" },
  /** Two players with a hidden leftover deck: the smallest hidden-information case. */
  duel: { ...base, name: "tricks-duel", players: 2, suits: 3, ranks: 6, handSize: 6, trump: "fixed" },
};
