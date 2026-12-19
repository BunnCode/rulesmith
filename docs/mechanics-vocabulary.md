# A shared vocabulary for mechanics

*Proposal, 2026-12-19. Not adopted yet: the decisions it needs are in §8.* Background: [plan.md](../plan.md) (M4, M6), [measurement-strategy.md](measurement-strategy.md) (profiles, the activation probe, number kinds, grades), [research.md](research.md) §2 and §4, [game-types.md](game-types.md) §1.

## Summary

Each family has a precise language for its rules: a Zod schema with descriptions, ranges and defaults. Features of play have a shared vocabulary: the metric ids. Mechanics have neither. A mechanic exists only as some family's settings, under that family's names. So:
- **Findings can't be pooled or compared across families.** "What does seat compensation do to luck and skill?" has no query.
- **M6, the mechanics library, has nothing to organise by.**
- **M4 can't measure novelty or diversity over mechanics.** GAVEL used Ludii's concepts for exactly that.
- **Reports name mechanics ad hoc.** An axis label such as "hitting: off" is all a finding says about what changed.

The proposal names mechanics *on top of* the rulesets. It doesn't replace them, and it is not a game description language. It has four parts:
1. **A registry**, `MECHANICS`, built like `METRICS`: stable ids in 14 categories, each with a definition that doesn't depend on the family, typed parameters, and a few relations.
2. **Computed instances.** Each family derives the mechanics of a ruleset in `Family.mechanics(rules)`; nothing is tagged by hand. Each instance names the settings it comes from. It carries an exact status from the checks the profiles already run: can act, inert or degenerate. It also carries an off-switch: the experiment op that removes it and nothing else.
3. **Tags in the analysis.** Each variant is described by its mechanic diff against the baseline. Each finding carries the mechanics it changed and its context: the mechanics present in both rulesets.
4. **The features side.** Generic structure descriptors (players, chance, information, turn shape, board) and a quality label on each metric (balance, decisiveness, pace, choice, depth, drama, luck).

Tags are labels: they change no number and need no new games. They are computed when a run is analysed, so they apply to every saved run.

The first list (§5 and the appendix) names every setting of the five families: 54 rule mechanics, plus 35 content mechanics for chess pieces and duel cards. The code is small to medium. The real decisions are the categories and how fine-grained the ids are (§8).

## 1. One mechanic, many names

| Mechanic, as a designer would say it | Where it lives today |
|---|---|
| Compensating the first player | lines: `pie`, `firstTurnStones`, a decisive `fullBoard`. duel: `firstPlayerSkipsDraw`, `secondPlayerExtraCards`, `secondPlayerFirstTurnResource`. tricks: the first leader rotating with `hands` |
| Inverting the goal | lines: `misere`. tricks: `scoring: "avoid"` |
| Several actions per turn | lines: `stonesPerTurn`. race: `splitDice`. Both cause the depth artefact of plan warning 12 |
| Ending by a limit | chesslike: `maxPlies`, `noProgressPlies`. race and duel: `maxTurns`. duel: `emptyDeck: "fatigue"` |
| Players affecting each other | race: `hitting`, `blockades`. duel: `combat.model`. Built in and unnamed in lines (a stone blocks a cell) and chesslike (capture) |

Mechanic names in reports, including the ones used in phase A's write-ups ("interaction", "seat compensation", "tempo"), are informal. Nothing in the repo defines them.

## 2. Naming, not defining

Two kinds of language both go by "game description language":
- **Languages that define the rules**, such as Ludii's ludemes, GDL and VGDL. The plan chose family engines with JSON schemas instead (plan.md, Decisions), and this proposal keeps that choice. The ruleset stays the only source of truth, and mechanics are a view computed from it.
- **Vocabularies that name elements across games.** This is the missing piece. Prior work:

| Work | What it is | What we take from it |
|---|---|---|
| Ludii concepts (Piette et al. 2021) | Several hundred concepts per game. "Compilation" concepts are computed from the game description, "playout" concepts from game traces | Mechanics are computed from the ruleset, never tagged by hand. Our metrics are the playout side |
| Game Ontology Project (Zagal et al. 2005) | An ontology of game elements with five top-level elements (interface, rules, goals, entities, entity manipulation), grounded in what players perceive. It organises elements, not games | Definitions phrased as what players can do or see |
| Björk & Holopainen, *Patterns in Game Design* (2005) | Design patterns linked by typed relations, such as one pattern instantiating or modulating another | A few typed relations between mechanics: requires, modulates, alternatives |
| Engelstein & Shalev, *Building Blocks of Tabletop Game Design* (2019; 2nd ed. 2022; 3rd ed.) | An encyclopedia of mechanisms for designers, in chapters of related mechanisms (uncertainty, economics, movement, area control, card mechanisms…) | Names and definitions designers already use, as references |
| BoardGameGeek mechanism tags | Tags assigned by hand to published games | A warning. Hand tags are coarse, they drift, and they can't tell a mechanic that acts from one that is present but inert |

## 3. Three vocabularies: mechanics, structure, qualities

**Mechanics** are rule elements a designer adds, removes or tunes as a unit: a pie rule, sending pieces back, a hand limit. They are computed from the ruleset (§4).

**Structure** is the shape of the game, mostly given by the family. These are the capability axes of game-types.md §1. Most of them can be read generically from the `Game` interface and a few random playouts, with no family code:

| Descriptor | Read from |
|---|---|
| players, teams | `numPlayers`, `teams` |
| chance sources | the chance plies in random playouts and their `chanceKey` prefixes (`roll`, `draw`, `discard`, `effect`; tricks' deals use one shared stream) |
| hidden information | whether `observe` exists (the no-leak tests already check what it hides) |
| turn shape | the longest run of plies by one player in random playouts. Multi-ply turns are where plan warning 12 bites |
| board | the `view` kind: grid, track or zones |
| seat symmetry | declared by the family: a mirrored setup, the same deck in both seats |

**Qualities** are what the metrics measure. Each metric gets a `quality` label from the designer vocabulary of research.md §2: Thompson's four (balance, decisiveness, depth, drama) plus pace, choice and luck.

| Quality | Metrics |
|---|---|
| balance | `firstPlayerShare`, `firstSeatResult`, `lastSeatResult` |
| decisiveness | `drawRate` |
| pace | `lengthMean`, `lengthMedian` |
| choice | `branchingMean`, `decisionDensity` |
| depth | `skill`, and the ladder's skill-chain depth |
| drama | `leadChanges`, `comebackRate`, `mopUpFraction`, `earlyLeaderWins` |
| luck | `luckyWinRate`, `luckShare`, `duplicateLuck` |

The three stay separate on purpose. Designers often say "catch-up mechanic" for something that is really a quality: comebacks, an early leader who can be caught. Sending the leader's pieces back is a mechanic. Whether it actually helps the trailing player catch up is a finding about a quality, with a grade.

## 4. Design

### 4.1 The registry

```ts
// src/core/mechanics.ts: browser-safe, built like METRICS.
export interface MechanicDef {
  id: string;              // "seat.bonus-cards": category, then name
  name: string;            // "Bonus cards for a later seat"
  definition: string;      // what players can do or see, not tied to one family; never an effect
  params?: z.ZodType;      // amounts are parameters, not new ids
  requires?: string[];     // can't act without these, in any family (safe spaces need send-back)
  modulates?: string[];    // changes how another mechanic works (exact length modulates k-in-a-row)
  alternatives?: string[]; // mutually exclusive forms (the three combat models)
  refs?: string[];         // published names: a mechanism entry, a Ludii concept
}
export const MECHANICS: Record<string, MechanicDef> = { /* §5 */ };
```

Rules for ids:
1. **One id per thing a designer adds, removes or tunes as a unit.**
2. **Amounts are parameters.** Write `seat.bonus-cards {count: 1}`, not `seat.one-bonus-card`.
3. **Names and definitions don't depend on the family where the concept doesn't.** `goal.inverted` covers misère and "avoid" scoring. A mechanic that only one family has keeps a plain name for what players do (`combat.declared-blocks`), not a name from our code.
4. **Definitions say what the rule is, never what it does to balance or fun.** Effects come only from findings, with their grade. A category named by intent (`seat`) doesn't claim that its mechanics compensate.
5. **Ids stay fixed once they are used outside the code** (docs, the M6 library). Tags are computed when a run is analysed and are never stored in records, so a rename changes no saved data. Only external references need a `replacedBy`.

### 4.2 Instances

```ts
export interface MechanicInstance {
  id: string;
  params?: Record<string, unknown>;  // validated by the definition's params
  from: string[];                    // the settings it comes from: ["hitting", "safeCells"], ["cards.Brute.keywords"]
  fixed?: true;                      // part of the family itself, no setting turns it off (race's dice)
  status: "can-act" | "inert" | "degenerate";
  why?: string;                      // for inert and degenerate: the reason, as the profile states it
  off?: { set: object } | { transform: string; args?: object };  // removes it and nothing else
  copies?: number;                   // content mechanics: copies in the decks or pieces in play
}
// New optional Family method. Pure, browser-safe, a few milliseconds:
//   mechanics?(rules: R): MechanicInstance[]
```

The status is an exact rule property (number kind "rule", method "exact", in the terms of measurement-strategy.md §2):
- **can act**: the rules let it change some game. *How often* it does is a different kind of number: it depends on the players, and the activation probe measures it (§4.4).
- **inert**: it can never change a game under these rules. Examples: hitting with every cell safe, guard under block combat.
- **degenerate**: it acts, but breaks the game. Examples: an opening turn with k stones wins at once; exact finish with summed dice can leave a token stuck for good.

The profiles already make these checks: the duel lint, the race "Interaction and inert rules" section and the lines "Winning lines" section. They move into functions that both the profile (as text) and `mechanics()` (as a status) call, so the two can't disagree.

`off` exists only where one settings change removes exactly that mechanic. The three combat models are `alternatives`, so tools swap one for another instead. Fixed mechanics have neither an `off` nor alternatives.

### 4.3 Tags in the analysis

- **Variant diffs.** The run file holds the experiment and its base ruleset, so `analyzeSweep` can call `mechanics()` once per variant. It then diffs each variant against the baseline, listing mechanics that were added or removed, or whose parameters or status changed (§6).
- **Findings.** Each finding gets `mechanics = { changed, context }`, where context is the ids that can act in both the variant and the baseline. "Score a mechanic in its context" (the phase A lesson) then becomes a query, not a reading exercise.
- **Pooling.** Across runs and families, findings group by mechanic id (or category) and context. Parameters are compared within a family only. One extra card and one fewer stone are both seat compensation, but not the same amount.
- **App.**
  - Chips on variant rows, e.g. "− interaction.send-back".
  - Filters by mechanic on the Runs page.
  - A Mechanics card on the Rulesets page: each instance with its status, links from `from` to the settings in the form, and an activation button.
- **CLI.** A mechanics line under each variant in the report.

### 4.4 Using the off-switch

- **Which mechanics matter here?** For each mechanic that can act, the activation probe plays the ruleset in lockstep with `off` applied. It reports the share of games where removing the mechanic changes anything, for a given kind of player. This extends the Rulesets page's "Does the change matter?" card from one edit to every mechanic.
- **What does each mechanic contribute?** An experiment generator makes one variant per removable mechanic, with the ruleset itself as the baseline: Jaffe et al.'s restricted play, applied to rules. Since phase A6, variants share each player's dice and draws, so paired tests apply (a phase A follow-up). An off-switch that would make another mechanic degenerate is reported, not run. Example: removing the only resource source leaves every card uncastable.
- **Content.** The off-switch of a content mechanic removes it from every card or piece in play. So M3b can score a keyword or an effect type, not only single cards.

### 4.5 Tests

- **Coverage.** Every settings path of every family schema must be named somewhere:
  - in some instance's `from`;
  - as a parameter of an absent mechanic (`combat.lanes` under targets combat);
  - as structure;
  - or as declared non-rule data: `name`, or the evaluator's piece `value`.

  A new setting without a name fails the test.
- **Inert claims are checked by play.** For every instance marked inert, in the presets and in random rulesets, applying `off` must change no ply in lockstep play with random and greedy players. An exact claim gets an exact test.
- **Off-switches are exact.** `mechanics(off(rules))` may differ from `mechanics(rules)` only in that mechanic, plus the status changes its relations predict (removing send-back makes safe spaces inert).
- **Registry integrity.** Every id an instance uses exists, every relation points to an existing id, and every definition is non-empty.

### 4.6 Later: editing by mechanic

If each family also gets an `apply(rules, id, params)` method, mechanics become a way to edit, not only to read. M4's LLM proposals can say "add send-back with three safe spaces". The family compiles that into settings, which the schema validates as it does now. Novelty and diversity in MAP-Elites become distances between sets of mechanics. Not needed for a first version.

## 5. The first list

Rule mechanics, 54 in 14 categories. "Can't act or breaks when" lists the exact checks. Most already exist in the profiles; checks marked *new* would be added with `mechanics()`. Every setting of every family is mapped in the appendix.

**seat: seat balance**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `seat.swap` | After the opening, the second player may take over the first player's position instead of replying | lines `pie` | breaks: the opening can already win, so the game ends before the swap |
| `seat.first-turn-handicap` | The first player's first turn is smaller than a normal turn. {stones} or {draws} | lines `firstTurnStones` < `stonesPerTurn`; duel `firstPlayerSkipsDraw` | |
| `seat.first-turn-bonus` | The first player's first turn is larger than a normal turn. {stones} | lines `firstTurnStones` > `stonesPerTurn` | breaks: first turn of k or more stones |
| `seat.bonus-cards` | A later seat starts with extra cards. {count} | duel `secondPlayerExtraCards` | inert or reduced: cards beyond the hand limit are discarded |
| `seat.bonus-resources` | A later seat gets extra resources on its first turn. {amount} | duel `secondPlayerFirstTurnResource` | |
| `seat.tiebreak` | A game that would be a draw goes to one seat. {favours} | lines `fullBoard: "firstLoses"` or `"secondLoses"` | |
| `seat.rotation` | The starting seat changes every round. {rounds} | tricks `hands` > 1 | |

**turn: turn structure**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `turn.multi-action` | A turn is several actions by one player before anyone else acts. {actions, kind: placements or dice} | lines `stonesPerTurn` > 1; race `splitDice` with 2+ dice | inert: race with one die (split and summed are then the same rule). Breaks: lines with stones per turn ≥ k |
| `turn.extra-turn` | Some outcomes give the same player another turn. {trigger} | race `bonusTurn` | inert: "doubles" with one die (*new*) |

**chance**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `chance.dice` | Dice are rolled every turn. {dice, faces} | race (fixed) | |
| `chance.shuffled-deck` | Each player draws from their own shuffled deck. {startingHand} | duel (fixed) | |
| `chance.deal` | Cards are dealt at the start of each round. {deck, handSize} | tricks (fixed) | |
| `chance.mulligan` | A player may return their opening hand and draw again. {rule} | duel `mulligan` | inert: an opening hand of 0 cards (*new*) |

**info: hidden information** (hidden hands themselves are structure)

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `info.unseen-cards` | Some cards stay out of play, unseen by everyone. {count}. Off: the `fullDeal` transform | tricks: `handSize` × `players` < deck size | |

**interaction**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `interaction.capture` | A piece removes an opponent's piece by moving onto it | chesslike (fixed) | |
| `interaction.occupation` | A placed piece takes a cell for good, blocking it for both players | lines (fixed) | |
| `interaction.send-back` | Landing on an opponent's piece sends it back to the start. {exposedCells} | race `hitting` | inert: every cell is safe |
| `interaction.safe-spaces` | On some spaces pieces can't be sent back. {cells}. Requires send-back | race `safeCells` | inert: hitting is off |
| `interaction.blockade` | Two or more of one player's pieces on a space stop opponents from landing on it or passing it | race `blockades` | inert: one token each |

**combat**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `combat.attacker-chooses-target` | An attacking unit picks the enemy unit or the player it hits. {boardSize} | duel `combat.model: "targets"` | alternatives: the other two models |
| `combat.declared-blocks` | The attacker declares attackers, then the defender assigns blockers. {boardSize} | `combat.model: "blocks"` | |
| `combat.lanes` | Units occupy lanes and fight the unit across. {lanes, attack: chosen or automatic} | `combat.model: "lanes"`, `combat.lanes`, `combat.laneAttack` | |
| `combat.lane-moves` | A unit may move to an adjacent empty lane instead of attacking. Requires lanes | `combat.laneMoves` | inert outside lanes (*new*) |
| `combat.summoning-sickness` | Units can't attack on the turn they arrive | `combat.summoningSickness` | |
| `combat.damage-wears-off` | Damage on units heals at the end of every turn | `combat.unitsHealEachTurn` | |

**resource**

The duel schema keeps these mechanics independent, so they aren't alternatives. The `resourceSystem` transform sets common combinations.

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `resource.any-card` | Any card in hand can be played as a resource instead of being cast. {playsPerTurn} | duel `resources.anyCardAsResource` | inert: no resource plays per turn (*new*) |
| `resource.dedicated-cards` | Decks hold resource cards, which are played to gain resources. {playsPerTurn, copies} | resource cards in the decks in play | inert: no resource plays per turn |
| `resource.automatic-gain` | Every player gains resources at the start of each of their turns. {perTurn} | `resources.gainPerTurn` > 0 | |
| `resource.starting` | Players begin with resources in play. {amount} | `resources.start` > 0 | |
| `resource.colours` | Resources have colours, and cards need given colours. {colours} | `resources.colours`; cards' `needs` and `colour` | breaks: a deck has no source of a colour its cards need |
| `resource.cap` | A player can have at most N resources in play. {max} | `resources.max` | inert: the cap can't be reached before the turn limit (*new*; the lint already computes the reach) |

**card: card flow** (card text is content, below)

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `card.hand-limit` | Cards drawn beyond a hand size are discarded. {max} | duel `maxHand` | |

**movement and placement**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `movement.promotion` | A piece that reaches the far zone becomes another piece. {zone, into} | chesslike `promotionZone`, pieces' `promotesTo` | inert: zone 0, or no piece promotes (*new*) |
| `movement.entry-roll` | A piece enters play only on given roll values. {values} | race `enterOn: "highest"` | |
| `movement.exact-finish` | A piece must reach home with an exact count | race `exactFinish` | breaks: with summed dice a token can get stuck for good |
| `placement.gravity` | A piece drops to the lowest empty cell of its column | lines `gravity` | |

**goal: how a game is won or scored**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `goal.royal` | A player loses when a royal piece is captured, or when it is checkmated. {rule: capture or checkmate} | chesslike `checkRule`, pieces' `royal` | inert: no royal piece |
| `goal.elimination` | A player with no pieces left loses | chesslike `eliminationLoses` | |
| `goal.reach` | A piece that reaches the far rank wins. {pieces} | chesslike `goalPieces` | |
| `goal.k-in-a-row` | Making a line of k of your own pieces wins. {k} | lines (fixed) | |
| `goal.exact-length` | Only lines of exactly k count. Modulates k-in-a-row | lines `overline: "doesNotWin"` | inert: no line longer than k fits on the board |
| `goal.race-home` | The first player to bring every piece home wins. {pieces, track} | race (fixed) | |
| `goal.life-total` | A player whose life falls to zero loses. {life} | duel (fixed) | |
| `goal.most-tricks` | Each trick won scores a point | tricks `scoring: "tricks"` or `"avoid"` | |
| `goal.card-points` | The cards won score points | tricks `scoring: "points"` | |
| `goal.inverted` | The goal is reversed: achieving it loses or scores against you | lines `misere`; tricks `scoring: "avoid"` | |

**end: ending by rule or by limit**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `end.move-limit` | The game is a draw after a fixed number of moves or turns. {plies or turns} | chesslike `maxPlies`; race and duel `maxTurns` (fixed) | |
| `end.no-progress` | The game is a draw after a stretch without captures or promotions. {plies} | chesslike `noProgressPlies` > 0 | |
| `end.no-moves` | A player with no legal move (and not in check) gets a fixed result. {result} | chesslike `stalemate` (fixed) | |
| `end.board-full` | A full board with no line gets a fixed result. {result} | lines `fullBoard` (fixed) | |
| `end.deck-out` | Drawing from an empty deck loses, or deals rising damage. {rule} | duel `emptyDeck` ("nothing" = absent) | |

**team and trick**

| id | Definition | Where | Can't act or breaks when |
|---|---|---|---|
| `team.partnerships` | Players sit in two teams and share a result | tricks `partnerships` | |
| `trick.must-follow` | Players must follow the suit led if they can | tricks `mustFollow` | inert: one suit (*new*) |
| `trick.trump` | A trump suit beats the suit led. {selection: fixed, or random each round} | tricks `trump` | inert: one suit (*new*) |

**Content mechanics**, 35. They are read from pieces and cards and counted by copies in play.
- **Chess pieces**, 5 ids from each piece's Betza string (`parseBetza` already returns the parts):
  - `piece.leap`: jumps to a fixed offset, over other pieces (atoms W, F, D, N, A, H, C, Z, G);
  - `piece.ride`: repeats a step until blocked (doubled atoms, or a numeric range);
  - `piece.divergent`: moves and captures differently (modifiers m and c);
  - `piece.directional`: moves in some directions only (f, b, l, r, v, s);
  - `piece.first-move`: has a move it can make only on its first move (i).
- **Duel cards**, 30 ids, one per value of the card schema. The definitions are the schema's descriptions.
  - `card.keyword.*`, 9: guard, haste, evasive, ranged, lifesteal, lethal, shield, overflow, defender. Inert cases come from the lint: guard outside targets combat; haste without summoning sickness or on a defender; evasive under targets combat with no guard in play.
  - `card.effect.*`, 10: damage, heal, draw, discard, gain-resource, summon, buff, destroy, bounce, grant.
  - `card.trigger.*`, 5: play, death, turn-start, turn-end, attack. An attack trigger on a unit that never attacks is inert.
  - `card.target.*`, 4: chosen; random (a chance node); all (area); position (across, adjacent; inert outside lanes).
  - `card.scaling` (`per`) and `card.condition` (`if`).

  A card that can never be cast, because its cost is above the resources a player can reach, makes its own content inert.

## 6. Examples

**race24**, as `mechanics()` would describe it:

```
chance.dice              {dice: 2, faces: 6}        fixed
goal.race-home           {pieces: 3, track: 24}     fixed
turn.multi-action        {actions: 2, kind: dice}   can act  from splitDice  off {"splitDice": false}
interaction.send-back    {exposedCells: 21}         can act  from hitting    off {"hitting": false}
interaction.safe-spaces  {cells: [6, 12, 18]}       can act  from safeCells  off {"safeCells": []}
end.move-limit           {turns: 400}               fixed    from maxTurns
```

**`race-luck`'s variants as mechanic diffs** (baseline: hitting on, split dice). The numbers are from phase A6 (measurement-strategy.md §8):

| variant | mechanic diff | duplicate luck | skill, ab2 vs random |
|---|---|---|---|
| baseline | | −74% | 94% |
| summed dice | − `turn.multi-action` | −2% | 72% |
| no hitting | − `interaction.send-back`; `interaction.safe-spaces` becomes inert | +74% | 56% |
| no hitting, summed dice | both removals | +66% | 54% |

In mechanic terms:
- Removing send-back turns a game decided by skill into one decided by the dice.
- With send-back present, multi-action turns add skill: 94% vs 72%.

The status change ("safe spaces become inert") is what the race profile already says in prose.

**`duel-compensation`: the same mechanic in three contexts.** Change in the first player's share when one compensation mechanic is removed, compared with "both" in the same resource system (ismcts400; seat findings were grade D):

| removed | context: `resource.any-card` | `resource.dedicated-cards` | `resource.automatic-gain` |
|---|---|---|---|
| `seat.first-turn-handicap` | +38 points | +19 | +3 |
| `seat.bonus-cards` | +18 | +14 | +6 |

So the first-turn handicap is worth 38 points when any card is a resource, and 3 with the steady gain. That is what "score a mechanic in its context" means, and with tags the table comes straight out of a query.

**Across families:**
- `goal.inverted` covers lines (misère) and tricks ("avoid").
- `turn.multi-action` covers lines (stones per turn) and race (split dice), the two places where depth-limited search fails (plan warning 12).
- `seat.*` covers lines, duel and tricks.

None of these links exists today.

## 7. What it doesn't do

- **It doesn't define rules.** A mechanic a family can't derive doesn't exist for that family until a setting or the derivation is added.
- **It doesn't claim effects.** Definitions describe rules; effects are findings with grades.
- **It doesn't take hand tags.** Free-text notes on a ruleset are fine, but they aren't mechanics.
- **It doesn't model fun.** Qualities are groupings of the existing metrics.
- **It stores nothing in records.** Tags are computed at analysis time from the saved experiment and ruleset.

## 8. Decisions for you

1. **Adopt the layer as described?** That means computed and never hand-tagged, labels only, and applied to old runs on re-analysis. Recommendation: yes.
2. **Include content mechanics?** These are duel keywords, effects, triggers and targets, and the movement types of chess pieces. Recommendation: yes. M3b's card-impact and ban tests can then score a keyword or effect type, and the piece ids are cheap to read from Betza.
3. **Categories: our own 14 here, or Engelstein & Shalev's chapters?** The 14 come from the five families and game-types.md's capability axes. Recommendation: our own for now, with published names in `refs` wherever an entry matches. Revisit when M5's families (workers, regions) arrive, where the published taxonomy has the most to offer.
4. **Registry in code or as data?** Recommendation: in code (`src/core/mechanics.ts`, reviewed like `METRICS`), because each id needs derivation code in the families anyway.
5. **When?** It is labels only, so nothing forces it before M3b. Recommendation: after the analysis follow-ups (drama intervals, paired tests, luck adjustment), and alongside M3b, whose card-impact work needs content mechanics and off-switches.

## 9. Order of work

1. The registry, the instance type, `Family.mechanics?`, and the coverage and integrity tests. **S**
2. `mechanics()` for the five families. Move the profiles' checks into shared functions, and add the *new* checks of §5. **M**
3. Analysis tags: variant diffs, `Finding.mechanics`, the CLI line, chips and filters in the app, and the Rulesets card. **S–M**
4. Activation per mechanic: a button on the Rulesets card, and a mechanic option for `npm run activation`. **S**
5. The ablation experiment generator ("remove each mechanic"). **S**
6. Structure descriptors and metric qualities. **S**
7. An index of confirmed findings by mechanic across runs: the start of M6. **M**
8. Later: `apply()` for editing by mechanic, and novelty over mechanic sets in M4.

## Appendix: every setting, named

| Family | Setting | Named as |
|---|---|---|
| chesslike | `name` | label (not a rule) |
| | `width`, `height` | structure: board |
| | `pieces.*.betza` | content: `piece.*` |
| | `pieces.*.royal` | `goal.royal` |
| | `pieces.*.promotesTo` | `movement.promotion` {into} |
| | `pieces.*.value`, `pieces.*.name` | not rules: the evaluator's piece value, a label |
| | `setup` | structure: starting position |
| | `mirror` | structure: seat symmetry (flip or rotate) |
| | `checkRule` | `goal.royal` {rule} |
| | `stalemate` | `end.no-moves` {result} |
| | `promotionZone` | `movement.promotion` {zone} |
| | `goalPieces` | `goal.reach` |
| | `eliminationLoses` | `goal.elimination` |
| | `maxPlies` | `end.move-limit` {plies} |
| | `noProgressPlies` | `end.no-progress` |
| lines | `name` | label |
| | `width`, `height` | structure: board |
| | `k` | `goal.k-in-a-row` {k} |
| | `gravity` | `placement.gravity` |
| | `firstTurnStones` | `seat.first-turn-handicap` or `seat.first-turn-bonus` (compared with `stonesPerTurn`) |
| | `stonesPerTurn` | `turn.multi-action` {kind: placements} |
| | `pie` | `seat.swap` |
| | `overline` | `goal.exact-length` |
| | `misere` | `goal.inverted` |
| | `fullBoard` | `end.board-full`; `seat.tiebreak` when decisive |
| race | `name` | label |
| | `trackLength`, `tokens` | `goal.race-home` {track, pieces} |
| | `dice`, `faces` | `chance.dice` |
| | `splitDice` | `turn.multi-action` {kind: dice} |
| | `hitting` | `interaction.send-back` |
| | `safeCells` | `interaction.safe-spaces` |
| | `blockades` | `interaction.blockade` |
| | `exactFinish` | `movement.exact-finish` |
| | `enterOn` | `movement.entry-roll` |
| | `bonusTurn` | `turn.extra-turn` |
| | `maxTurns` | `end.move-limit` {turns} |
| tricks | `name` | label |
| | `players` | structure: players |
| | `partnerships` | `team.partnerships` |
| | `suits`, `ranks`, `handSize` | `chance.deal`; `info.unseen-cards` when cards are left over |
| | `trump` | `trick.trump` |
| | `mustFollow` | `trick.must-follow` |
| | `scoring` | `goal.most-tricks`, `goal.card-points`; `goal.inverted` for "avoid" |
| | `hands` | `seat.rotation` {rounds} |
| duel | `name` | label |
| | `life` | `goal.life-total` |
| | `startingHand` | `chance.shuffled-deck` {startingHand} |
| | `firstPlayerSkipsDraw` | `seat.first-turn-handicap` {draws: 1} |
| | `secondPlayerExtraCards` | `seat.bonus-cards` |
| | `secondPlayerFirstTurnResource` | `seat.bonus-resources` |
| | `mulligan` | `chance.mulligan` |
| | `maxHand` | `card.hand-limit` |
| | `emptyDeck` | `end.deck-out` |
| | `maxTurns` | `end.move-limit` {turns} |
| | `resources.colours` | `resource.colours` |
| | `resources.start` | `resource.starting` |
| | `resources.gainPerTurn` | `resource.automatic-gain` |
| | `resources.anyCardAsResource` | `resource.any-card` |
| | `resources.playsPerTurn` | parameter of `resource.any-card` and `resource.dedicated-cards` |
| | `resources.max` | `resource.cap` |
| | `combat.model` | `combat.attacker-chooses-target`, `combat.declared-blocks` or `combat.lanes` |
| | `combat.boardSize` | parameter of the targets and blocks models |
| | `combat.lanes`, `combat.laneAttack` | parameters of `combat.lanes` |
| | `combat.laneMoves` | `combat.lane-moves` |
| | `combat.summoningSickness` | `combat.summoning-sickness` |
| | `combat.unitsHealEachTurn` | `combat.damage-wears-off` |
| | `cards.*.type` | resource cards: `resource.dedicated-cards`; units and spells: structure |
| | `cards.*.cost`, `attack`, `health` | content parameters (the profile's cost model reads them) |
| | `cards.*.needs`, `colour` | `resource.colours` |
| | `cards.*.keywords` | content: `card.keyword.*` |
| | `cards.*.effects` | content: `card.effect.*`, `card.trigger.*`, `card.target.*`, `card.scaling`, `card.condition` |
| | `decks`, `seats` | structure: seat symmetry; the source of content counts |

## Sources

- Piette, Stephenson, Soemers & Browne, [General Board Game Concepts, CoG 2021](https://arxiv.org/abs/2107.01078) (compilation and playout concepts)
- Zagal, Mateas, Fernández-Vara, Hochhalter & Lichti, [Towards an Ontological Language for Game Analysis, DiGRA 2005](https://dl.digra.org/index.php/dl/article/view/136) (the Game Ontology Project)
- Björk & Holopainen, *Patterns in Game Design*, Charles River Media, 2005
- Engelstein & Shalev, [Building Blocks of Tabletop Game Design: An Encyclopedia of Mechanisms](https://www.routledge.com/Building-Blocks-of-Tabletop-Game-Design-An-Encyclopedia-of-Mechanisms/Engelstein-Shalev/p/book/9781032015811), CRC Press (2019; 2nd ed. 2022; a 3rd edition exists, with possibly different chapter numbering)
- Elias, Garfield & Gutschera, *Characteristics of Games*, MIT Press, 2012 (the design vocabulary in research.md)
- Todd et al., [GAVEL: Generating Games via Evolution and Language Models, NeurIPS 2024](https://arxiv.org/abs/2407.09388) (Ludii concepts as a novelty measure)
- Jaffe et al., Evaluating Competitive Game Balance with Restricted Play, AIIDE 2012 (in research.md)
