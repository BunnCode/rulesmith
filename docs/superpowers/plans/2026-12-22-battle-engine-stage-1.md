# Battle Engine, Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (the user's choice) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **What the user approved on 2026-12-22:** tasks 1–14 with subagents, then a stop for the user's own trial (Task 14, step 5). Later that day they said that part 1a looks good and that they want to go on with part 1b (tasks 15–19) in a new session. Part 1c (tasks 20–25) comes after that.
>
> - Work in this folder, on the branch `m1a-core-v2`. Don't make a git worktree: `node_modules`, the companion and the real cards are ignored by git, so they would be missing there.
> - One local commit per task. No push, no merge and no pull request, not even at the end.
> - The final review covers tasks 1–14. Its base is the commit `M3r: design and stage 1 plan for one battle engine`, not the start of the branch, which holds older milestones.
> - After that review, keep the skill's workspace and its ledger: tasks 15–25 continue from them.

**Goal:** Build one engine that plays two-player card battles from settings files, and find out with an example game, two Magic decks and two Flesh and Blood decks whether it plays them correctly and fast enough.

**Architecture:** A new game family, `battle`, meets the existing `Game` and `Family` contracts, so bots, sweeps, replays and Play work as they do today. A game is a folder of JSON files: a loader merges it into one ruleset, a checker explains mistakes, and a compiler translates it once, before play. Each word of the format is one `Block` that holds its schema, its English sentence, its behaviour and its example.

**Tech Stack:** TypeScript 7 (ESM, strict), Zod 4.6, vitest 5; React 19 and Vite 8 for the app.

**Spec:** `docs/superpowers/specs/2026-12-22-one-battle-engine-design.md`, stages 1a, 1b and 1c. Read it first: this plan doesn't repeat it.

## Global Constraints

- Engine code runs in the browser: no Node APIs outside `src/node/` and `src/cli/`. Never `Math.random`; every random choice is a chance step.
- States never change in place. States and moves are plain data (they are compared, copied and sent to workers).
- Bots and players never see hidden cards.
- Zod schemas are the only source of truth. Forms, editor support and the help page are generated from them.
- No card, deck, game, keyword or verb name in the engine's code.
- No block, field or setting before a card or rule of stage 1 uses it.
- Two players. `"format": 1`. No new libraries.
- A simple game's rules fit on one page, and a typical card takes three to six lines.
- Speed on one thread with ismcts100: at least 1 game a second for Ember Arena and 0.25 for each real pair. Below that, no more cards are added until it is fixed.
- British spelling in files, messages and docs.
- Real cards exist only in `rulesets/battle/local-*/` and `results/`, which git ignores. Their names never appear in committed code, tests or docs, and the app shows only our own sentences.
- One commit per task on the current branch. Its message ends with the `Co-Authored-By` line that your session's instructions give, or with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>` if they give none. Never push.

## Review Focus

1. A typing mistake in a hand-edited file, or the invisible mark that Windows editors put at its start: the message names file and line, and the other files are still checked (Task 3).
2. A file changed in an editor while the app has it open: saving in the app refuses instead of overwriting it (Task 12).
3. Names: a card defined twice, a renamed card still in a deck, or commas, slashes, accents and `#` in a name: a clear message, and move texts that still mean exactly one card (Tasks 2, 3 and 9).
4. Abilities that set each other off for ever: the game ends as a draw at the step limit, reports count it, and the app doesn't hang (Tasks 1 and 6).
5. A secret that slips out: in Play's move log, a card put on the bottom or a `pass` that shows the opponent could have answered; or, after a card goes face down, which card of a known hand it was (Tasks 13 and 20).

---

## Working here

- **"Run X"** in a step means `npx vitest run test/X.test.ts` in PowerShell, after `Set-Location` to this repository with a capital `C:\` (single files fail from `c:\`). **"Run all"** means `npm test` and `npm run typecheck`, started together; both must pass. Every task ends with "run all" and a commit. Before Task 1, all 179 tests pass and the type check is clean.
- Long runs (ladders, 1,000-game checks) go in the background, one at a time. Three older timing tests fail while all cores are busy; run them again when it is quiet.
- The app runs on port 5178 only, never on a second port. If an older server holds it, stop that one and start again (plan.md, warning 14).
- Names that a task uses without defining them exist already: the engine's in the files below, test helpers in `test/battle-helpers.ts`.
- `src/games/duel/` is today's card engine. Follow its house style: a step queue, copied states, observations with merged unknown cards, views and click anchors.
- **The drafts** in `docs/superpowers/plans/2026-12-22-battle-engine-stage-1/` are the three original games in the final format: `ember-arena`, `lands-and-creatures` and `chain-arena` (for tests only). Their words, decks, sentences and scenarios were checked by script and by hand. Tasks 2, 18 and 20 move them into place unchanged. Change one only if a test shows that it is wrong, and say so in the commit.
- **The companion** `results/reference/stage-1/` exists on this PC only: `checks.md` (what each real card's scenarios must show), two draft game folders in the final format, and the Flesh and Blood rulebook as text (`fab-rules.txt`).

## Files

| In `src/games/battle/` | Holds | Tasks |
|---|---|---|
| `blocks/block.ts` | the `Block` type and the list of all blocks | 2, 4, 6 |
| `blocks/{abilities,effects,events,changes,conditions,costs,picks}.ts` | the blocks | 2–8, 15–23 |
| `blocks/example.ts` | the small neutral game in which block examples run | 8 |
| `format.ts`, `check.ts` | schemas for rules, cards, decks and scenarios; problems and warnings with their place | 2 |
| `files.ts` | reading, merging and laying out a folder's files (text in, text out) | 3 |
| `english.ts` | cards as sentences | 4 |
| `compile.ts`, `state.ts`, `hidden.ts` | a ruleset as plain tables; the state; what a player knows | 5 |
| `engine.ts`, `moves.ts`, `values.ts`, `pay.ts`, `combat.ts` | queue, stack and triggers; legal moves and texts; current numbers and filters; costs; attacks | 5–7, 15–23 |
| `scenario.ts`, `inspect.ts` | start positions and scenario runs; everything a check reports | 5, 8 |
| `view.ts`, `estimate.ts`, `templates.ts`, `family.ts` | drawing and clicks; who is ahead; built-in games; the family | 9–11 |

Outside it: `src/node/rulesets.ts` (folders on disk), `src/sim/soak.ts`, `src/cli/{check,blocks}.ts`, `src/app/rulesets/battle/`, `rulesets/battle/{ember-arena,lands-and-creatures}/`, `test/fixtures/battle/chain-arena/`, `test/battle-*.test.ts`, `docs/{battle-blocks,designing-a-card-battle}.md`.

## The format, where the spec leaves it open

- **A merged ruleset** is `rules.json` plus `cards` (name → card) and `decks` (name → `{ cards: { name: count }, note? }`). The family's schema checks it, jobs carry it and run files store it. Scenarios stay outside. A deck file is `{ "name", "note"?, "cards" }`.
- **Zones** `deck`, `hand`, `table`, `discard`, `stack`, `combat` and `hero` are built in. `zones` adds others or renames these. Cards on `table`, in `hero`, in `combat` and in zones with `inPlay` are *in play*.
- **A filter** takes `of`, `type`, `tag`, `name`, `keyword`, `zone`, `other`, `ready`, `attacking`, `defending`, `defended`, `faceDown`, `here`, `timing`, `cost` (the printed total), `printed`, `not`, `anyOf`, `damage` and any of the game's numbers. Numbers take an amount or `{ atLeast, atMost, exactly }`. A list of types, tags, names or keywords means any of them. Without `zone` it looks in play; `zone` takes a name, a list, `"in play"`, `"stack"` or `"any"`. Without `of` it looks at both players.
- **An amount** is a number, a number's name (this card's, or the player's if it is one of theirs, such as `handSize`), `{ "count": filter }`, `{ "if", "then", "else" }`, `"it"` or `"all"`; where it makes sense also `{ "upTo": n }` or `{ "downTo": n }`.
- **A cost** lists parts that are all paid. A resource is one of the game's kinds, `"any"`, or a choice such as `"sun/moon"`.
- **Keywords and verbs** say what they take: `"takes": "cost" | "effects" | "number" | "player"`. Their definition refers to it as `$cost`, `$effects`, `$number` or `$player`. A verb with `"alsoTakes": "effects"` gets those in `do`.
- **Times.** `until`: `endOfTurn`, `endOfYourNextTurn`, `endOfTheirNextTurn`. `during`: `yourTurn`, `theirNextTurn`, narrowed by `phase`; on a `when` ability it says when that ability works. `since`: `turnStarts` (if left out) or `combatStarts`. `timing`: `main`, `anytime`, `reaction`; a `pay` ability works at any time unless it says otherwise.
- The first of several types decides how a card is played. `$schema` may stand in every file and `note` in every object.
- **One layout** for every file the tool writes (120 columns). What fits on one line stays on one line, as `{ "a": 1, "b": [1, 2] }`. A list with one object hugs it, `[{ … }]`; a longer list that doesn't fit gets one item per line. In cards, an object that doesn't fit packs as many fields per line as fit; a card starts with its type, tag, cost and numbers, then `keywords`, `abilities`, `do`, `alsoPay`, `ways`, `playOnlyIf`, `versions`, `slots`, `simplified` and `note` each start a line. In `rules.json`, a section that doesn't fit gets one field per line, and `types`, `zones`, `keywords`, `verbs`, `turn` and `gameRules` always one entry per line. Decks list one card per line, and scenarios one field per line.

## How a battle plays, where the spec leaves it open

1. **Words that point.** `this` is the card with the ability. `it` is what the last effect or choice dealt with (cards, a player or a number); if that was nothing, conditions on `it` are false. `that` is what set the ability off. Inside `as X … do`, and inside `may … who X` with its `then`, "you" is X; in `else` it is the first player again.
2. **Whose event.** Without `who`, a card event (`attacks`, `hits`, `dies`…) means this card, and `emptyDraw`, `turnStarts` and `phaseStarts` mean you.
3. **`"target": "any"`** is a player, or a card in play whose type has a damage rule in `gameRules`.
4. **Numbers** are the printed value, then `set`, then everything added, counters included. Below 0 counts as 0 when used. A number that a card doesn't have matches no filter and counts as 0. Changes that ask for a number ("while power is 5 or more…", "fighters with power 5 or more get…", "gets +1 for each…") are applied last: they see all other changes, but not each other.
5. **`give` once** (an effect) with `until` fixes its cards when it happens; with `during` it reads its filter again each time. With neither, it lasts while the card is in play or being played. Every change on a card ends when the card goes to a hand, deck, discard pile or exile. **`give` in an ongoing ability** always reads its filter again.
6. **A card or ability happens as a whole**, all effects in order, without a window in between. If all its targets are gone, none of it happens.
7. **Standing checks** run when a player could act or a trigger could go on the stack, never inside a card's effects: `loses` first, then `asSoonAs`, again until nothing changes.
8. **Windows.** Whenever something is put on the stack, and after each step of an attack, the active player is asked first, then the other. When both pass, the top happens and a new window opens. Players who could only pass aren't asked. A phase with `respond` also has a window when nothing waits: after its `do`, or when its player leaves it. In a phase with neither `act` nor `respond`, triggers happen without windows.
9. **Triggers with a target** ask for it as they go on the stack, and do nothing if there is none.
10. **Leaving a phase is a move.** A later acting phase in the same turn is skipped if nothing happened since the last one.
11. **Several cards are chosen one at a time, from left to right**: hands in file order, the table in order of arrival. A later choice is further right, and `done` ends it, or it ends by itself when nothing is left to choose. Cards that are alike in every way are offered once.
12. **Chance.** Each drawn card is one chance step, even when only one is possible. Outcomes are in file order. Streams: `draw:<p>`; `top:<p>` for other cards seen or taken from the top of a deck; `random:<p>`; `roll:<p>`.
13. **`may`** asks `yes` or `no`. If its first effect chooses a card, that is the question: a card, or `no`. If it can't be done or paid, nobody is asked and it counts as `no`.
14. **Endings.** Reasons are the number or event that `loses` names (`life`, `emptyDraw`), `both-lose`, `turn-limit` and `step-limit`. A turn may take 2,000 steps (moves and queue entries), a game 10,000 moves (`Game.maxPlies`). At a limit the game is a draw.
15. **Who knows a card:** everyone who has seen it, as long as they could follow it: a known card stays known when it is drawn from the top of a deck. When a player picks a card from a hidden zone without showing it, the other forgets what it knew of the cards it could have been.
16. Cards never change sides: the owner is the controller.

## Move texts

They are the replay format and also the search bot's key for a move, so they must be unique, cheap to build, and the same in every deal the bot imagines.

```
keep · redraw · put back X · pass · done · yes · no · end turn · go to combat · stop attacking
play X · play X > P2 · play X > P2 Y > Z · play X [kicker] · play X [from exile] · play X [option 2]
use X · use X (2) · use X > P2 Y · attack with X · attack with X > P2 Y · defend with X · block with X > P1 Y
choose X · choose P2 · discard X · sacrifice X · return X · pay with X
P1 draws X · P1 finds X on top · random: X · P1 rolls 4                                    (chance)
```

The acting player's own cards stand bare; the other side's carry `P1` or `P2`. The second card of a name on one side is `X #2`: the lowest number free when it arrives. Each target follows its own ` > `. `attack with X` alone attacks the opponent. `(2)` is the card's second `pay` ability. `go to <phase>` names the next phase with `act` or `combat`; if there is none, the move is `end turn`.

## Scenario files

A file holds one scenario or a list. `you` is the first player, in the first acting phase of turn 1.

```json
{
  "name": "What this shows", "card": "Ash Guard", "note": "optional",
  "start": {
    "turn": 3, "phase": "main",
    "you": { "life": 15, "energy": 2, "hand": ["Fire Dart"], "table": [{ "card": "Ash Guard", "damage": 2, "ready": false, "new": true }] },
    "opponent": { "deck": ["Cinder Pup"] }
  },
  "moves": ["play Fire Dart > P2"], "legal": ["end turn"], "notLegal": ["attack with Ash Guard"],
  "expect": { "opponent": { "life": 17 }, "you": { "hand": 0, "discard": ["Fire Dart"] }, "cards": { "Ash Guard": { "power": 3, "ready": false, "damage": 2 } } }
}
```

- Left out: life from the rules, no resources, empty zones, the seat's whole deck, and the deck's hero if it has one. Cards in play arrived before this turn, ready and undamaged; `new`, `ready`, `damage`, `counters` and `faceDown` say otherwise. A listed deck holds exactly those cards, in no order. In an even turn the opponent is active.
- At a chance step the next text in `moves` decides if it names an outcome; otherwise seed 1 does. If the next move isn't legal but `pass` or `done` is, that is played first.
- `legal` lists moves that must be possible, `notLegal` moves that must not; both are checked at the first decision after the last move. Then `pass` and `done` are played while the stack or an attack is unfinished, and `expect` is checked: per zone a count or the names in any order, life, resources and the numbers of single cards (`"P2 X"` for the other side). For a finished game, `winner` is `you`, `opponent` or `draw`, and `ending` is the reason.

## Part 1a: the example game

### Task 1: Limits, turns and notes in the shared contract

**Files:**
- Modify: `src/core/game.ts`, `src/sim/runner.ts`, `src/games/family.ts`, `src/analysis/{metrics,report,activation}.ts`, `src/experiments/driver.ts`, `src/cli/report-print.ts`, `src/app/lib/engine.ts`, `src/app/rulesets/RulesetsPage.tsx`, `src/app/runs/{RunsPage,panels,charts}.tsx`
- Test: `test/limits.test.ts`

**Interfaces — Produces:**
```ts
export const DEFAULT_MAX_PLIES = 1000;                 // core/game.ts
interface Game { maxPlies?: number; turnOf?(s: S): number }        // the runner's limit; turns started, from 1
interface GameRecord { turns?: number }                // turnOf(last state), only for games that have it
interface Family<R> { notes?(rules: R): string[] }     // what is simplified; every report lists it
interface AnalyzeInput { notes?: string[] }            // all variants' notes, each once (driver.ts analyzeInput)
interface SweepReport { notes?: string[] }
export function limitLine(reasons: Record<string, number>): string | null;     // analysis/report.ts
// metrics.ts: "turnsMedian" (median, self, player, num); printed head "turns"
```

- [ ] **Step 1: Write the failing test**

```ts
const endless = (over: object = {}): AnyGame => ({
  family: "test", name: "endless", numPlayers: 2, initialState: () => 0, actor: (s: number) => s % 2,
  legalMoves: () => [1], applyMove: (s: number, m: number) => s + m, outcome: () => null, moveToString: () => "go", ...over,
});
const play = (g: AnyGame, opts = {}) => playGame(g, [randomAgent, randomAgent], 1, opts);

it("stops at 1,000 steps unless the game or the caller says otherwise", () => {
  const long = endless({ maxPlies: 5000, turnOf: (s: number) => 1 + Math.floor(s / 10) });
  expect(play(endless())).toMatchObject({ plies: 1000, reason: "safety-cap" });
  expect("turns" in play(endless())).toBe(false);
  expect(play(long)).toMatchObject({ plies: 5000, turns: 501 });
  expect(play(long, { maxPlies: 50 }).plies).toBe(50);
  expect(sanityCheck(long, 1).games[0].plies).toBe(5000);
});
it("says how many games a limit stopped", () => {
  expect(limitLine({ life: 97, "turn-limit": 2, "step-limit": 1 })).toBe("3 of 100 games stopped by a limit (turn-limit 2, step-limit 1)");
  expect(limitLine({ life: 100 })).toBeNull();
});
it("reports length in turns, and what is simplified", () => {
  const records = [7, 9, 12].map((turns, seed) => ({ ...play(endless()), seed, turns, variant: 0, kind: "self" as const, agents: ["ab1", "ab1"] }));
  const r = analyzeSweep({ variants: [{ name: "v", labels: {} }], baseline: 0, agents: ["ab1"], brief: DEFAULT_BRIEF, alpha: 0.05, seed: 1, records, notes: ["One fixed list."] });
  expect(r.variants[0].conditions[0].estimates.turnsMedian.value).toBe(9);
  expect(r.notes).toEqual(["One fixed list."]);
});
```

- [ ] **Step 2: Run limits.** Expected: it fails, because `limitLine` isn't exported.
- [ ] **Step 3: Implement.** The runner, the activation probe and `sanityCheck` use `opts.maxPlies ?? game.maxPlies ?? DEFAULT_MAX_PLIES`; the Rulesets page names that limit instead of "1,000-ply". `limitLine` counts `safety-cap`, `effect-loop` and every reason that ends in `-limit`. `printReport` and the run page show the line for each condition that has one, and the notes under the table as "What this game simplifies". `turnsMedian` appears in the printed table, `panels.tsx` and `FOREST_METRICS` when there is data.
- [ ] **Step 4: Run limits, run all, commit** `battle: limits, turns and notes in the shared contract`.

### Task 2: The format: blocks, schemas and messages

**Files:**
- Create: `src/games/battle/blocks/{block,abilities,effects,events,changes,conditions,costs,picks}.ts`, `src/games/battle/{format,check}.ts`, `test/battle-helpers.ts`
- Move: the draft `ember-arena/` to `rulesets/battle/ember-arena/`
- Test: `test/battle-format.test.ts`

**Interfaces — Produces:**
```ts
// blocks/block.ts
export type Group = "ability" | "play" | "effect" | "event" | "change" | "condition" | "cost" | "pick";
export interface Block {
  group: Group; word: string;                          // word = the JSON key
  text: string;                                        // one line for the help page and the editor
  value(w: Words): z.ZodType;                          // what stands after the word
  fields?(w: Words): Record<string, z.ZodType>;        // the other keys beside it
}
export const BLOCKS: Block[];                          // in the order of the spec's appendix
export function blocksOf(group: Group): Block[];
// format.ts
export interface Words {                               // the game's own words, and the schemas that refer to each other
  kinds: string[]; numbers: string[]; types: string[]; tags: string[]; zones: string[]; phases: string[]; cards: string[];
  keywords: Record<string, WordDef>; verbs: Record<string, WordDef>;
  schema: Record<"ability" | "effects" | "condition" | "pick" | "filter" | "cost" | "changes" | "amount", z.ZodType>;
}
export function wordsOf(raw: unknown): Words;          // never throws
export interface BattleRules { format: 1; name: string; cards: Record<string, CardRules>; decks: Record<string, DeckRules>; seats: [string, string]; /* and every section of rules.json */ }
export interface Scenario { name: string; card?: string; note?: string; start?: object; moves: string[]; legal?: string[]; notLegal?: string[]; expect?: object }
export const BattleSchema: z.ZodType<BattleRules>;     // takes the words from the input, then checks with them; its output passes unchanged
export function battleJsonSchemas(raw?: unknown): Record<"rules" | "cards" | "deck" | "scenario", object>;   // for editors and forms; with a ruleset, its own words are the choices
// check.ts
export interface Issue { path: (string | number)[]; place: string; message: string }
export interface Origin { cards: Record<string, string>; decks: Record<string, string>; unread: string[] }   // name → file
export function checkBattle(raw: unknown, origin?: Origin): { battle: BattleRules | null; problems: Issue[]; warnings: Issue[] };
export function nearest(word: string, known: string[]): string | null;      // edit distance at most 2, else null
export const issueText: (i: Issue) => string;          // `${place}: ${message}`
// test/battle-helpers.ts
export function ember(): any;                          // Ember Arena's files as one ruleset, unchecked (merged by hand until Task 3)
export function withRules(patch: object): BattleRules; // ember() with a JSON merge patch, parsed
```

The blocks of part 1a, with every field they take now:

| Group | Words (what follows them) and their fields |
|---|---|
| Abilities | `when` (an event or a list): `do`, `limit` (`firstEachTurn`) · `pay` (a cost): `do` · `while` (a condition) or `always` (`true`): `give`, `to` (this card if left out) · `asSoonAs` (`{ "each": filter }`): `do` |
| Effects | `damage` (amount): `to` · `create` (a card) · `destroy` (pick) · `draw` (amount) · `gainLife` (amount) · `give` (changes): `to`, `until` · `ready` (pick) |
| Events | `attacks`, `hits`, `dies`, `enters`, `emptyDraw` |
| Changes | any number of the game (what to add) · `keywords` (a list) |
| Conditions | `count` (filter): `atLeast` · `happened` (event): `who` · `you` (a filter on life and resources) |
| Costs | a resource (how many) · `tap` (`"this"`) |
| Picks | `target` (a filter or `"any"`) · `each` (filter); also the bare words `this`, `it`, `you`, `opponent` |

Filters take `of`, `type`, `other`, `ready`, `attacking`, `here` and numbers for now, amounts are plain numbers, and `rules.json` takes what Ember Arena's has. The schema for `rules.json` also allows `cards` and `decks`, so that a whole game can be one file.

Ember Arena's files are the drafts: the spec's `rules.json` and `swift.json`, 15 cards (10 fighters with their token, 5 tricks), two decks of ten names × 3, and 15 more scenarios for later tasks.

- [ ] **Step 1: Move the draft** with `git mv`.
- [ ] **Step 2: Write the failing test**

```ts
const wrong: [message: string, patch: object][] = [
  ['cards › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?', { cards: { "Spark Runner": { abilities: [{ when: "hit", do: [{ draw: 1 }] }] } } }],
  ['cards › Smoke Screen › effect 1: unknown effect "gives". Did you mean "give"?', { cards: { "Smoke Screen": { do: [{ gives: { power: -2 } }] } } }],
  ['cards › Fire Dart › effect 1: one effect at a time: this has both "draw" and "damage"', { cards: { "Fire Dart": { do: [{ draw: 1, damage: 3 }] } } }],
  ['cards › Fire Dart › effect 1: "damage" needs "to"', { cards: { "Fire Dart": { do: [{ damage: 3 }] } } }],
  ['cards › Coal Hatchling › ability 1 › effect 1: unknown card "Embr". Did you mean "Ember"?', { cards: { "Coal Hatchling": { abilities: [{ when: "dies", do: [{ create: "Embr" }] }] } } }],
  ['cards › Spark Runner: unknown field "helth". Did you mean "health"?', { cards: { "Spark Runner": { helth: 2 } } }],
  ['cards › Spark Runner: unknown keyword "swfit". Did you mean "swift"?', { cards: { "Spark Runner": { keywords: ["swfit"] } } }],
  ['cards › Spark Runner: unknown type "figther". Did you mean "fighter"?', { cards: { "Spark Runner": { type: "figther" } } }],
  ["cards › Dart #2: a card's name can't contain #, >, [ or ]", { cards: { "Dart #2": { type: "trick", cost: {}, defence: 1 } } }],
  ['decks › Quick Sparks: unknown card "Spark Runer". Did you mean "Spark Runner"?', { decks: { "Quick Sparks": { cards: { "Spark Runer": 3 } } } }],
  ['seats: unknown deck "Quick Spark". Did you mean "Quick Sparks"?', { seats: ["Quick Spark", "Slow Burn"] }],
  ['rules: unknown field "responces". Did you mean "responses"?', { responces: true }],
  ['setup › openingHand: Too small: expected number to be >=0', { setup: { openingHand: -1 } }],
  ['combat › damage: unknown number "powr". Did you mean "power"?', { combat: { damage: { power: "powr" } } }],
  ['keywords › swift: unknown event "attack". Did you mean "attacks"?', { keywords: { swift: { when: "attack" } } }],
  ['turn › start › effect 1: unknown effect "drew". Did you mean "draw"?', { turn: [{ phase: "start", do: [{ drew: 1 }] }, { phase: "main", act: true, combat: "any time" }] }],
  ['turn: no phase has "act": true, so nobody could ever do anything', { turn: [{ phase: "main", combat: "any time" }] }],
  ['combat: no phase has "combat": "any time", so nobody could ever attack', { turn: [{ phase: "main", act: true }] }],
];
it("accepts Ember Arena and gives it back unchanged", () => {
  const c = checkBattle(ember());
  expect([c.problems, c.warnings]).toEqual([[], []]);
  expect(BattleSchema.parse(c.battle)).toEqual(c.battle);
  const noted = { note: "x", do: [{ damage: 3, to: { target: "any", note: "x" }, note: "x" }] };          // a note may stand anywhere
  expect(checkBattle(mergePatch(ember(), { cards: { "Fire Dart": noted } })).problems).toEqual([]);
});
it.each(wrong)("%s", (message, patch) => {
  expect(checkBattle(mergePatch(ember(), patch)).problems.map(issueText)).toEqual([message]);
});
it("warns about what can be played but looks wrong", () => {
  const c = checkBattle(mergePatch(ember(), { cards: { "Cinder Pup": { health: null } }, decks: { "Slow Burn": { cards: { "Fire Dart": 4 } } } }));
  expect(c.problems).toEqual([]);
  expect(c.warnings.map(issueText)).toEqual([
    'cards › Cinder Pup: no "health", so damage never destroys it',
    "decks › Slow Burn: 31 cards; your deck rules say 30",
    'decks › Slow Burn: 4 copies of "Fire Dart"; your deck rules allow 3',
  ]);
});
it("gives editors a schema that knows the blocks and leaves room for a game's own words", () => {
  const cards = z.fromJSONSchema(battleJsonSchemas().cards as any);
  const ok = (effect: object) => cards.safeParse({ "Fire Dart": { type: "trick", do: [effect] } }).success;
  expect([ok({ draw: 1 }), ok({ foresee: 2 }), ok({ draw: "two" }), ok({ damage: 1, too: "this" })]).toEqual([true, true, false, false]);
});
```

- [ ] **Step 3: Run battle-format.** Expected: it fails, because `check.ts` doesn't exist.
- [ ] **Step 4: Implement.** One mistake gives one message: skip what only follows from it. Zod's plain unions give useless messages, so every place where different blocks may stand picks the block by its word and then uses that block's own strict schema:

```ts
const effect = z.any().superRefine((v, ctx) => {        // the same for abilities, conditions, picks, costs and changes
  const word = Object.keys(v ?? {}).find((k) => known.has(k));
  if (!word) { ctx.addIssue({ code: "custom", message: `unknown effect "${firstKey(v)}".${didYouMean(firstKey(v))}` }); return; }
  const r = known.get(word)!.safeParse(v);              // z.strictObject({ [word]: value, ...fields })
  if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", path: i.path, message: inWords(i) });
});
// For editors, these places become references: "$defs": { "effect": { "anyOf": [{ "$ref": "#/$defs/effect.draw" }, …, { "$ref": "#/$defs/effect.own" }] } }
const opts = { io: "input", unrepresentable: "any", override: (c) => { if (c.zodSchema === effect) { for (const k of Object.keys(c.jsonSchema)) delete c.jsonSchema[k]; c.jsonSchema.$ref = "#/$defs/effect"; } } };
// "effect.own" lets a game's own verbs through: { "type": "object", "minProperties": 1, "propertyNames": { "pattern": "^(?!(draw|damage|…)$).+$" } }
```

- [ ] **Step 5: Run battle-format, run all, commit** `battle: the format, its messages and Ember Arena`.

### Task 3: Folders: reading, merging, one layout

**Files:**
- Create: `src/games/battle/files.ts`, `src/node/rulesets.ts`
- Modify: `test/battle-helpers.ts`
- Test: `test/battle-files.test.ts`

**Interfaces**
- Consumes: `Issue`, `Origin`, `checkBattle` (Task 2).
- Produces:
```ts
// files.ts
export interface FileText { path: string; text: string }                      // path inside the folder, with "/"
export function parseText(text: string): { value: unknown } | { line: number; problem: string };
export function mergeFiles(files: FileText[]): { rules: any; scenarios: (Scenario & { file: string })[]; origin: Origin; problems: Issue[] };
export function layOut(path: string, value: unknown): string;                 // the one layout, with a final newline
// node/rulesets.ts
export function readFolder(dir: string): FileText[];                          // rules.json, cards/, decks/, scenarios/; sorted, "\r\n" read as "\n"
// test/battle-helpers.ts
export function raw(dir: string): any;                                        // a folder as one ruleset, unchecked
export function load(dir: string, patch?: object): BattleRules;               // with a merge patch, parsed; throws all problems
export function scenariosOf(dir: string, file: string): Scenario[];           // of dir/scenarios/file
```

- [ ] **Step 1: Write the failing test**

```ts
const EMBER = "rulesets/battle/ember-arena";
it.each([
  ['{\n  "A": 1,\n}', 2, 'a comma too many before "}"'],
  ['{\n  "A": 1\n  "B": 2\n}', 3, 'a comma is missing before "B"'],
  ["{ 'A': 1 }", 1, 'use double quotes (") around names and text'],
  ['{\n  // hot\n  "A": 1\n}', 2, 'JSON has no comments; put it in a "note" field'],
  ['{\n  "A": 1', 2, 'the file ends too early: a "}" is missing'],
  ['{\n  "A": 1,\n  "A": 2\n}', 3, '"A" is here twice'],
])("explains %j", (text, line, problem) => expect(parseText(text)).toEqual({ line, problem }));
it("reads a file that starts with a byte-order mark", () => expect(parseText('\uFEFF{ "A": 1 }')).toEqual({ value: { A: 1 } }));
it("reports every file's mistakes, but nothing that only follows from an unreadable file", () => {
  const broken = '{\n  "Smoke Screen": {\n    "type": "trick", "cost": { "energy": 1 }, "defence": 3\n    "do": [{ "draw": 1 }]\n  }\n}\n';
  const m = mergeFiles(readFolder(EMBER).map((f) =>
    f.path === "cards/tricks.json" ? { ...f, text: broken } : { ...f, text: f.text.replace('"when": "hits"', '"when": "hit"') }));
  expect([...m.problems, ...checkBattle(m.rules, m.origin).problems].map(issueText)).toEqual([
    'cards/tricks.json, line 4: a comma is missing before "do"',
    'cards/fighters.json › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?',
  ]);
});
it("finds a card that two files define", () => {
  const more = { path: "cards/more.json", text: '{ "Spark Runner": { "type": "fighter" } }' };
  expect(mergeFiles([...readFolder(EMBER), more]).problems.map(issueText)).toEqual(['cards/more.json: "Spark Runner" is already in cards/fighters.json']);
});
it("writes every file as it is in the repo", () => {
  for (const f of readFolder(EMBER)) expect(layOut(f.path, JSON.parse(f.text)), f.path).toBe(f.text);
});
```

- [ ] **Step 2: Run battle-files.** Expected: it fails, because `files.ts` doesn't exist.
- [ ] **Step 3: Implement.** `parseText` is our own small reader, because `JSON.parse` drops duplicates silently and often gives no position. Any other mistake reads `this isn't valid JSON` with its line. Problems in the merged rules get the file in their place: `cards/fighters.json › …`, `decks/slow-burn.json: …`, `rules.json › combat: …`.
- [ ] **Step 4: Run battle-files and battle-format, run all, commit** `battle: read, merge and lay out game folders`.

### Task 4: Cards read back as sentences

**Files:**
- Create: `src/games/battle/english.ts`
- Modify: `blocks/block.ts` and every block (a new `say`)
- Test: `test/battle-english.test.ts`

**Interfaces — Produces:**
```ts
export function readCard(rules: BattleRules, name: string): string;           // english.ts
interface Block { say(node: any, t: Teller): string }                         // new; without capital and full stop
export interface Teller {                                                     // blocks/block.ts: how blocks say their parts
  rules: BattleRules;
  effects(list: any[]): string; ability(a: any): string; condition(c: any): string; pick(p: any): string;
  filter(f: any, many?: boolean): string; cost(c: any): string; changes(c: any): string; amount(a: any, noun?: string): string;
  does(verb: string): string;                                                 // "draw", or "the opponent draws" inside `as: opponent`
}
```

- [ ] **Step 1: Write the failing test:** `it.each(sentences)("%s", (s) => expect(readCard(rules, s.split(".")[0])).toBe(s))` over these fifteen. The minus is `−` (U+2212). Numbers appear as `2/1` when a type has exactly two and the first is the attack number (`combat.damage.power`), otherwise by name, as `defence 3`. A game with several kinds names them, in the order written: `cost 1 any + 1 sun`.

```text
Cinder Pup. Fighter, cost 1, 2/1.
Spark Runner. Fighter, cost 2, 2/2. Swift (the first time this attacks each turn, ready it). When this hits, draw a card.
Coal Hatchling. Fighter, cost 2, 2/1. When this dies, create an Ember.
Torch Bearer. Fighter, cost 2, 1/3. Your other fighters get +1 power.
Flame Dancer. Fighter, cost 3, 3/2. When this enters, deal 1 damage to any target.
Pack Howler. Fighter, cost 3, 2/3. While you have 3 or more fighters, this gets +2 power.
Kiln Keeper. Fighter, cost 3, 1/4. Pay 1 and tap this: deal 1 damage to any target.
Ash Guard. Fighter, cost 4, 3/6.
Smoulder Giant. Fighter, cost 6, 6/6. When this attacks, draw a card.
Ember. Fighter token, 1/1.
Smoke Screen. Trick, cost 1, defence 3. Target attacking card gets −2 power until end of turn.
Flare Up. Trick, cost 1, defence 2. Target fighter you have gets +2 power and swift until end of turn.
Fire Dart. Trick, cost 2, defence 2. Deal 3 damage to any target.
Warm Hearth. Trick, cost 2, defence 3. Gain 4 life.
Burn to Ash. Trick, cost 4, defence 2. Destroy target fighter.
```

- [ ] **Step 2: Run battle-english.** Expected: it fails, because `readCard` doesn't exist.
- [ ] **Step 3: Implement** `say` for each block and `readCard` on top: name, type and tags, cost, numbers, then keywords with what they mean in brackets, abilities, effects and `simplified` ("Simplified: …").
- [ ] **Step 4: Run battle-english, run all, commit** `battle: read cards back as sentences`.

### Task 5: The engine's core: setup, turns, draws, limits and scenarios

**Files:**
- Create: `src/games/battle/{compile,state,hidden,engine,moves,values,scenario}.ts`
- Modify: `test/battle-helpers.ts`
- Test: `test/battle-core.test.ts`

**Interfaces — Produces:**
```ts
export function compileBattle(rules: BattleRules): Battle;                    // compile.ts: once per game; nothing reads JSON in play
export type Ref = number;                                                     // state.ts: a card's id from 0; players are -1 (P1) and -2 (P2)
export interface Frame { you: 0 | 1; self: Ref; that: Ref | null; it: Ref[]; n: number; targets: Ref[][]; paid: string[]; did: boolean }
export type BattleGame = Game<BState, BMove, BState> & { rules: BattleRules; battle: Battle };
export function createBattle(rules: BattleRules): BattleGame;                 // engine.ts: maxPlies 10,000, turnOf, observe, determinize, chanceKey
export function startPosition(game: BattleGame, start?: object): BState;      // scenario.ts
export function runScenario(game: BattleGame, s: Scenario): string[];         // what went wrong; [] = passed
// test/battle-helpers.ts
export function playTexts(game: AnyGame, texts: (string | RegExp)[], seed = 1, from = game.initialState()): { state: any; log: string[]; legal: string[] };   // a chance step plays itself unless the next text names an outcome; stops at the decision after the last text
export function cardsIn(game: BattleGame, s: BState, player: 0 | 1, zone: string): string[];       // names, in order
export function expectScenarios(rules: BattleRules, list: Scenario[]): void;
export function statesOf(game: AnyGame, games: number, plies: number): any[];                      // every state of a few random games
export function move(game: AnyGame, s: any, text: string): any;                                    // the legal move with this text
export const plain = (s: unknown) => JSON.stringify(s, (k, v) => (k.startsWith("_") ? undefined : v));     // "_" fields are caches
export const passer: Agent;                                                   // the first legal of keep, no, pass, done, end turn
```

Everything automatic goes through one loop, after every move:

```
repeat:
  count one step; past 2,000 in this turn → a draw, "step-limit"
  the queue's head needs a player or chance            → stop: that is the actor
  the queue has a head                                 → take it and do it
  a standing check changes something                   → go round again           (rule 7)
  triggers wait                                        → put them on the stack; one with targets asks first
  the stack isn't empty, or a step just ended          → open a window, or skip it if nobody could do anything   (rule 8)
  otherwise                                            → the next step of the attack, or of the turn
```

- [ ] **Step 1: Write the failing test**

```ts
const game = createBattle(withRules({}));
it("deals 5 and 6 cards, then offers each player one redraw", () => {
  const a = playTexts(game, ["keep"]), b = playTexts(game, ["keep", "redraw"]);
  expect(a.log.filter((t) => /^P\d draws/.test(t)).length).toBe(11);
  expect(a.legal).toEqual(["keep", "redraw"]);
  expect(b.log.filter((t) => t.startsWith("P2 draws")).length).toBe(12);
  expect(b.log.at(-1)).toMatch(/^P1 draws/);                                  // turn 1 has begun
  expect(b.legal).toContain("end turn");
});
it("ends when a deck runs out, or at the turn limit", () => {
  const end = (patch: object) => playGame(createBattle(withRules(patch)), [passer, passer], 1);
  expect(end({})).toMatchObject({ scores: [1, 0], reason: "emptyDraw", turns: 50 });
  expect(end({ maxTurns: 10 })).toMatchObject({ scores: [0.5, 0.5], reason: "turn-limit" });
});
it("gives each player the same draws on a seed, whatever the other does", () => {
  const draws = (second: string) => playTexts(game, ["keep", second, "end turn", "end turn"], 7).log.filter((t) => t.startsWith("P1 draws"));
  expect(draws("redraw")).toEqual(draws("keep"));
});
it("runs scenarios and explains failures", () => {
  expectScenarios(game.rules, [
    { name: "Energy grows", moves: ["end turn", "end turn"], expect: { you: { energy: 2 } } },
    { name: "Energy stops at 8", start: { turn: 17 }, moves: ["end turn", "end turn"], expect: { you: { energy: 8 } } },
  ]);
  expect(runScenario(game, { name: "x", moves: [], expect: { opponent: { life: 16 } } })).toEqual(["opponent life: expected 16, got 20"]);
  expect(runScenario(game, { name: "x", moves: ["attack with Ash Guard"] })).toEqual(['move 1: "attack with Ash Guard" isn\'t legal; legal: end turn']);
});
it("hides what a player can't know, and never changes a state in place", () => {
  for (const s of statesOf(game, 2, 120)) for (const p of [0, 1]) {
    const obs = game.observe!(s, p), before = plain(s);
    for (const seed of [1, 2]) expect(plain(game.observe!(game.determinize!(obs, p, makeRng(seed)), p))).toBe(plain(obs));
    if (game.actor(s) !== null) game.applyMove(s, game.legalMoves(s)[0]);
    expect(plain(s)).toBe(before);
  }
});
```

- [ ] **Step 2: Run battle-core.** Expected: it fails, because `createBattle` doesn't exist.
- [ ] **Step 3: Implement.** Seat order as in `duel`: P1's cards, P2's cards, P1's redraw, P2's redraw. `turn` counts both players' turns. A player's unknown cards (opponent's hand, both deck orders) are one pool of counts, as in `duel`; the engine keeps for each card which players know it. `actor`, `outcome` and `moveToString` must be plain reads: the bot calls them more than 200,000 times a game.
- [ ] **Step 4: Run battle-core, run all, commit** `battle: turns, draws, limits and scenarios`.

### Task 6: Playing cards: costs, the stack, triggers and standing checks

**Files:**
- Create: `src/games/battle/pay.ts`
- Modify: `blocks/*.ts` (behaviour), `engine.ts`, `moves.ts`, `values.ts`
- Test: `test/battle-cards.test.ts`

**Interfaces — Produces:**
```ts
interface Block {                                                             // behaviour, by group
  run?(r: Run): void;                                                         // effects
  holds?(node: any, f: Frame, s: BState, b: Battle): boolean;                 // conditions
  refs?(node: any, f: Frame, s: BState, b: Battle): Ref[];                    // picks: every card or player it could mean
}
export interface Run {                                                        // picks and amounts are settled before `run`: an effect never asks
  b: Battle; s: BState; f: Frame; node: any;                                  // s may be changed until it is returned
  at(field: string): Ref[]; num(field: string): number;                       // the word itself ("damage") or a field ("to")
  emit(event: string, who: Ref, more?: { amount?: number; other?: Ref }): void;
  next(effects: any[], f?: Partial<Frame>): void;                             // do these right after this effect
  done(it: Ref[] | number, happened?: boolean): void;                         // sets `it` and whether it happened
}
export function canPay(b: Battle, s: BState, p: 0 | 1, cost: any, f: Frame): boolean;       // pay.ts
export function pay(r: Run, cost: any): void;
export function num(b: Battle, s: BState, ref: Ref, name: string): number;                  // values.ts: rule 4
export function matches(b: Battle, s: BState, ref: Ref, filter: any, f: Frame): boolean;
```

- [ ] **Step 1: Write the failing test.** The seven scenarios in Ember Arena's `cards.json` pass (`expectScenarios`, `scenariosOf`). Then, with cards of the test's own:

```ts
const own = { cards: {
  "Fuse Pup": { type: "fighter", cost: {}, power: 1, health: 1, abilities: [{ when: "dies", do: [{ damage: 20, to: "opponent" }] }] },
  "Big Blaze": { type: "trick", cost: {}, defence: 1, do: [{ damage: 1, to: { each: { type: "fighter" } } }] },
  "Both Go Down": { type: "trick", cost: {}, defence: 1, do: [{ damage: 20, to: ["you", "opponent"] }] },
  "Echo": { type: "fighter", power: 1, health: 1, token: true, abilities: [{ when: "enters", do: [{ create: "Echo" }] }] },
  "Shout": { type: "trick", cost: {}, defence: 1, do: [{ create: "Echo" }] },
} };
const pups = { you: { hand: ["Big Blaze"], table: ["Fuse Pup"] }, opponent: { table: ["Fuse Pup"] } };
it("lines up triggers: the last one on the stack happens first", () => {
  expectScenarios(withRules(own), [{ name: "stack", start: pups, moves: ["play Big Blaze"], expect: { winner: "opponent", ending: "life" } }]);
  expectScenarios(withRules({ ...own, responses: false }), [{ name: "in order", start: pups, moves: ["play Big Blaze"], expect: { winner: "you", ending: "life" } }]);
});
it("draws when both players lose, and when abilities never stop", () => expectScenarios(withRules(own), [
  { name: "both", start: { you: { hand: ["Both Go Down"] } }, moves: ["play Both Go Down"], expect: { winner: "draw", ending: "both-lose" } },
  { name: "loop", start: { you: { hand: ["Shout"] } }, moves: ["play Shout"], expect: { winner: "draw", ending: "step-limit" } },
]));
it("asks only players who can answer", () => expectScenarios(withRules({}), [
  { name: "no energy", start: { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { hand: ["Fire Dart"] } }, moves: ["play Cinder Pup"], legal: ["end turn"] },
  { name: "energy", start: { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { energy: 2, hand: ["Fire Dart"] } }, moves: ["play Cinder Pup"], legal: ["pass", "play Fire Dart > P1"] },
]));
```

- [ ] **Step 2: Run battle-cards.** Expected: it fails: `move 1: "play Fire Dart > P2 Spark Runner" isn't legal; legal: end turn`.
- [ ] **Step 3: Implement** everything in part 1a's table except attacks, `give`, `while` and `always`. One play is one move, with all its targets; `Game.legalMoves` lists every combination.
- [ ] **Step 4: Run battle-cards, run all, commit** `battle: cards, the stack, triggers and standing checks`.

### Task 7: Attacks one at a time, and changes

**Files:**
- Create: `src/games/battle/combat.ts`
- Modify: `blocks/*.ts`, `engine.ts`, `moves.ts`, `values.ts`
- Test: `test/battle-combat.test.ts`

**Interfaces — Produces:** `attackMoves(b, s): BMove[]`, `defenceMoves(b, s): BMove[]` and `nextCombatStep(r: Run): void` in `combat.ts`; the events `attacks` and `hits`; `num` and `matches` include every change.

An attack goes: declare (tap) → `attacks` → window → defend → window → damage → `hits` → window. In `canAttack`, cards are the opponent's. A defending card needs the number `defence.stat` names, and goes to the discard pile after the damage. The attack does power minus defence; it hits if that is above 0. The attacker takes nothing.

- [ ] **Step 1: Write the failing test:** all 16 scenarios of Ember Arena pass (`attacks.json` has eight, `swift.json` one).
- [ ] **Step 2: Run battle-combat.** Expected: it fails: `move 1: "attack with Smoulder Giant" isn't legal`.
- [ ] **Step 3: Implement.** Current numbers are computed when asked and cached for that state only (a `_` field).
- [ ] **Step 4: Run battle-combat, run all, commit** `battle: attacks and ongoing changes`.

### Task 8: Every block's example is its test, and one command checks a game

**Files:**
- Create: `src/games/battle/{blocks/example,inspect}.ts`, `src/sim/soak.ts`, `src/cli/{check,blocks}.ts`, `docs/battle-blocks.md`
- Modify: every block, `package.json` (scripts `check` and `blocks`)
- Test: `test/battle-blocks.test.ts`

**Interfaces — Produces:**
```ts
interface Block { examples: Example[] }       // at least one from now on
export interface Example { card: object; reads: string; scenarios: Scenario[]; cards?: Record<string, object>; rules?: object }   // rules: a merge patch for EXAMPLE_RULES
export const EXAMPLE_RULES: object;            // blocks/example.ts: types "figure" (power, health) and "order", kind "coin", otherwise as Ember Arena
export function exampleGame(e: Example): BattleGame;            // the card is called "Example"
export function soak(game: AnyGame, o: { games: number; seed: number }): { games: number; steps: number; ms: number; reasons: Record<string, number>; problems: string[] };
export function inspect(files: FileText[], o: { games: number; cards: boolean }): { ok: boolean; lines: string[] };
```

`soak` plays random games. A problem is an exception, a game without an ending, two moves with one text, or a replay (`replayMoves`) that ends differently.

- [ ] **Step 1: Write the failing test**

```ts
it.each(BLOCKS)("$group $word", (b) => {
  expect(b.examples.length).toBeGreaterThan(0);
  for (const e of b.examples) {
    const game = exampleGame(e);
    expect(JSON.stringify(e.card)).toContain(b.word);
    expect(readCard(game.rules, "Example")).toContain(e.reads);
    for (const s of e.scenarios) expect(runScenario(game, s), s.name).toEqual([]);
  }
});
it("keeps the help page current (npm run blocks)", () => expect(readFileSync("docs/battle-blocks.md", "utf8").replace(/\r\n/g, "\n")).toBe(blocksPage()));
it("checks a whole game", () => {
  const { ok, lines } = inspect(readFolder("rulesets/battle/ember-arena"), { games: 20, cards: false });
  expect(ok, lines.join("\n")).toBe(true);
  expect(lines.slice(0, 3)).toEqual(["Ember Arena: 15 cards, 2 decks", "No problems, no warnings.", "Scenarios: 16 of 16 pass."]);
  expect(lines[3]).toMatch(/^Random games: 20 of 20 finished and replayed the same \(.+\); \d+ steps a game, [\d.]+ µs a step\.$/);
});
```

- [ ] **Step 2: Run battle-blocks.** Expected: it fails, because blocks have no `examples`.
- [ ] **Step 3: Implement.** Choose the shortest card that shows each block. `blocksPage()` (in `english.ts`) writes, per group, each block's word, text, fields, examples and sentences. `npm run check -- --rules <folder, or its name in rulesets/battle> [--games N] [--cards 1]` prints `inspect`'s lines, with `--cards 1` also every card's sentence, and exits with 1 if anything is wrong.
- [ ] **Step 4: Run the full check:** `npm run check -- --rules ember-arena --games 1000`. Expected: `Random games: 1000 of 1000 finished and replayed the same`. **Early speed check:** the minimum of 1 game a second leaves about 5 µs a step inside the bot. Random games on today's `duel` take 7.3 µs a step with records, 1.8 µs inside the bot. If this prints more than 10 µs, profile and fix it now.
- [ ] **Step 5: Run battle-blocks, run all, commit** `battle: block examples, help page and the check command`.

### Task 9: What people see: the board and clicks

**Files:**
- Create: `src/games/battle/view.ts`, `test/conformance.ts`
- Modify: `engine.ts`, `test/app.test.ts`, `test/watch.test.ts`
- Test: `test/battle-view.test.ts`

**Interfaces — Produces:** `view` and `moveAnchors` on `BattleGame`; `checkTexts(game, states)`, `checkNoLeak(game, states)` and `checkClicks(game, states)` in `test/conformance.ts`, moved out of the two existing test files, which now call them for every preset.

- [ ] **Step 1: Write the failing test**

```ts
it("passes the conformance checks, also with awkward names", () => {
  const odd = { cards: { "Émile, Baker/Cook": { type: "fighter", cost: {}, power: 1, health: 1 }, "Émile, Baker/Cook 2": { type: "fighter", cost: {}, power: 1, health: 1 } },
    decks: { "Quick Sparks": { cards: { "Émile, Baker/Cook": 3, "Émile, Baker/Cook 2": 3 } } } };
  for (const g of [createBattle(withRules({})), createBattle(withRules(odd))]) {
    const states = statesOf(g, 3, 200);
    checkTexts(g, states); checkNoLeak(g, states); checkClicks(g, states);
  }
});
it("shows your hand and hides the other", () => {
  const g = createBattle(withRules({}));
  const s = startPosition(g, { you: { life: 18, energy: 3, hand: ["Spark Runner"] }, opponent: { hand: ["Fire Dart", "Ash Guard"] } });
  const v = g.view!(s, undefined, 0) as ZonesView, zone = (name: string) => v.zones.find((z) => z.name === name)!;
  expect(zone("P2 hand (2)").cards).toEqual([null, null]);
  expect(zone("P1 hand (1)").cards).toEqual([{ name: "Spark Runner", cost: "2", stats: "2/2", text: "Swift (the first time this attacks each turn, ready it). When this hits, draw a card." }]);
  expect(zone("P1 · Quick Sparks").cards).toEqual([{ name: "P1", stats: "♥ 18", text: "energy 3 · deck 30 · discard 0" }]);
  expect(v.info).toContain("Turn 1 · P1 · main");
});
```

- [ ] **Step 2: Run battle-view.** Expected: it fails, because the game has no `view`.
- [ ] **Step 3: Implement.** Zones from top to bottom: P2's hand, P2 (one card for the player, the click target), P2's other zones (named `P2 · <label>`), P2's table, `Stack` (top first), `Attack`, then P1's in reverse. Empty zones are left out, except hands and tables. Card faces show current numbers; tags such as `new`, `damage 2`, `attacking`. While several cards are being chosen, `info` says `Choose from left to right.` A click path is the card, then its targets. A move whose path would click the same card twice in a row gets no anchors and stays in the move list, because the app reads that as "put it back".
- [ ] **Step 4: Run battle-view, app and watch, run all, commit** `battle: the board, clicks and shared conformance checks`.

### Task 10: The family: templates, commands and reports

**Files:**
- Create: `src/games/battle/{templates,family}.ts`, `schemas/battle.{rules,cards,deck,scenario}.schema.json`, `test/battle-family.test.ts`
- Modify: `src/games/{family,registry}.ts`, `src/node/rulesets.ts`, `src/cli/{sim,ladder,profile,activation,bench}.ts`, `src/experiments/json-schemas.ts`, `src/app/lib/engine.ts`, `test/architecture.test.ts`, Ember Arena's files (a `$schema` line first, except in lists of scenarios)

**Interfaces — Produces:**
```ts
export const battleFamily: Family<BattleRules>;           // id "battle"; quickCheck as duel's; transforms {}; notes; no meta or profile (stage 2)
export const TEMPLATES: Record<string, BattleRules>;      // "ember-arena", from JSON imports (`with { type: "json" }`)
interface Family<R> { jsonSchemas?(rules?: unknown): Record<string, object> }   // file part → schema; replaces z.toJSONSchema(schema) for this family
export function loadRules(family: string, spec: string, root?: string): any;   // node/rulesets.ts: a preset, a .json file, a folder, or a name saved under rulesets/<family>/
```

- [ ] **Step 1: Write the failing test**

```ts
const fam = getFamily("battle");
it("has the folder as its preset", () => {
  expect(Object.keys(fam.presets)).toEqual(["ember-arena"]);
  expect(fam.presets["ember-arena"]).toEqual(parseRules("battle", mergeFiles(readFolder("rulesets/battle/ember-arena")).rules));
});
it("loads a preset, a folder or a file", () => {
  const file = join(mkdtempSync(join(tmpdir(), "battle-")), "one.json");
  writeFileSync(file, JSON.stringify(fam.presets["ember-arena"]));
  for (const spec of ["ember-arena", "rulesets/battle/ember-arena", file]) expect(loadRules("battle", spec)).toEqual(fam.presets["ember-arena"]);
  expect(() => loadRules("battle", "ember-arna")).toThrow(/ember-arena/);
});
it("says what is simplified", () => expect(fam.notes!(withRules({ cards: { "Ash Guard": { simplified: "It never sleeps." } } }))).toEqual([
  "Abilities that trigger together happen in a fixed order; real players may choose it.",
  "Bots know both decklists, but not which cards are hidden.",
  "Each deck is one fixed list: no sideboard, and no swapping of cards for an opponent.",
  "Ash Guard: It never sleeps.",
]));
```

In `test/architecture.test.ts`: collect every card, deck, game, keyword and verb name from all folders in `rulesets/battle/` (local ones too, if present). None may appear in `src/games/battle/**/*.ts` except `templates.ts`: names of several words anywhere, single words inside quotes.

- [ ] **Step 2: Run battle-family.** Expected: it fails: `Unknown game family "battle"`.
- [ ] **Step 3: Implement.** All five commands load rules through `loadRules`; `bench --rules` accepts the same names. Run `npm run schemas`. The app's `jsonSchemaOf(family, rules?)` gives `jsonSchemas(rules).rules` for this family.
- [ ] **Step 4: Try it:** `npm run sim -- --family battle --rules ember-arena --a random --b random --games 20 --show 1`. Expected: 20 games and one readable game log. An experiment with `"family": "battle", "base": "ember-arena"` runs with `npm run sweep` and prints the notes.
- [ ] **Step 5: Run battle-family, run all, commit** `battle: a registered family with templates`.

### Task 11: Bots that play well enough, fast enough

**Files:**
- Create: `src/games/battle/estimate.ts`
- Modify: `engine.ts` (`evaluate`)
- Test: `test/battle-estimate.test.ts`

**Interfaces — Produces:** `estimate(b: Battle, s: BState): [number, number]`: each player's chance to win, from 0 to 1, adding up to 1.

- [ ] **Step 1: Write the failing test**

```ts
const g = createBattle(withRules({}));
const p1 = (start: object, ...moves: string[]) => g.evaluate!(moves.reduce((s, t) => g.applyMove(s, move(g, s, t)), startPosition(g, start)))[0];
it("likes life, cards and fighters", () => {
  const even = p1({});
  expect(even).toBeCloseTo(0.5, 5);
  for (const more of [{ life: 21 }, { hand: ["Ash Guard"] }, { table: ["Ash Guard"] }]) expect(p1({ you: more })).toBeGreaterThan(even);
  expect(p1({ you: { table: ["Ash Guard"] } })).toBeGreaterThan(p1({ you: { table: [{ card: "Ash Guard", damage: 5 }] } }));
});
it("counts an attack that is under way", () => {
  const start = { you: { life: 1, table: ["Ash Guard"] }, opponent: { life: 3, hand: ["Flare Up"], table: ["Ash Guard"] } };   // P2 may still defend
  expect(p1(start, "attack with Ash Guard")).toBeGreaterThan(p1(start) + 0.2);
});
```

- [ ] **Step 2: Run battle-estimate.** Expected: it fails, because `evaluate` is missing.
- [ ] **Step 3: Implement.** First finish what is under way (pass and defend with nothing, at most 20 steps, stopping at a chance step). Then add up for each player, in points of life: life; 2 for each card in hand; for each card in play its attack number plus its remaining health, or 2 if it has neither; ½ for each unspent resource. Player 1's chance is `1 / (1 + exp(-(mine - theirs) / 8))`, and a finished game is its result. Which numbers count comes from the rules file (`combat.damage.power`, the damage rule), never from their names.
- [ ] **Step 4: Measure strength and speed**, one after the other:
  - `npm run ladder -- --family battle --rules ember-arena --agents random,greedy,ismcts100,ismcts400 --games 200 --threads 8`. Expected: under "Score of each rung against the one below", the lower end of all three intervals is above 50%.
  - `npm run bench -- --family battle --rules ember-arena --agents ismcts100 --games 10`. Expected: at least 1.00 games/s.
  - If an interval only just reaches below 50%, play 600 games before changing anything. If a rung still fails, change the weights above and measure again. If speed fails, profile first; legal moves, `num` and copying states are the likely places. Don't go on until both hold, and write both results into the commit message.
- [ ] **Step 5: Run battle-estimate, run all, commit** `battle: an estimate for the bots`.

### Task 12: Game folders in the app's library

**Files:**
- Modify: `src/node/server/{library,app-server}.ts`, `src/app/lib/api.ts`, `CLAUDE.md` (the endpoint and folder rules)
- Test: `test/server.test.ts`

**Interfaces — Produces:**
```ts
interface RulesetEntry { folder?: boolean }
Library.getRuleset(family, name): { rules: unknown; preset: boolean; files?: FileText[]; problems?: Issue[] }     // files for every battle game, presets included
Library.saveFiles(family, name, body: { files: FileText[]; base: FileText[] | null }): { name: string; files: FileText[] };   // PUT /api/rulesets/:family/:name/files
```

`base` is the text of each file as it was opened, `null` for a new game. Saving compares it with the disk, checks the whole game, and writes only files whose text changed, in the one layout. A file that is in `base` but not in `files` is deleted. Paths must match `^(rules\.json|(cards|decks|scenarios)/[\w.-]+\.json)$`.

- [ ] **Step 1: Write the failing test** (`root` is the test's temporary folder; `files` is Ember Arena's, `edited` has Cinder Pup's power raised to 3)

```ts
const at = "/api/rulesets/battle/mine/files", disk = (p: string) => readFileSync(join(root, "rulesets/battle/mine", p), "utf8");
expect((await call("PUT", at, { files, base: null })).status).toBe(200);
expect((await call("GET", "/api/rulesets/battle/mine")).body.files).toEqual(files);
expect((await call("PUT", at, { files, base: null })).status).toBe(409);                       // the name is taken
const mtime = statSync(join(root, "rulesets/battle/mine/rules.json")).mtimeMs;
expect((await call("PUT", at, { files: edited, base: files })).status).toBe(200);
expect(disk("cards/fighters.json")).toContain('"power": 3, "health": 1');
expect(statSync(join(root, "rulesets/battle/mine/rules.json")).mtimeMs).toBe(mtime);           // untouched
const late = await call("PUT", at, { files, base: files });                                    // the disk has moved on since
expect([late.status, late.body.error]).toEqual([409, "cards/fighters.json has changed on disk since you opened it. Reload it, or save your version under another name."]);
expect((await call("PUT", at, { files: [{ path: "../x.json", text: "{}" }], base: edited })).status).toBe(400);
mkdirSync(join(root, "rulesets/battle/mine/.git"));
expect((await call("DELETE", "/api/rulesets/battle/mine")).status).toBe(409);                  // it holds more than the game
```

A second test puts a folder `rulesets/battle/local-x/` with one card of its own (`Coal Cart`) into `root`. Then a copy named `mine-2` that holds Coal Cart is refused with 422 (`"Coal Cart" comes from local-x, which must stay out of git. Start the copy's name with "local-".`); saving an experiment whose rules hold it is refused with 422 (`… Run it without saving: the run file keeps the rules.`); and a playtest with it lands in `results/local-playtests/battle.jsonl`, not in `playtests/`, and is still listed.

- [ ] **Step 2: Run server.** Expected: it fails with status 404 for the new address.
- [ ] **Step 3: Implement.** A folder that isn't readable is listed with its first problem, as broken files are today. The folder of a preset isn't listed a second time. "Save as" of a preset copies all its files, scenarios included.
- [ ] **Step 4: Run server, run all, commit** `battle: game folders in the library, and real cards kept out of git`.

### Task 13: Designing and playing in the app

**Files:**
- Create: `src/app/rulesets/battle/{draft.ts,BattleEditor.tsx}`
- Modify: `src/app/rulesets/{RulesetsPage,SchemaForm}.tsx`, `src/app/lib/{schema,knobs}.ts`, `src/app/play/PlayPage.tsx`, `src/core/game.ts`, `src/games/battle/engine.ts`
- Test: `test/battle-app.test.ts`

**Interfaces — Produces:**
```ts
export function openDraft(files: FileText[]): Draft;                                                        // draft.ts; Draft = { files, base }
export function look(d: Draft): { rules: unknown; battle: BattleRules | null; problems: Issue[]; warnings: Issue[]; cards: { name: string; file: string; line: number; reads: string }[]; failing: { scenario: string; why: string[] }[] };
export function setText(d: Draft, path: string, text: string): Draft;
export function setRules(d: Draft, rules: unknown): Draft;                                                  // from the form, in the one layout
export function branchOf(schema: Schema, value: unknown, root: Schema): number;                             // lib/schema.ts: which anyOf branch fits; follows $ref
interface Game { logText?(s: S, m: M, viewer: PlayerId): string }                                           // the log line this player may read; "" = none; default moveToString
```

- [ ] **Step 1: Write the failing test**

```ts
const files = readFolder("rulesets/battle/ember-arena"), rulesFile = JSON.parse(files.find((f) => f.path === "rules.json")!.text);
it("shows each card's sentence, and what is wrong while a file is broken", () => {
  const d = openDraft(files), broken = setText(d, "cards/tricks.json", "{");
  expect(look(d).cards.find((c) => c.name === "Fire Dart")).toMatchObject({ file: "cards/tricks.json", reads: "Fire Dart. Trick, cost 2, defence 2. Deal 3 damage to any target." });
  expect(look(broken).battle).toBeNull();
  expect(look(broken).problems.map(issueText)).toEqual(['cards/tricks.json, line 1: the file ends too early: a "}" is missing']);
});
it("changes only the rules file from the form, and shows which scenario that breaks", () => {
  const d = setRules(openDraft(files), { ...rulesFile, keywords: { swift: { when: "attacks", do: [{ ready: "this" }] } } });
  expect(d.files.filter((f, i) => f.text !== files[i].text).map((f) => f.path)).toEqual(["rules.json"]);
  expect(look(openDraft(files)).failing).toEqual([]);
  expect(look(d).failing.map((f) => f.scenario)).toContain("Flare Up gives power and swift");           // a third attack is legal now
});
it("offers a card's numbers as knobs for experiments", () => {
  const all = mergeFiles(files).rules, knob = knobsOf(jsonSchemaOf("battle", all), all).find((k) => k.path.join(" ") === "cards Spark Runner power");
  expect(knob?.current).toBe(2);
});
it("logs only what this player may know", () => {
  const g = createBattle(withRules({}));
  const s = startPosition(g, { you: { energy: 1, hand: ["Cinder Pup"] }, opponent: { energy: 2, hand: ["Fire Dart"] } });
  const asked = g.applyMove(s, move(g, s, "play Cinder Pup"));
  expect(g.logText!(asked, move(g, asked, "pass"), 0)).toBe("");                 // that P2 was asked at all shows it could answer
  expect(g.logText!(asked, move(g, asked, "pass"), 1)).toBe("pass");
  const start = g.initialState(), first = g.legalMoves(start)[0];
  expect(g.logText!(start, first, 1)).toBe("P1 draws a card");
  expect(g.logText!(start, first, 0)).toBe(g.moveToString(start, first));
});
```

- [ ] **Step 2: Run battle-app.** Expected: it fails, because `draft.ts` doesn't exist.
- [ ] **Step 3: Implement.** The editor has four tabs. **Rules**: the generated form, which now follows `$ref` and lets you choose a branch of `anyOf`. **Cards**: one text box per file, and beside it each card's sentence at its place. **Decks**: the form, with counts. **Problems**: every message and every scenario that fails; a click opens the file at that line. Quick check, the rule checks and Play work on the last good draft, as for other families. Play's log uses `logText` while cards are hidden. A card this player can't see is written `a card`; the other player's `pass` and `done` are left out without a gap.
- [ ] **Step 4: Look at it.** Start `npm run app` and, if this session has a browser, copy the template, break and fix a card, save, and play a game against `ismcts100` by clicking only. Without a browser, say so and leave this to Task 14.
- [ ] **Step 5: Run battle-app and app, run all, commit** `battle: edit and play game folders in the app`.

### Task 14: The guide, and part 1a's acceptance

**Files:**
- Create: `docs/designing-a-card-battle.md`, `experiments/ember-runner.json`
- Modify: `plan.md` (status, "Pick up here", Decisions), `CLAUDE.md` (family, commands, scenario tests)

- [ ] **Step 1: Write the guide** for people who design games and don't program. In this order: copy the template; the files; change a rule (life, energy, hand size, who can attack), each with the line to change; write a card, with Spark Runner from nothing to its sentence; add a keyword; build a deck; write a scenario; check, play and measure; what to do when no block fits. Check every example with `npm run check`.
- [ ] **Step 2: Vary a card:** `experiments/ember-runner.json` varies Spark Runner's `power` (1, 2, 3) with the family's quick-check settings. Run `npm run sweep -- --exp ember-runner`. Expected: a report with three variants, turns, limits and the notes.
- [ ] **Step 3: Check the acceptance list** with `npm run check -- --rules ember-arena --games 1000`, and repeat Task 11's two measurements if the engine has changed since. Put all numbers into plan.md.
- [ ] **Step 4: Run all, commit** `battle: guide and acceptance of the example game`.
- [ ] **Step 5: Hand it to the user and stop.** The session that runs this plan does this, after the final review. Ask them to copy Ember Arena, change one rule and write one card using only the guide, then play it. Ask what was hard to find, what they wrote first and got wrong, and whether the sentences said what they meant. If the format changes, change it now, with every file, and update the later tasks. **Part 1b starts when the user says so.**

## Part 1b: two Magic decks

### Before part 1b

From the review of part 1a (2026-12-22). Read this before Task 15, and again before each task that it names.

Drift risk: a new filter field forgotten in `compileFilter` (`compile.ts:266`), `matches` (`values.ts:54`) or `filterWords` (`english.ts:29-42`) silently becomes a test on a number of the game. `canStillHappen` (`blocks/events.ts:99`) is "everything but `enters`". The first task that adds a field adds a test that walks the schema's fields and fails when one is not handled.

Places that need changing first in tasks 15 to 25:
1. Attacks (18): `BState.attack` is one `{attacker, target, defenders, step}`, used by values, combat, view, estimate and engine. Turn it into a list as its own step, with Ember Arena unchanged, before writing rules for attacking together.
2. Costs with choices (15, 18, 20): `play` and `use` pay and go on the stack in one call. They need queued steps between the move and the stack, and `canPay` and `pay` must share one source.
3. Zones (15): leaving play always means the discard pile. Zones are listed by hand in `isInPlay`/`inPlayOf`, `namesIn`, the view's layout, the scenario code and the format. Define them once.
4. Known cards in a deck (15): decks are counts without order. Cards known on top or at the bottom need a field in `BSide`, `observe`, `determinize` and `known`, all in the same change, or information leaks. `moveAnchors` uses the all-seeing layout: change it in the first task that picks from a hidden zone.
5. Copies (16): `item.card` assumes a real card. Flag copies so that they never reach a zone.
6. Phases with `respond` (17): `runScenario`'s "pass until nothing is under way" would pass through whole turns. `combat` is still required by the schema.
7. Abilities that listen to others (22): `emit` reaches only the card's own abilities, its player's cards for player events, and game rules. Index listeners by event when compiling.
8. Changes to cards not in play (22): `Given` lives only on cards in play, and `until` knows only the end of the turn.
9. Events that ask about a card's numbers (22): `Happening` keeps only the event and the card, so the numbers at that moment must be stored.
10. Every new field or step must also reach `kindsOf` and `waitingFrames`, `canStillHappen`, `compileFilter`, `filterWords` and `goOn` in the estimate.
11. Measure the bot steps and the search hint again on the real pairs (19, 24, 25).
12. At Task 19, when real cards arrive: the guard for local cards looks only in `rulesets/battle/local-*`, treats a dead link inside a folder as empty, and a one-word local card named like a word of the format blocks most saves.
13. The warnings about what can never happen (`never.ts`, from the fixes after this review) know only today's rules. Every new event, effect, zone, way to attack or defend, and place for effects (`may`, `if`, `as … do`, a verb) must be added there in the same change: a wrong warning misleads as much as none. A new effect says what it deals with (`Block.deals`); a test fails if it doesn't. The warning about a missing `cost` must leave out cards that nobody pays for: lands (17), heroes, gear and weapons (20).

### Task 15: Moving cards and choosing them

**Files:**
- Modify: `blocks/{effects,events,costs,picks}.ts`, `engine.ts`, `moves.ts`, `pay.ts`, `view.ts`, `english.ts`, `docs/battle-blocks.md` (generated)
- Test: `test/battle-blocks.test.ts` (runs the new examples), `test/battle-choices.test.ts`

**Interfaces — Produces:** the blocks below. `create` takes `count`; amounts may be `{ "count" }`, `{ "upTo" }`, `{ "downTo" }` or `"all"`; filters take everything in the list above except `defending` and `defended` (Task 18), `faceDown` (Task 20), `timing` and `printed` (Task 22). `rules.json` takes `zones` with `label` and `seenBy`, and the neutral game gets the zone `"exile": { "label": "Exile", "seenBy": "everyone" }`. Each table row is one entry in a block's `examples`: its card, the sentence it must read as, and what its scenarios must show, on both sides where it says "not" or "with …, with …".

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `discard` | `{ "discard": { "downTo": 7 } }` | Discard down to 7 cards. | with 8 cards you choose 1, with 7 nothing is asked; `1` reads "Discard a card." |
| `tap` | `{ "tap": { "target": { "type": "figure" } } }` | Tap target figure. | it isn't ready any more and can't attack |
| `move` | `{ "move": { "target": { "type": "figure" } }, "to": "hand" }` | Return target figure to its owner's hand. | changes and damage are gone when it is played again; a token disappears |
| `top` | `{ "move": { "top": 2, "of": "deck" }, "to": "exile" }` | Put the top 2 cards of your deck into exile. | both lie face up in exile; with one card left, one |
| `look` | `{ "look": 2, "of": "deck", "put": "any to the bottom" }` | Look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order. | first the cards for the bottom, one at a time; if two or more stay, which is on top; only you know them |
| `choose`, `count` | `{ "ready": { "choose": { "type": "figure" } }, "count": { "upTo": 2 } }` | Ready up to 2 figures. | `done` after none or one; after two it ends by itself; with no figure in play, the rest of the card still happens |
| `leaves` | `{ "when": ["enters", "leaves"], "do": [{ "draw": 1 }] }` | When this enters or leaves, draw a card. | both, also when it leaves by being sacrificed |
| costs `discard`, `sacrifice` | `{ "pay": { "discard": 1, "sacrifice": "this" }, "do": [{ "draw": 1 }] }` | Discard a card and sacrifice this: draw a card. | not offered with an empty hand |

- [ ] **Step 1: Write the failing tests:** the blocks with their schemas and examples, and in `battle-choices`:

```ts
it.each([
  [{ of: "you" }, ["Cinder Pup", "Spark Runner"]], [{ name: ["Cinder Pup", "Ash Guard"] }, ["Cinder Pup", "Ash Guard"]], [{ tag: "Canine" }, ["Cinder Pup"]],
  [{ keyword: "swift" }, ["Spark Runner"]], [{ not: { keyword: "swift" } }, ["Cinder Pup", "Ash Guard"]], [{ anyOf: [{ of: "opponent" }, { tag: "Canine" }] }, ["Cinder Pup", "Ash Guard"]],
  [{ cost: { atMost: { count: { of: "you", type: "fighter" } } } }, ["Cinder Pup", "Spark Runner"]], [{ power: 2 }, ["Cinder Pup", "Spark Runner"]], [{ damage: { atLeast: 1 } }, ["Ash Guard"]],
] as [object, string[]][])("the filter %j finds %j", (filter, found) => {
  const rules = withRules({ cards: { "Cinder Pup": { tag: ["Canine"] }, "Wake Up": { type: "trick", cost: {}, defence: 1, do: [{ ready: { each: filter } }] } } });
  const tapped = (card: string, damage = 0) => ({ card, damage, ready: false }), woke = (name: string) => ({ ready: found.includes(name) });
  const start = { you: { hand: ["Wake Up"], table: [tapped("Cinder Pup"), tapped("Spark Runner")] }, opponent: { table: [tapped("Ash Guard", 2)] } };
  expectScenarios(rules, [{ name: "filter", start, moves: ["play Wake Up"], expect: { cards: { "Cinder Pup": woke("Cinder Pup"), "Spark Runner": woke("Spark Runner"), "P2 Ash Guard": woke("Ash Guard") } } }]);
});
it("only the player who looked knows what comes next", () => {
  const g = createBattle(withRules({ cards: { "Look Ahead": { type: "trick", cost: {}, defence: 1, do: [{ look: 2, of: "deck", put: "any to the bottom" }] } } }));
  const looked = ["play Look Ahead", "P1 finds Cinder Pup on top", "P1 finds Ash Guard on top", "choose Cinder Pup", "done"];
  const s = playTexts(g, looked, 1, startPosition(g, { you: { hand: ["Look Ahead"], deck: ["Cinder Pup", "Ash Guard"] } })).state;
  const draws = (viewer: 0 | 1) => [...new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
    playTexts(g, ["end turn", "end turn"], seed, g.determinize!(g.observe!(s, viewer), viewer, makeRng(seed))).log.at(-1)))].sort();
  expect(draws(0)).toEqual(["P1 draws Ash Guard"]);
  expect(draws(1)).toEqual(["P1 draws Ash Guard", "P1 draws Cinder Pup"]);
});
```

- [ ] **Step 2: Run battle-blocks and battle-choices.** Expected: every new example fails.
- [ ] **Step 3: Implement.** A choice inside an effect or a cost is a move of its own (`choose X`, `discard X`, `sacrifice X`), made when the effect happens or the cost is paid. A play is offered only if its whole cost can be paid.
- [ ] **Step 4: Run both, `npm run blocks`, run all, commit** `battle: moving cards and choosing them`.

### Task 16: Offers, answers and other ways to play

**Files:**
- Modify: `blocks/{abilities,effects,changes,conditions}.ts`, `blocks/example.ts`, `engine.ts`, `moves.ts`, `pay.ts`, `values.ts`, `english.ts`, `docs/battle-blocks.md` (generated)
- Test: `test/battle-blocks.test.ts`

**Interfaces — Produces:** the blocks below. `when` takes `if`; `pay` abilities take `timing` and `from`; `happened` takes `since`. Keywords and verbs take parameters, and a cost may be a list of parts. The neutral game gets the keyword `"extra": { "takes": "cost", "alsoPay": "$cost", "optional": true }`.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `may` | `{ "may": [{ "draw": 1 }], "then": [{ "discard": 1 }] }` | You may draw a card. If you do, discard a card. | `no` skips both |
| `pay`, `controllerOf` | `{ "may": [{ "pay": { "coin": 2 } }], "who": { "controllerOf": { "target": { "zone": "stack" } } }, "else": [{ "cancel": "it" }] }` | The player of target card being played may pay 2. If they don't, cancel it. | `yes` keeps the card, `no` cancels it, and who can't pay isn't asked |
| `cancel` | `{ "cancel": { "target": { "zone": "stack", "type": "order" } } }` | Cancel target order being played. | it goes to its owner's discard pile without effect; an ability can't be chosen |
| `copy` | `[{ "damage": 1, "to": { "target": "any" } }, { "may": [{ "pay": { "coin": 1 } }], "then": [{ "copy": "this", "newTargets": true }] }]` | Deal 1 damage to any target. You may pay 1. If you do, copy this and choose new targets. | the copy asks again, can be cancelled, and is never a card in a zone |
| `if` (an effect) | `{ "if": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "then": [{ "draw": 1 }] }` | If you have 2 or more figures, draw a card. | counted when it happens, not when it is played |
| `if` (an amount) | `{ "damage": { "if": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "then": 4, "else": 2 }, "to": { "target": "any" } }` | Deal damage to any target: 4 if you have 2 or more figures, otherwise 2. | both amounts |
| `not` | `{ "if": { "not": { "happened": "enters", "who": "this" } }, "then": [{ "draw": 1 }] }` | If this didn't enter this turn, draw a card. | nothing in the turn it arrives, a card in the next |
| `allOf` | `{ "if": { "allOf": [{ "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, { "you": { "life": { "atMost": 5 } } }] }, "then": [{ "draw": 1 }] }` | If you have 2 or more figures and you have 5 or less life, draw a card. | one of the two isn't enough |
| `alsoPay`, `paid` | `{ "keywords": [{ "extra": { "coin": 1 } }], "abilities": [{ "when": "enters", "if": { "paid": "extra" }, "do": [{ "draw": 1 }] }] }` | Extra 1 (you may also pay 1). When this enters, if extra was paid, draw a card. | `play Example` and `play Example [extra]` are two moves |
| `can` | `{ "give": { "can": "be played" }, "to": "it", "until": "endOfTurn" }` | You can play it until end of turn. | after `top` into exile: `play X [from exile]` for its cost, not next turn |
| `cost` | `{ "while": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "give": { "cost": { "coin": -2 } } }` | While you have 2 or more figures, this costs 2 less. | never below 0, and other kinds are untouched |
| `timing` | `{ "always": true, "give": { "timing": "anytime" } }` | This can be played at any time. | offered as an answer |

- [ ] **Step 1: Write the failing tests:** the blocks with their schemas and examples.
- [ ] **Step 2: Run battle-blocks.** Expected: every new example fails.
- [ ] **Step 3: Implement.** Whether a card may be played, from where and for what is asked in one place, which reads `types`, `timing`, `can` and `cost` changes. An optional extra cost gives a second move, `play X [extra]`.
- [ ] **Step 4: Run battle-blocks, `npm run blocks`, run all, commit** `battle: offers, answers and other ways to play`.

### Task 17: Lands, automatic payment, phases and hand limits

**Files:**
- Modify: `format.ts`, `check.ts`, `blocks/{abilities,effects}.ts`, `compile.ts`, `engine.ts`, `moves.ts`, `pay.ts`, `family.ts` (a note)
- Test: `test/battle-lands.test.ts`, `test/battle-blocks.test.ts`

**Interfaces — Produces:** the blocks below, and these settings, written as in the draft `lands-and-creatures/rules.json`: `emptyAt: "phaseEnds"`, `paying: "automatic"`; types with `perTurn` and `respond: false`; the mulligan that puts cards back and `firstPlayerSkipsDraw`; phases with `respond` and `"combat": true`; `size: { "min" }` and `anyNumberOf`.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `gain`, `whilePaying` | `{ "pay": { "tap": "this" }, "whilePaying": true, "do": [{ "gain": { "coin": 1 } }] }` | Tap this: gain 1 coin. | it pays for a card by itself and is never offered as a move |
| `removeCounters` | `{ "removeCounters": "damage", "count": "all", "from": { "each": { "type": "figure" } } }` | Remove all damage from each figure. | damaged figures of both players are whole again |

- [ ] **Step 1: Write the failing test**

```ts
const DRAFT = "docs/superpowers/plans/2026-12-22-battle-engine-stage-1/lands-and-creatures";
const rules = load(DRAFT, { combat: null, keywords: { soaring: { always: null, give: null } } });       // Task 18 brings combat
it("pays with lands", () => expectScenarios(rules, scenariosOf(DRAFT, "lands.json")));                   // five
it("deals 7, skips the first draw, and takes a card back for each redraw", () => {
  const hand = (texts: (string | RegExp)[], p: 0 | 1) => { const g = createBattle(rules); return cardsIn(g, playTexts(g, texts).state, p, "hand").length; };
  expect(hand(["keep", "keep"], 0)).toBe(7);
  expect(hand(["keep", "keep", "go to combat"], 1)).toBe(8);
  expect(hand(["redraw", "redraw", "keep", /^put back/, /^put back/, "keep"], 0)).toBe(5);
});
```

- [ ] **Step 2: Run battle-lands.** Expected: it fails; `types › land: unknown field "perTurn"` is among the problems.
- [ ] **Step 3: Implement.** Payment first uses what is already there. Then it pays the parts of one kind, then choices such as `"sun/moon"`, then `any`, each from the first card in order of arrival that can give it. A card that can't be paid this way isn't offered. `whilePaying` abilities are never moves of their own. The note: `The tool picks which cards pay; a player could choose.`
- [ ] **Step 4: Run both, `npm run blocks`, run all, commit** `battle: lands, automatic payment and phases`.

### Task 18: Blocking combat, and the second template

**Files:**
- Move: the draft `lands-and-creatures/` to `rulesets/battle/lands-and-creatures/`
- Modify: `format.ts`, `check.ts`, `combat.ts`, `moves.ts`, `blocks/{changes,costs}.ts`, `blocks/example.ts`, `view.ts`, `templates.ts`, `family.ts` (a note), `test/battle-family.test.ts` (two presets)
- Test: `test/battle-{lands,format,english,blocks}.test.ts`

**Interfaces — Produces:** the blocks below, the template's `combat` settings, and the filters `defending` and `defended`. The neutral game gets the keyword `swap`:

```json
{ "takes": "cost", "from": "hand", "timing": "anytime",
  "pay": ["$cost", { "return": { "choose": { "of": "you", "attacking": true, "defended": false } } }],
  "do": [{ "move": "this", "to": "table", "tapped": true, "attacking": "same" }] }
```

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `cannot` | `{ "always": true, "give": { "cannot": { "be defended": { "by": { "power": { "atMost": 1 } } } } } }` | This can't be defended by cards with 1 or less power. | in a game with blockers: of two, only the stronger one is offered |
| cost `return`, `from` | `{ "keywords": [{ "swap": { "coin": 1 } }] }` | Swap 1 (pay 1 and return an undefended attacking figure you have to its owner's hand: put this from your hand onto the table, tapped and attacking). | offered only after blockers were chosen, never for a defended attacker; it hits what the other attacked |

An attack goes: choose attackers → `attacks` → window → choose blockers → window → damage on both sides at once → `hits` → window. A blocked attacker doesn't hit the player, even if its blocker has gone. Its damage goes to its blockers in the order they were chosen: enough to destroy the first, the rest to the next, and what is left to the last.

- [ ] **Step 1: Write the failing tests.** `battle-lands` drops its patch, points to the new folder and runs all 24 scenarios; `checkBattle` finds nothing in the template. Three more wrong rules in `battle-format`, as patches of the template:

```ts
['combat: attackers "together" needs a phase with "combat": true', { turn: [{ phase: "main", act: true }] }],
['combat: defence "block" needs attackers "together" and damage "fight"', { combat: { damage: { style: "difference" } } }],
['combat: defence "add up" needs attackers "one at a time" and damage "difference"', { combat: { defence: { style: "add up", who: null, perAttacker: null, stat: "power", from: ["hand"] } } }],
```

And three sentences in `battle-english`:

```text
Night Moth. Creature, cost 1 moon, 1/1. Soaring (this can't be defended by cards without soaring).
Read the Stars. Ritual, cost 1 moon. Foresee 2 (look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order). Draw a card.
Undo the Knot. Charm, cost 1 any + 1 moon. The player of target card being played may pay 2. If they don't, cancel it.
```

- [ ] **Step 2: Run these files.** Expected: they fail: `combat › attackers: …`.
- [ ] **Step 3: Implement**, and add the template to `TEMPLATES`. The note: `An attacker's damage goes to its blockers in order, enough to destroy the first, then the next; a player could split it.`
- [ ] **Step 4: Measure the template** with `npm run check -- --rules lands-and-creatures --games 1000` and `npm run bench -- --family battle --rules lands-and-creatures --agents ismcts100 --games 10`. Expected: every game finishes and replays the same, and at least 0.25 games/s.
- [ ] **Step 5: Run these files and the conformance tests, run all, commit** `battle: blocking combat and the lands template`.

### Task 19: The two Magic decks

**Files:**
- Create: `rulesets/battle/local-magic/` (ignored by git), `test/battle-local.test.ts`, `results/reference/stage-1/acceptance.md` (ignored)
- Modify: `plan.md`; the engine where a card needs it

**Interfaces — Consumes:** the companion's `magic/` and `checks.md`. **Produces:** `battle-local.test.ts`, which tests every `local-*` folder it finds.

- [ ] **Step 1: Copy `magic/`** to `rulesets/battle/local-magic/`, run `git init` in that folder and commit there. It never gets a remote. Check that the main repository doesn't see it (`git status`).
- [ ] **Step 2: Write the test.** For each of `local-magic` and `local-flesh-and-blood`: no problems and no warnings; every scenario passes; every card and token has at least one scenario whose `card` names it; the conformance checks hold over three random games. A missing folder skips its tests under the name `rulesets/battle/local-magic is missing: real cards are not in git`.
- [ ] **Step 3: Run battle-local.** Expected: it fails and lists 30 cards without a scenario.
- [ ] **Step 4: Write the scenarios** in `scenarios/<card file>.json`, until every line of `checks.md` for these 27 cards and 3 tokens is shown; tick the lines there. Compare each card's sentence (`npm run check -- --rules local-magic --cards 1`) with its printed text. A difference is a mistake in the card file or in the engine. Fix it there with a general test in the main repository, never with code for one card. If a card can't be made to work as printed, give it a `simplified` line and tell the user.
- [ ] **Step 5: Measure**, one after the other:
  - `npm run check -- --rules local-magic --games 1000`: every game finishes and replays the same;
  - `npm run bench -- --family battle --rules local-magic --agents ismcts100 --games 10`: at least 0.25 games/s;
  - `npm run ladder -- --family battle --rules local-magic --agents random,greedy,ismcts100,ismcts400 --games 200 --threads 8`: the lower end of all three intervals above 50%.
- [ ] **Step 6: Write it down:** details in `acceptance.md`, numbers without card names in plan.md. If a number fails, fix that before Task 20.
- [ ] **Step 7: Run all, commit** in both repositories: `battle: tests for local card folders`.
- [ ] **Step 8: Ask the user to play this pair** in the app by clicking. Go on with Task 20 meanwhile, and fix what they find first.

## Part 1c: two Flesh and Blood decks

### Before part 1c

From the review of part 1b (2026-12-23). Read this before Task 20, and again before each task that it names. It replaces "Before part 1b".

1. **One helper for every frame that waits (first of all).** They are walked by hand in `seenStep` (`hidden.ts`), `uncover` (`state.ts`, only `do` steps) and `waitingFrames` (`values.ts`). `later`, `random` and face-down cards (20, 23) add places where frames wait: one that is forgotten is a leak or a wrong card.
2. **One home for "which cards are alike" (20, before cards pay with cards).** Now it is decided in `distinct` and `othersLike` (`values.ts`), `isFirst` and the loop over other zones (`ways.ts`), and `notWaiting` (`moves.ts`). This settles three open cases: like cards are merged as targets though only one of them may be played; playing or discarding by name may pick the copy whose ability waits; an ability from the hand that doesn't move its card shows a second copy.
3. **Ids (20).** A card that comes into play from a zone that everybody sees needs a new id, or waiting effects still mean it. Like cards in a discard pile count as alike though one of them has an ability waiting.
4. **Combat (21).** `Combat.cards`, `isHeld` and "defence from the hand" assume one round with one attacker. A chain needs its own steps and a place for weapons and gear. Decide this in `combat.ts` before writing Task 21's rules.
5. **Still open from "Before part 1b":** 7 (listeners by event, 22), 8 (changes to cards not in play; `endOfTheirNextTurn`, 22), 9 (numbers at the time of an event, 22), 11 (measure the bot steps and the search hint again, 24 and 25) and of 12 that a dead link in place of a `cards/` folder counts as empty. Items 10 and 13 are never done: they are standing rules for every new word. For Task 20, 13 also asks that the warning about a missing `cost` leaves out heroes, gear and weapons.
6. **Places that a new word must reach, besides those of items 10 and 13:** `ways.ts` (how a card may be played), `canBegin` in `offers.ts` with `Block.can` and `Block.reaches` (whether an effect can be done at all), `unused.ts` (settings that change nothing), `crosschecks.ts` (words that don't go together), `phases.ts` (what the box above the board says), and `staysInPhase` in `engine.ts` with `listMoves` in `moves.ts` (who is asked in a phase, and for what).
7. **`paying: "chosen"` (20)** uses the queued `pay` step. Today `paymentOf` settles the payment before any choice is made.
8. **The search for a payment stops after 2,000 attempts** (`pay.ts`). That matters only for cards that give "two of this or one of that": treat alike paying cards as one before a game uses them.
9. **Small, each with its task:**
   - `if` beside `when` that the event itself makes false gets no warning (22).
   - Imagined deals can put an unknown card left of one that was already chosen, and hide a later public "it" (23).
   - An offer to the opponent to "sacrifice this" is never asked, and gets no warning.
   - "Its player", said of cards of both players, asks only the first card's player.
   - In turn 1, a draw that is left out drops the rest of its offer.
   - A damage test inside `not` in a damage rule isn't seen by `"any"`.

### Task 20: Heroes, gear, a reserve, and paying with cards

**Files:**
- Move: the draft `chain-arena/` to `test/fixtures/battle/chain-arena/`
- Modify: `format.ts`, `check.ts`, `blocks/{abilities,conditions,costs,effects,events}.ts`, `compile.ts`, `engine.ts`, `moves.ts`, `pay.ts`, `values.ts`, `view.ts`, `estimate.ts`, `family.ts` (a note)
- Test: `test/battle-chains.test.ts`, `test/battle-blocks.test.ts`

**Interfaces — Produces:** the blocks below. `move` takes `faceDown` and `position`; `draw` takes `{ "upTo" }`; `count` takes `atMost`; `when` takes `of`; filters take `faceDown`; an amount may be a number's name. The settings are written as in the fixture's `rules.json`: numbers `{ "from": "hero" }`; `emptyAt: "turnEnds"`, `paying: "chosen"`; `zones` also with `max`, `playFrom`, `inPlay` and `slots`; types with `startsIn`, `alsoPay`, `by`, `"play": "reaction"` and `"goesTo": "combat"`; an opening hand named by a number; game rules with `from` and `whilePaying`.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `as` | `{ "as": "opponent", "do": [{ "draw": 1 }] }` | The opponent draws a card. | with `eachPlayer`, the active player first |
| `compare` | `{ "if": { "compare": { "life": "you" }, "lessThan": { "life": "opponent" } }, "then": [{ "draw": 1 }] }` | If you have less life than the opponent, draw a card. | not at equal life |
| `this` | `{ "if": { "this": { "health": { "atLeast": 3 } } }, "then": [{ "draw": 1 }] }` | If this has 3 or more health, draw a card. | current health, counters included |
| cost `destroy` | `{ "pay": { "destroy": "this" }, "do": [{ "draw": 1 }] }` | Destroy this: draw a card. | it is gone even if the ability is answered |
| `turnStarts` | `{ "when": "turnStarts", "do": [{ "draw": 1 }] }` | At the start of your turn, draw a card. | not in the opponent's turn |
| `phaseStarts` | `{ "when": "phaseStarts", "of": "main", "do": [{ "draw": 1 }] }` | At the start of your main phase, draw a card. | after the start phase is over |

- [ ] **Step 1: Write the failing test**

```ts
const CHAIN = "test/fixtures/battle/chain-arena", off = { when: null, now: null, if: null, always: null, give: null, do: null };
const calm = { combat: null, keywords: { flowing: off, narrow: off, "wears out": off }, cards: { "Training Blade": { abilities: null } } };   // Task 21 brings combat
it("pays with cards and refills the hand", () => expectScenarios(load(CHAIN, calm), scenariosOf(CHAIN, "paying.json")));                      // seven
it("puts paid cards under the deck in the order they were paid", () => {
  const start = { you: { action: 1, hand: ["Catch Your Breath", "Long Swing", "Sidestep"], deck: [] } };
  const pay = (a: string, b: string) => ({ name: a, start, moves: ["play Catch Your Breath", `pay with ${a}`, `pay with ${b}`, "end turn"], expect: { you: { hand: [a], deck: [b] } } });
  expectScenarios(load(CHAIN, { ...calm, cards: { ...calm.cards, Novice: { handSize: 1 } } }), [pay("Long Swing", "Sidestep"), pay("Sidestep", "Long Swing")]);
});
it("shows a face-down reserve only to its owner", () => {
  const g = createBattle(load(CHAIN, calm)), s = startPosition(g, { you: { hand: ["Long Swing", "Sidestep"] } });
  const asked = playTexts(g, ["end turn"], 1, s).state, put = move(g, asked, "choose Sidestep"), after = g.applyMove(asked, put);
  const reserve = (viewer: 0 | 1) => (g.view!(after, undefined, viewer) as ZonesView).zones.find((z) => z.name === "P1 · Reserve")!.cards;
  expect([reserve(0)[0]!.name, reserve(1)]).toEqual(["Sidestep", [null]]);
  expect([g.logText!(asked, put, 0), g.logText!(asked, put, 1)]).toEqual(["choose Sidestep", "choose a card"]);
});
it("never tells the opponent which card of a known hand went face down", () => {
  const g = createBattle(load(CHAIN, calm)), s = startPosition(g, { you: { hand: ["Quick Jab"], paid: ["Long Swing"], deck: [] } });
  const asked = playTexts(g, ["end turn", "no", "end turn", "no", "end turn"], 1, s).state;           // everyone saw Long Swing go under the deck and come back
  const [a, b] = ["choose Long Swing", "choose Quick Jab"].map((t) => plain(g.observe!(g.applyMove(asked, move(g, asked, t)), 1)));
  expect(a).toBe(b);
});
```

- [ ] **Step 2: Run battle-chains.** Expected: it fails: `players › life: …`.
- [ ] **Step 3: Implement.** With `"paying": "chosen"`, what is already there pays first. Then the player is asked `pay with X`, card by card and in any order, only while something is unpaid; cards that would make the rest unpayable aren't offered. A card can't pay for itself. What is left over stays until the turn ends. The hero is drawn as the player's card. In the estimate, cards in a zone with `playFrom` count like the hand. `compare` also takes `"turn"` and `"amount"` (of the event that set the ability off). The note: `Cards used to pay go under the deck in the order they were paid; a player could choose the order.`
- [ ] **Step 4: Run both, `npm run blocks`, run all, commit** `battle: heroes, gear and paying with cards`.

### Task 21: Chains of attacks, weapons and reactions

**Files:**
- Modify: `format.ts`, `check.ts`, `combat.ts`, `moves.ts`, `engine.ts`, `blocks/{effects,events}.ts`, `view.ts`
- Test: `test/battle-chains.test.ts`, `test/battle-format.test.ts`, `test/battle-blocks.test.ts`

**Interfaces — Produces:** the blocks below. `when` takes `now`; `pay` abilities take `limit` and `if`; `cannot` takes `{ "be defended": { "from", "moreThan" } }`; in a filter, `attacking` and `defending` also take `"this"` or a filter for the card on the other side. `combat` takes `reactions` and `usedCards`, and defence from gear.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `attack` | `{ "pay": { "coin": 1 }, "timing": "main", "limit": "oncePerTurn", "do": [{ "attack": "this" }] }` | Once a turn, pay 1: attack with this. | once a turn; the card is back in its zone after the attack |
| `defends` | `{ "when": "defends", "do": [{ "draw": 1 }] }` | When this defends, draw a card. | happens before reactions can be played |
| `resolved`, `now` | `{ "when": "resolved", "now": true, "do": [{ "draw": 1 }] }` | After this has happened, draw a card (this can't be answered). | an attack: after its damage; another card: after its effect |
| `combatEnds` | `{ "when": "combatEnds", "do": [{ "draw": 1 }] }` | When combat ends, draw a card. | once, after the last attack |
| `addCounters` | `{ "addCounters": "-1 defence", "to": "this" }` | Put a −1 defence counter on this. | `"count": "defence"` puts as many as it has defence |

An attack goes: play it → window → it lies in `combat` → `attacks` → window → defend → `defends` → window → reactions → damage → `hits` → `resolved` → window. Then the attacker attacks again, with cards or weapons only, or chooses `stop attacking`, which the other player may still answer; without a possible attack, combat ends by itself. Then `combatEnds` happens, cards in `combat` go to the discard pile, and weapons and gear go back to their zone. In the reaction window the attacker plays reactions `by` the attacker, the defender those `by` the defender; one that goes to `combat` adds its defence. A card with defence 0 may defend, one without that number may not. Gear defends once until combat ends.

- [ ] **Step 1: Write the failing tests.** `battle-chains` drops the patch and runs all 17 scenarios; `checkBattle` finds nothing in the fixture. One more wrong rule, as a patch of the fixture: `['combat: reactions need "responses": true', { responses: null }]`.
- [ ] **Step 2: Run the three files.** Expected: they fail: `combat › reactions: …`.
- [ ] **Step 3: Implement** the steps above in `combat.ts`.
- [ ] **Step 4: Run the three files, `npm run blocks`, run all, commit** `battle: chains of attacks and reactions`.

### Task 22: Lasting changes, and cards with versions

**Files:**
- Modify: `blocks/{abilities,changes,conditions,effects,events,picks}.ts`, `compile.ts`, `values.ts`, `moves.ts`, `check.ts`, `english.ts`, `docs/battle-blocks.md` (generated)
- Test: `test/battle-blocks.test.ts`, `test/battle-chains.test.ts`

**Interfaces — Produces:** the blocks below. `when` takes `who`, `during` and `phase`; `happened` takes `to`; `discard` takes `who`; filters take `timing` and `printed`. Cards take `versions`: `{ "red": { "power": 7 }, "blue": { "power": 5 } }` makes the two cards `X (red)` and `X (blue)`. `deckRules` takes `"tagsMatch": "hero"`: a card with tags needs one of the hero's or the tag `Generic`.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `abilities` | `{ "give": { "power": 4, "abilities": [{ "when": "hits", "do": [{ "discard": 1, "who": "opponent" }] }] }, "to": { "target": { "attacking": true } }, "until": "endOfTurn" }` | Target attacking card gets +4 power and "When this hits, the opponent discards a card." until end of turn. | the opponent chooses the card |
| `loses` | `{ "give": { "loses": "abilities" }, "to": { "each": { "of": "opponent", "type": "figure" } }, "until": "endOfTheirNextTurn" }` | The opponent's figures lose their abilities until the end of their next turn. | keywords too; numbers stay; they come back |
| `set` | `{ "give": { "power": { "set": 1 } }, "to": { "target": { "type": "figure" } }, "until": "endOfTurn" }` | Target figure has 1 power until end of turn. | counters and bonuses still add to it |
| `during`, `phase`, `printed` | `{ "give": { "cannot": "be played" }, "to": { "each": { "of": "opponent", "type": "figure", "zone": "any", "printed": { "power": { "atMost": 3 } } } }, "during": "theirNextTurn", "phase": "main" }` | During the main phase of their next turn, the opponent's figures with 3 or less printed power can't be played. | also for a card drawn later; `"cannot": "gain power"` makes bonuses add nothing |
| `discarded` | `{ "when": "discarded", "who": { "of": "you" }, "limit": "firstEachTurn", "do": [{ "gainLife": 1 }] }` | The first time you discard a card each turn, gain 1 life. | not the second, and not the opponent's |
| `played` | `{ "when": "played", "do": [{ "draw": 1 }] }` | When this is played, draw a card. | also if it is cancelled afterwards |
| `next` | `{ "give": { "power": 2 }, "to": { "next": { "of": "you", "attacking": true } }, "until": "endOfTurn" }` | The next card you attack with this turn gets +2 power. | the first one only; it ends with the turn |
| `playOnlyIf`, `moved` | `{ "playOnlyIf": { "happened": "moved", "who": { "of": "you", "power": { "atLeast": 3 } }, "to": "discard" } }` | Play this only if a card of yours with 3 or more power went to the discard pile this turn. | not offered before |

- [ ] **Step 1: Write the failing tests:** the blocks with their schemas and examples, and in `battle-chains`:

```ts
it("knows versions of a card and the hero's tags", () => {
  const c = checkBattle(mergePatch(raw(CHAIN), {
    deckRules: { tagsMatch: "hero" }, cards: { Novice: { tag: ["Student"] }, "Long Swing": { tag: ["Master"], power: null, versions: { heavy: { power: 6 }, light: { power: 4 } } } },
    decks: { "Lesson One": { cards: { "Long Swing": null, "Long Swing (heavy)": 4 } }, "Lesson Two": { cards: { "Long Swing": null, "Long Swing (light)": 4 } } },
  }));
  expect(c.problems).toEqual([]);
  expect(readCard(c.battle!, "Long Swing (heavy)")).toBe("Long Swing (heavy). Strike, Master, cost 2 effort, power 6, defence 2, worth 1.");
  expect(c.warnings.map(issueText)).toContain('decks › Lesson One: "Long Swing (heavy)" shares no tag with Novice');
});
```

- [ ] **Step 2: Run both.** Expected: every new example fails.
- [ ] **Step 3: Implement.** An ability that a card lost doesn't work, but numbers and later `give` effects still do.
- [ ] **Step 4: Run both, `npm run blocks`, run all, commit** `battle: lasting changes and card versions`.

### Task 23: Random, hidden and delayed effects

**Files:**
- Modify: `blocks/{conditions,effects,events,picks}.ts`, `blocks/example.ts`, `engine.ts`, `hidden.ts`, `moves.ts`, `english.ts`, `docs/battle-blocks.md` (generated)
- Test: `test/battle-blocks.test.ts`, `test/battle-chains.test.ts`

**Interfaces — Produces:** the blocks below. `discard` takes `random` and a pick; `paid` takes `since`; `of` on a `won` ability names the verb that made the contest; `"it"` can be an amount. The neutral game gets the fixture's zone `reserve`.

| Words | Example | Reads as | Its scenarios show |
|---|---|---|---|
| `random`, `it` | `[{ "discard": 1, "random": true }, { "if": { "it": { "power": { "atLeast": 3 } } }, "then": [{ "draw": 1 }] }]` | Discard a random card. If it has 3 or more power, draw a card. | a chance step with its own stream; with an empty hand neither happens |
| `chooseOne` | `{ "chooseOne": [[{ "draw": 1 }], [{ "gainLife": 3 }]] }` | Choose one: draw a card; or gain 3 life. | chosen as it is played: `play Example [option 2]`; an option without a legal target isn't offered |
| `contest` | `{ "contest": { "top": 1, "of": "deck" }, "by": "power", "winner": [{ "draw": 1 }] }` | Both players show the top card of their deck; whoever shows more power draws a card. | a tie has no winner; both cards stay on top and both players know them |
| `won` | `{ "when": "won", "do": [{ "gainLife": 1 }] }` | When you win a contest with this, gain 1 life. | only for the card that was shown |
| `flip` | `{ "flip": { "choose": { "of": "you", "zone": "reserve", "faceDown": true } }, "to": "face up" }` | Turn a face-down card in your reserve face up. | from then on the opponent sees it |
| `later` | `{ "later": "phaseStarts", "of": "end", "do": [{ "draw": 1 }] }` | At the start of the end phase, draw a card. | `it` still means the card it meant before |
| `reveal` | `{ "reveal": { "choose": { "of": "you", "zone": "hand", "type": "order" } } }` | Show an order from your hand. | the opponent knows that card from then on |
| `roll` | `[{ "roll": 6 }, { "gainLife": "it" }]` | Roll a die with 6 sides. Gain that much life. | `P1 rolls 4` gives 4 |

- [ ] **Step 1: Write the failing tests:** the blocks with their schemas and examples, and in `battle-chains`: `soak(createBattle(load(CHAIN)), { games: 50, seed: 1 }).problems` is empty.
- [ ] **Step 2: Run both.** Expected: every new example fails.
- [ ] **Step 3: Implement.** Rolls and random picks are chance steps with their own streams.
- [ ] **Step 4: Run both, `npm run blocks`, run all, commit** `battle: the blocks of stage 1 are complete`.

### Task 24: The two Flesh and Blood decks

**Files:**
- Create: `rulesets/battle/local-flesh-and-blood/` (ignored by git)
- Modify: `results/reference/stage-1/acceptance.md`, `plan.md`; the engine where a card needs it

- [ ] **Step 1: Copy `flesh-and-blood/`** and give it its own local repository, as in Task 19.
- [ ] **Step 2: Run battle-local.** Expected: it fails and lists 42 cards without a scenario.
- [ ] **Step 3: Write the scenarios** for the 38 cards and 4 tokens as in Task 19, step 4. Use the rulebook's own examples where `checks.md` names a rule, with the rule number in `note`.
- [ ] **Step 4: Measure** as in Task 19, step 5, with `local-flesh-and-blood`. The same three limits hold.
- [ ] **Step 5: Write it down, run all, commit** in both repositories. Ask the user to play this pair.

### Task 25: Acceptance and the decision

**Files:**
- Modify: `plan.md`, `CLAUDE.md`, `docs/designing-a-card-battle.md`

- [ ] **Step 1: Repeat all measurements on the final engine**, one after the other, for Ember Arena, the Magic pair and the Flesh and Blood pair: 1,000 random games, all scenarios, ismcts100 speed on one thread, and the ladder with 200 games a rung.
- [ ] **Step 2: Write the stage report** in plan.md: a table with the five criteria for the three games; every card with a `simplified` line, counted without names; blocks added, changed or dropped compared with the design; what the user found when playing; and what would make stage 2 harder than planned.
- [ ] **Step 3: Run all, commit** `M3r: stage 1 acceptance`.
- [ ] **Step 4: Ask the user to go on or stop.** Going on means stage 2: today's `duel` as settings files. Stopping means one engine per game, or going back to `duel`; the card files, scenarios and real results stay useful. Give a recommendation with its reason, and wait.
