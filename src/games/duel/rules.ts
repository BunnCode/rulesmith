import { z } from "zod";

/**
 * `duel`: a generic two-player card duel (TCG-style). Each player has a life total, a deck,
 * a hand, a board of units and a row of resources. Cards are data: units and spells with a
 * cost, stats, keywords and effects from a small vocabulary, plus resource cards.
 *
 * The family covers a space of rules, not one game: the combat model (attacker picks
 * targets / defender blocks / lanes), the resource systems (resource cards, any card as a
 * resource, an automatic gain per turn, colours), first-player compensation, mulligans,
 * hand and board limits and deck-out rules are all knobs that combine.
 *
 * A ruleset is self-contained: it holds the card pool (`cards`), the decks (`decks`) and
 * which deck each seat plays (`seats`), so a matchup is a patch on `seats` and every card
 * stat is a knob.
 */

export const KEYWORDS = ["guard", "haste", "evasive", "ranged", "lifesteal", "lethal", "shield", "overflow", "defender"] as const;
export type Keyword = (typeof KEYWORDS)[number];

export const TRIGGERS = ["play", "death", "turnStart", "turnEnd", "attack"] as const;
export const ACTIONS = ["damage", "heal", "draw", "discard", "gainResource", "summon", "buff", "destroy", "bounce", "grant"] as const;
export type Action = (typeof ACTIONS)[number];

/** Target selectors, relative to the card's controller. */
export const TARGETS = [
  "self", "opponent", "this",
  "chosenUnit", "chosenEnemyUnit", "chosenFriendlyUnit", "chosenEnemy", "chosenAny",
  "randomUnit", "randomEnemyUnit", "randomFriendlyUnit", "randomEnemy",
  "allUnits", "allEnemyUnits", "allFriendlyUnits", "otherFriendlyUnits", "allEnemies",
  "acrossUnit", "adjacentFriendlyUnits",
] as const;
export type TargetSel = (typeof TARGETS)[number];

/** Counts for conditions (`if`) and scaling (`per`), from the controller's point of view. */
export const COUNTS = ["friendlyUnits", "enemyUnits", "handSize", "opponentHandSize", "life", "opponentLife", "resources", "turn"] as const;
export type Count = (typeof COUNTS)[number];

/** Which selectors pick players, units, or either. */
export const PLAYER_TARGETS: readonly TargetSel[] = ["self", "opponent"];
export const MIXED_TARGETS: readonly TargetSel[] = ["chosenEnemy", "chosenAny", "randomEnemy", "allEnemies"];
export const targetKind = (t: TargetSel): "player" | "unit" | "both" =>
  PLAYER_TARGETS.includes(t) ? "player" : MIXED_TARGETS.includes(t) ? "both" : "unit";
export const isChosen = (t: TargetSel) => t.startsWith("chosen");
export const isRandom = (t: TargetSel) => t.startsWith("random");

/** What each action targets by default, and which kinds of target it accepts. */
export const ACTION_TARGETS: Record<Action, { default: TargetSel; accepts: ("player" | "unit" | "both")[] }> = {
  damage: { default: "chosenEnemy", accepts: ["player", "unit", "both"] },
  heal: { default: "self", accepts: ["player", "unit", "both"] },
  draw: { default: "self", accepts: ["player"] },
  discard: { default: "opponent", accepts: ["player"] },
  gainResource: { default: "self", accepts: ["player"] },
  summon: { default: "self", accepts: ["player"] },
  buff: { default: "this", accepts: ["unit"] },
  destroy: { default: "chosenEnemyUnit", accepts: ["unit"] },
  bounce: { default: "chosenEnemyUnit", accepts: ["unit"] },
  grant: { default: "this", accepts: ["unit"] },
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9 '-]*$/;
const cardName = z.string().min(1).max(30).regex(NAME, "letters, digits, spaces, ' and - only");
const colourId = z.string().min(1).max(12).regex(/^[a-z][a-z0-9]*$/, "lower-case letters and digits");

export const ConditionSchema = z.strictObject({
  count: z.enum(COUNTS).describe("What to count, from the controller's side"),
  atLeast: z.number().int().min(0).max(100).optional().describe("The effect happens only if the count is at least this"),
  atMost: z.number().int().min(0).max(100).optional().describe("The effect happens only if the count is at most this"),
});

export const EffectSchema = z.strictObject({
  on: z.enum(TRIGGERS).default("play")
    .describe("When it happens: play (when the card is played), death, turnStart / turnEnd (the controller's turns), attack (when this unit attacks). Spells only use play"),
  do: z.enum(ACTIONS)
    .describe("damage, heal, draw, discard (random cards from a hand), gainResource, summon (units of `card`), buff (+attack/+health), destroy, bounce (unit back to its owner's hand), grant (a keyword)"),
  amount: z.number().int().min(0).max(20).default(1)
    .describe("Damage, healing, cards drawn or discarded, resources gained, or units summoned"),
  target: z.enum(TARGETS).optional()
    .describe("Who it affects (default per action: damage chosenEnemy, heal self, draw self, discard opponent, gainResource self, summon self, buff this, destroy/bounce chosenEnemyUnit, grant this). chosen… = picked by the player when the card is played (one chosen target per card); random… = a chance draw; acrossUnit = the enemy unit in this unit's lane; adjacentFriendlyUnits = the neighbours on the board"),
  attack: z.number().int().min(-10).max(10).default(0).describe("buff: attack change"),
  health: z.number().int().min(-10).max(10).default(0).describe("buff: health change"),
  card: cardName.optional().describe("summon: the unit card to put on the board"),
  keyword: z.enum(KEYWORDS).optional().describe("grant: the keyword given"),
  colour: colourId.optional().describe("gainResource: the colour gained (default colourless)"),
  temporary: z.boolean().default(false)
    .describe("buff / grant: until the end of the turn; gainResource: usable this turn only (no permanent resource)"),
  per: z.enum(COUNTS).optional().describe("Multiply the amount by this count (e.g. damage per friendly unit)"),
  if: ConditionSchema.optional().describe("Only if this count condition holds when the effect resolves"),
});
export type Effect = z.output<typeof EffectSchema>;

export const CardSchema = z.strictObject({
  type: z.enum(["unit", "spell", "resource"])
    .describe("unit: stays on the board and fights; spell: its effects happen once; resource: played into the resource row (one resource play per turn)"),
  cost: z.number().int().min(0).max(20).default(0).describe("Total resources to play it (resource cards cost nothing)"),
  needs: z.record(colourId, z.number().int().min(1).max(10)).default({})
    .describe("The coloured part of the cost: colour → how many of the cost must be paid with that colour"),
  colour: colourId.optional()
    .describe("The colour this card produces in the resource row (resource cards, or any card when anyCardAsResource). Default: its first needed colour, else colourless"),
  attack: z.number().int().min(0).max(20).default(0).describe("Units: damage dealt in combat"),
  health: z.number().int().min(1).max(30).default(1).describe("Units: damage it can take"),
  keywords: z.array(z.enum(KEYWORDS)).default([])
    .describe("guard: (targets combat) enemies must attack guards first. haste: can attack the turn it is played. evasive: ignores guards; can only be blocked by evasive units; in lanes it hits the player directly. ranged: takes no damage back when it attacks. lifesteal: combat damage it deals heals its controller. lethal: combat damage it deals to a unit destroys it. shield: the first damage it would take is prevented. overflow: attack damage beyond the defending unit's health hits the player. defender: cannot attack"),
  effects: z.array(EffectSchema).default([]).describe("What the card does, in order"),
});
export type Card = z.output<typeof CardSchema>;

export const ResourcesSchema = z.strictObject({
  colours: z.array(colourId).max(6).default([])
    .describe("Resource colours (e.g. red, blue). Empty: everything is colourless"),
  start: z.number().int().min(0).max(10).default(0).describe("Colourless resources each player starts with"),
  gainPerTurn: z.number().int().min(0).max(5).default(0)
    .describe("Colourless resources each player gains automatically at the start of each of their turns (0 = only from cards)"),
  anyCardAsResource: z.boolean().default(false)
    .describe("Any card in hand may be played face up into the resource row instead of being cast (uses a resource play)"),
  playsPerTurn: z.number().int().min(0).max(3).default(1)
    .describe("Resource plays per turn (resource cards, or any card when anyCardAsResource)"),
  max: z.number().int().min(1).max(20).default(10).describe("Most resources a player can have in play"),
});

export const CombatSchema = z.strictObject({
  model: z.enum(["targets", "blocks", "lanes"]).default("targets")
    .describe("targets: each attacker picks an enemy unit or the opponent; blocks: the attacker declares attackers, then the defender assigns blockers; lanes: units sit in lanes and attack the unit across (or the player if the lane is empty)"),
  boardSize: z.number().int().min(1).max(10).default(6).describe("targets / blocks: most units a player can have in play"),
  lanes: z.number().int().min(2).max(7).default(4).describe("lanes: lanes per player (one unit per lane)"),
  laneAttack: z.enum(["chosen", "automatic"]).default("chosen")
    .describe("lanes: chosen = the player picks which units attack; automatic = every ready unit attacks at the end of its controller's turn"),
  laneMoves: z.boolean().default(false).describe("lanes: a unit may move to an adjacent empty lane instead of attacking"),
  summoningSickness: z.boolean().default(true).describe("Units cannot attack the turn they are played (unless haste)"),
  unitsHealEachTurn: z.boolean().default(false).describe("Damage on units wears off at the end of every turn"),
});

export const DuelRulesSchema = z.strictObject({
  name: z.string().min(1).describe("Ruleset name"),
  life: z.number().int().min(1).max(100).default(20).describe("Starting life; a player at 0 or less loses"),
  startingHand: z.number().int().min(0).max(15).default(4).describe("Cards each player draws before the first turn"),
  firstPlayerSkipsDraw: z.boolean().default(true).describe("The first player does not draw on their first turn"),
  secondPlayerExtraCards: z.number().int().min(0).max(5).default(1).describe("Extra cards the second player draws at the start"),
  secondPlayerFirstTurnResource: z.number().int().min(0).max(5).default(0)
    .describe("Extra resources the second player can spend on their first turn only"),
  mulligan: z.enum(["none", "free", "minusOne"]).default("free")
    .describe("Before the first turn each player may shuffle their hand back and redraw once: none; free (same size); minusOne (one card fewer)"),
  maxHand: z.number().int().min(1).max(20).default(10).describe("Cards drawn beyond this hand size are discarded"),
  emptyDeck: z.enum(["lose", "fatigue", "nothing"]).default("fatigue")
    .describe("Drawing from an empty deck: lose the game; fatigue (take 1, then 2, 3… damage); or nothing"),
  maxTurns: z.number().int().min(4).max(200).default(50).describe("The game is a draw after this many turns (both players' turns count)"),
  resources: ResourcesSchema.prefault({}).describe("How players pay for cards"),
  combat: CombatSchema.prefault({}).describe("How units fight"),
  cards: z.record(cardName, CardSchema).describe("The card pool, by unique name"),
  decks: z.record(z.string().min(1).max(30), z.record(cardName, z.number().int().min(1).max(30)))
    .describe("Deck lists: deck name → { card name: copies }"),
  seats: z.array(z.string().min(1)).length(2).describe("The deck each seat plays: first player, second player"),
}).superRefine((r, ctx) => {
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
  const colours = new Set(r.resources.colours);
  for (const [name, c] of Object.entries(r.cards)) {
    const at = (...p: (string | number)[]) => ["cards", name, ...p];
    let needed = 0;
    for (const [col, k] of Object.entries(c.needs)) {
      needed += k;
      if (!colours.has(col)) issue(`colour "${col}" is not in resources.colours`, at("needs", col));
    }
    if (needed > c.cost && c.type !== "resource") issue(`needs ${needed} coloured resources but costs ${c.cost}`, at("needs"));
    if (c.colour && !colours.has(c.colour)) issue(`colour "${c.colour}" is not in resources.colours`, at("colour"));
    if (c.type === "resource" && c.effects.length) issue("resource cards have no effects", at("effects"));
    const chosen = new Set<string>();
    c.effects.forEach((e, i) => {
      const target = e.target ?? ACTION_TARGETS[e.do].default;
      if (c.type === "spell" && e.on !== "play") issue("spells only have play effects", at("effects", i, "on"));
      if (!ACTION_TARGETS[e.do].accepts.includes(targetKind(target))) {
        issue(`${e.do} cannot target ${target} (it needs a ${ACTION_TARGETS[e.do].accepts.join(" or ")} target)`, at("effects", i, "target"));
      }
      if (isChosen(target)) {
        if (e.on !== "play") issue("chosen targets are only possible for play effects (use random… or all… in triggers)", at("effects", i, "target"));
        chosen.add(target);
      }
      if (target === "this" && c.type === "spell") issue("a spell has no 'this' unit", at("effects", i, "target"));
      if (e.do === "summon") {
        if (!e.card) issue("summon needs a card", at("effects", i, "card"));
        else if (!r.cards[e.card]) issue(`unknown card "${e.card}"`, at("effects", i, "card"));
        else if (r.cards[e.card].type !== "unit") issue(`"${e.card}" is not a unit`, at("effects", i, "card"));
      }
      if (e.do === "grant" && !e.keyword) issue("grant needs a keyword", at("effects", i, "keyword"));
      if (e.colour && !colours.has(e.colour)) issue(`colour "${e.colour}" is not in resources.colours`, at("effects", i, "colour"));
    });
    if (chosen.size > 1) issue(`at most one chosen target per card (has ${[...chosen].join(", ")})`, at("effects"));
  }
  const need = r.startingHand + r.secondPlayerExtraCards;
  for (const [deck, list] of Object.entries(r.decks)) {
    let size = 0;
    for (const [card, k] of Object.entries(list)) {
      size += k;
      if (!r.cards[card]) issue(`unknown card "${card}"`, ["decks", deck, card]);
    }
    if (size < need) issue(`${size} cards; needs at least ${need} for the opening hands`, ["decks", deck]);
  }
  r.seats.forEach((d, i) => { if (!r.decks[d]) issue(`unknown deck "${d}"; have ${Object.keys(r.decks).join(", ")}`, ["seats", i]); });
});

export type DuelRules = z.output<typeof DuelRulesSchema>;
