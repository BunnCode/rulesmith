# One engine for card battles, driven by settings files

*Design, approved by the user on 2026-12-22. Nothing in it is built yet. The user chose the approach (one engine, settings files); the other choices were proposed here and approved with the design. The main ones are listed under [Calls to check](#calls-to-check). Background: milestone M3r in [plan.md](../../../plan.md).*

## In short

One engine plays two-player card battles, and files that a person can edit decide what kind of battle it is. A game is a folder: one rules file, plus files for cards and decks. Magic, Flesh and Blood and today's `duel` become three such folders. A designer's own game is another.

- **Cards and rules use one list of about 90 building blocks**, such as "draw", "when this hits" and "until end of turn". The tool reads every card back as an English sentence, so designers can see whether they wrote what they meant.
- **No card and no game gets its own code.** A card that doesn't fit leads to a general block that every game can use.
- **What the tool can do today works for all of these games**: self-play, deck matchups, ban tests, experiments, replays, and playing against a bot. Some of it follows in stage 2.
- **So far this is tested on paper only.** 128 real cards, the rules of both games and all of today's `duel` can be written this way. Stage 1 finds out whether an engine plays them correctly and fast enough, and ends with a decision to go on or stop.
- **One limit remains.** A truly new kind of mechanic needs a programmer to add a block, once.

## Why

The tool is meant for people who design their own game in it, "without relying on additional ai generation" (the user, 2026-12-22). So rules must be settings that people can change, not code that someone writes for them.

The real games come first because nothing has shown yet that the tool's numbers match what happens when people play. If they run on the same engine as a designer's own game, that check counts for the designer's game too.

## Goals

1. Magic and Flesh and Blood (two decks each at first) and today's `duel` run from settings files alone.
2. A person can design a card battle by filling in forms or editing files, without code or AI, as long as the blocks cover it.
3. Every measurement the tool has works for every such game.
4. The tool's predictions can be compared with real results, starting with Silver Age (stage 3).

**Not part of this:** all of Magic or Flesh and Blood, more than two players, online play, card images, AI features, stronger bots in general, and other kinds of games (chess-likes, races, lines and tricks keep their own engines).

**Constraints.** The project's architecture rules hold: engine code runs in the browser, all randomness is seeded, positions never change in place, bots never see hidden cards, and Zod schemas are the only source of truth. No new libraries. Everything runs on this PC, where 8 workers are as fast as 23. Real cards [stay on this PC](#real-cards-stay-on-this-pc) too.

**It has failed, even if it runs, when:**
- only a programmer can edit the files. The yardstick: a simple game's rules fit on one page, and a typical card takes three to six lines;
- a card or a game needs its own code;
- a card works differently from its printed version and the report doesn't say so;
- comparing eight decks takes days instead of a night;
- blocks are added that no card needs yet.

## Designing a game

In this part, "you" is the person designing a game. The example, Ember Arena, is made up: you get one more energy each turn, attack with one fighter at a time, and defend by throwing cards from your hand in the way.

### The files

```
rulesets/battle/ember-arena/
  rules.json               how the game works
  cards/fighters.json      cards, in as many files as you like
  cards/tricks.json
  decks/quick-sparks.json  one file per deck
  decks/slow-burn.json
  scenarios/swift.json     optional: small tests of your own rules
```

The complete rules file:

```json
{
  "format": 1,
  "name": "Ember Arena",
  "note": "A small example: attack one fighter at a time, defend with cards from your hand.",
  "players": { "life": 20 },
  "resources": {
    "kinds": ["energy"],
    "income": { "energy": { "first": 1, "growsBy": 1, "max": 8 } },
    "emptyAt": "yourTurnStarts"
  },
  "types": {
    "fighter": { "play": "main", "goesTo": "table", "stats": ["power", "health"] },
    "trick": { "play": "anytime", "goesTo": "discard", "stats": ["defence"] }
  },
  "setup": { "openingHand": 5, "mulligan": "redraw once", "secondPlayerExtraCards": 1 },
  "turn": [
    { "phase": "start", "do": [{ "ready": { "each": { "of": "you" } } }, { "draw": 1 }] },
    { "phase": "main", "act": true, "combat": "any time" },
    { "phase": "end" }
  ],
  "responses": true,
  "combat": {
    "attackers": "one at a time",
    "who": { "type": "fighter", "ready": true, "here": "since your turn began" },
    "tapToAttack": true,
    "canAttack": ["opponent", { "type": "fighter" }],
    "defence": { "style": "add up", "stat": "defence", "from": ["hand"] },
    "damage": { "style": "difference", "power": "power" }
  },
  "keywords": {
    "swift": { "when": "attacks", "limit": "firstEachTurn", "do": [{ "ready": "this" }] }
  },
  "gameRules": [
    { "asSoonAs": { "each": { "type": "fighter", "damage": { "atLeast": "health" } } }, "do": [{ "destroy": "it" }] }
  ],
  "loses": [{ "you": { "life": { "atMost": 0 } } }, { "happened": "emptyDraw", "who": "you" }],
  "maxTurns": 50,
  "deckRules": { "size": 30, "copies": 3 },
  "seats": ["Quick Sparks", "Slow Burn"]
}
```

Two of its cards:

```json
{
  "Spark Runner": {
    "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2,
    "keywords": ["swift"],
    "abilities": [{ "when": "hits", "do": [{ "draw": 1 }] }]
  },
  "Smoke Screen": {
    "type": "trick", "cost": { "energy": 1 }, "defence": 3,
    "do": [{ "give": { "power": -2 }, "to": { "target": { "attacking": true } }, "until": "endOfTurn" }]
  }
}
```

The tool reads them back as:

> **Spark Runner.** Fighter, cost 2, 2/2. Swift *(the first time this attacks each turn, ready it)*. When this hits, draw a card.
>
> **Smoke Screen.** Trick, cost 1, defence 3. Target attacking card gets −2 power until end of turn.

The files are plain JSON. A `$schema` line gives autocomplete and warnings in VS Code, as it does for briefs today; the tool's own check also knows the words your game defines. Any object can carry a `note`, because JSON has no comments. `format` is the version of the file format: after stage 1, a change to the format comes with an automatic conversion, so your files keep working.

### What you do

1. **Copy a template.** Three come with the tool: one attack at a time (Ember Arena), lands and creatures, and a simple duel. A copy stands alone, so later changes to the template don't touch it.
2. **Change the rules**, in forms or in the file. Problems are listed with their place and a suggestion: `cards/fighters.json › Spark Runner › ability 1: unknown event "hit". Did you mean "hits"?`
3. **Write cards** and read them back as sentences.
4. **Add your own words.** "Swift" isn't built in: the rules file defines it, with the same blocks as the cards.
5. **Build decks.** The tool warns when a deck breaks your own deck rules, but still lets you play it.
6. **Play** against a bot in the app.
7. **Measure**: Quick check, deck matchups, ban tests and experiments, as today. Any number in the files can be varied, for example Spark Runner's power at 1, 2 and 3.

### When the blocks aren't enough

The tool names the word it doesn't know, and a help page lists every block with an example. Often a combination of blocks does the job. If none does, the mechanic needs a new block, and that takes a programmer. How often that happens: about one in ten other Pauper cards still needed one after 100 blocks (counted by the type names in Forge's card files).

### The screen

Stage 1 uses the Rulesets page that exists: the rules as forms, the cards as text, and the sentence beside each card. Stage 4 adds a card builder, after the user has agreed on mock-ups. A first idea of it:

```
Ember Arena › Cards › Spark Runner                                [ Save ]  [ Play ]
┌───────────────────────────────────────┬──────────────────────────────────────────┐
│ Type   [fighter ▾]    Cost [2] energy │ Reads as                                 │
│ Power  [2]            Health [2]      │ Spark Runner. Fighter, cost 2, 2/2.      │
│ Keywords  (swift ×)  [+ add]          │ Swift (the first time this attacks each  │
│                                       │ turn, ready it). When this hits, draw a  │
│ Ability 1                             │ card.                                    │
│   When  [this hits ▾]                 │                                          │
│   Do    [draw ▾]  [1] card            │ No problems                              │
│         [+ another effect]            │ In decks: Quick Sparks (3)               │
│ [+ add an ability]                    │                                          │
└───────────────────────────────────────┴──────────────────────────────────────────┘
```

## What the settings control

| Section | Decides | Magic | Flesh and Blood | Today's `duel` (`blockade`) |
|---|---|---|---|---|
| `players` | life, hand limit | 20 life | life and hand size come from the hero | 20 life, at most 10 cards in hand |
| `resources` | kinds, income, when unspent ones vanish, who picks the payment | five colours from lands; gone after each phase; paid automatically | energy from cards the player chooses to pitch; one action point a turn | energy from resource cards; paid automatically |
| `zones` | extra places for cards, who sees them, how many fit | exile | payment, a one-card reserve, gear slots | a resource row |
| `types` | when each type can be played (`main`: on your own turn with nothing waiting; `anytime`: also as an answer), extra costs, where it goes, its numbers | one land a turn; instants at any time | attacks; reactions for the attacker or the defender only | units, spells, resources |
| `setup` | opening hand, redraws, compensation for going second | 7 cards; redraw and put cards back; first player skips a draw | as many cards as the hero's hand size; no redraw | 4 cards; one free redraw; first player skips a draw, second gets 1 extra card |
| `turn` | the phases, what happens in each, and where players may act, attack or answer | 8 phases | 3 phases; refill the hand at the end | 3 phases |
| `responses` | whether players can answer each other | yes | yes | no |
| `combat` | who attacks, what they may attack, how defence and damage work | all together; any number of blockers; both sides take damage | one at a time; defence adds up; reactions; the difference is dealt | all together; one blocker each; both sides take damage |
| `gameRules` | rules that always apply | a creature dies when its damage reaches its toughness | cards can be pitched to pay | drawing from an empty deck costs 1 life, then 2, 3… |
| `loses`, `maxTurns` | how the game ends | no life left, or drawing from an empty deck | no life left | no life left |
| `keywords`, `verbs`, `counters` | the game's own words | flying, haste, scry… | go again, dominate, intimidate… | guard, shield, lethal… |
| `deckRules` | deck size and copies | 60 or more, 4 copies | exactly 40, 2 copies | none |

The combat settings cover the five systems we know we need: Magic's, Flesh and Blood's, and the duel's three (`targets`, `blocks`, `lanes`). They do it with a few choices that combine: attackers together or one at a time; attacking the opponent, a unit or whatever is across; defending with nothing, with blockers or with cards that add up; damage to both sides or only the difference. Settings that can't work together are an error with a clear message.

For the two real games, the official rulebooks are the reference, as they stood when the decklists were played (July and December 2026). Where the two games agree, that is how the engine works. Where they differ, the difference becomes a setting.

Names of settings and blocks may still change during stage 1, when they are used for real. The sections above and the idea of one shared list of blocks are the design.

## The building blocks

An ability takes one of five forms. Keywords, turn phases and game rules use the same forms, so there is only one language to learn.

| Form | Reads as | Example |
|---|---|---|
| `when … do` | When this happens, do that | `{ "when": "hits", "do": [{ "draw": 1 }] }` |
| `pay … do` | Pay this to do that | `{ "pay": { "energy": 1, "tap": "this" }, "do": [{ "damage": 1, "to": { "target": "any" } }] }` |
| `while` or `always … give` | As long as this is true, that is different | `{ "while": { "count": { "of": "you", "type": "fighter" }, "atLeast": 3 }, "give": { "power": 1 } }` |
| `instead` | If this would happen, that happens instead | `{ "instead": "damaged", "who": "this", "once": true, "reduceBy": "all" }` |
| `asSoonAs … do` | As soon as this is true, do that | the last game rule of Ember Arena |

The [appendix](#appendix-every-block) lists all 94 blocks. Three ideas keep the list short:

- **One list of events, used four ways:** `when` it happens, whether it `happened` this turn, `later` when it happens, and `instead` of it.
- **One block for every change:** `give`. It covers numbers, keywords, abilities, costs, and what a card can or cannot do, for a while or for as long as an ability lasts.
- **Each game defines its own words from the blocks:** keywords ("swift") and verbs ("scry 2"). The eight real decks use 29 such words, and none needs code.

What was tried on paper, with a script that checks every word against the list:

| Written by hand | Result |
|---|---|
| 128 different cards from eight real decks (49 Magic, 79 Flesh and Blood) | all could be written, with 89 blocks; 36 of them serve both games |
| Does the list stop growing? | the first four decks need 71 blocks; the next four add 5, 7, 5 and 1 |
| The rules of both games and of Ember Arena | 3 more blocks |
| Today's `duel`: all 38 cards and 5 presets | 2 more blocks, 94 in all |
| Length | 148 characters of ability text per card on average |

This shows that the words suffice. It doesn't show that an engine plays them correctly.

## How the engine plays

These rules hold for every game. They are built into the engine, not settings.

1. **One queue.** Everything automatic waits in one queue, as in today's `duel`. Its head decides who acts next: chance, a player or nobody.
2. **Answers.** With `responses` on, played cards and abilities wait on a stack. The players get a chance to answer in turn, the active player first, until both pass; then the top one happens. A window in which a player could only pass is skipped. With `responses` off, everything happens at once.
3. **Triggers.** When several abilities trigger at once, they are lined up with the active player's first, then the other player's, each in the order the cards came into play. They go on the stack in that order, so the last one happens first, as in Magic. With `responses` off they simply happen in that order. `"now": true` marks an ability that happens at once and can't be answered.
4. **Standing checks** (`asSoonAs`, `loses`) run after every step, before anyone acts. If both players lose at the same moment, the game is a draw.
5. **Combat** always has the same steps: attack, defend, damage, with a chance to answer after each. Reactions, in games that have them, come between defending and damage. With attacks one at a time the steps repeat until the attacker stops, and only then is combat over.
6. **Ongoing changes** apply in one fixed order: types, then abilities and keywords, then numbers that are set, then numbers that are added, counters included. Both rulebooks use this order.
7. **Targets** are chosen when a card is played and checked again when it happens. If none is left, nothing happens.
8. **Damage stays on a card like a counter.** Healing, and damage that wears off at the end of a turn, are then ordinary effects.
9. **Hidden cards.** The unknown part of a deck has no order, and every draw is a chance step. Cards put on the top or bottom on purpose keep their place. The engine tracks which players know each card, and a bot gets only what its player knows.
10. **Luck** keeps today's streams: a seed fixes each player's draws and rolls, so two games on one seed compare fairly.
11. **No endless games.** A limit on steps per turn stops loops, and `maxTurns` stops long games. Both end as a draw, and the report counts them.
12. **Compiled once.** Settings are translated when a game is loaded; nothing reads JSON while playing.

## What is simplified at first

Every run report lists these, so nobody mistakes them for the real rules:

- The engine picks which lands pay. The player still chooses which cards to pitch.
- Simultaneous triggers follow the fixed order above, where real players may choose.
- An attacker's damage is split over several blockers automatically: enough to kill the first, then the next.
- Pitched cards go under the deck in the order they were paid. Real players choose that order.
- Bots know both decklists, though not which cards are hidden, as in today's `duel`.
- Each deck is one fixed list: no sideboards, and no swapping gear or cards for a particular opponent.
- Any card that differs from its printed version carries a `simplified` line that says how.

## What changes in the rest of the tool

The new engine is a new family, `battle`, next to the five existing ones, and it meets the same contract (`Game` and `Family`). That is why bots, sweeps, matchups, replays and Play work without a rewrite. What does need work:

| Today | Needed | Stage |
|---|---|---|
| A ruleset is one file | A folder is merged into one ruleset when loaded. Single files stay valid. Commands accept a folder too. Saving in the app rewrites only the file that changed, always in the same layout | 1 |
| Forms show nested choices as raw JSON | Forms for the rules file, text plus sentence for cards | 1 |
| Card names allow letters, digits, spaces, `'` and `-` | Commas, slashes and accents too, with move texts that stay unambiguous | 1 |
| Every game stops after 1,000 steps | A limit per family, because answer windows and single draws add steps | 1 |
| Reports count game length in steps | Card battles also report turns, which mean something to a designer | 1 |
| Experiments name a built-in preset or contain the whole ruleset | They can name a saved game. The run file still stores the full ruleset, so a run can be replayed after the files change | 2 |
| An experiment can't change one number inside a list | It can change any number by its place in the files | 2 |
| The ban test, card impact and the rule profile for card games belong to `duel` | They work for `battle` too | 2 |

Templates are ordinary game folders in the repo. They are also the family's built-in presets, so the existing conformance tests run on them. The editor support, the forms and the help page are generated from the schemas.

## Bots and speed

**Bots.** The search bot (ISMCTS) plays every game through the existing contract, with no tricks for a particular game. When it stops searching it needs an estimate of who is ahead. That estimate is general and built from the rules file: life, cards in hand and reserve, resources, the power and health in play, and gear.

From stage 3 a second kind of bot plays too: one that plans its whole turn and uses no random playouts. In the strategic review, two strengths of the search bot agreed within 5 points on all six decks, yet a different kind of bot scored two of those decks about 10 points differently. That bot depends on the duel's internals, so it is rewritten to work with any game.

**Speed.** Answer windows add decisions, so this engine will be slower than today's `duel` (4.6 games a second on one thread with ismcts100). The minimum, measured at every step of stage 1:

| Game | Minimum on one thread, ismcts100 | What that gives with 8 workers |
|---|---|---|
| The two real games | 0.25 games a second | eight decks compared (28 matchups, 200 games each) in about 2.4 hours; about 10 hours at ismcts400 |
| Ember Arena | 1 game a second | a Quick check with the duel's settings (100 games at each of two strengths, 60 skill games) in about 4 minutes, plus any re-tests |

If a game is slower than this, no more cards are added until it is fixed.

## How we know it plays correctly

- **Every block** is defined in one place, together with its description, its English sentence, and an example that is also its test.
- **Every real card** has at least one scenario: a position, some moves and what must be true afterwards. They come from the rulebooks' own examples where possible (Flesh and Blood's has 237).
- **Designers can write scenarios too**, for example:

  ```json
  {
    "name": "Swift lets a fighter attack twice",
    "start": { "you": { "table": ["Spark Runner"] }, "opponent": { "life": 20, "hand": [] } },
    "moves": ["attack with Spark Runner", "attack with Spark Runner"],
    "expect": { "opponent": { "life": 16 }, "you": { "hand": 2 } }
  }
  ```
- **Random games** must all end and replay to the same result. Those tests are new. Tests that no player is shown a hidden card, that every move can be clicked and that move texts are unique already run on every preset, so they cover the templates too.
- **Today's `duel` is the strictest test.** In stage 2 the old engine and the new settings file play the same random games side by side. The legal moves and the position must match at every step, and the duel's own rule tests must pass on the settings version. One deliberate difference shows in none of the presets: when temporary health ends, damage stays, as in Magic.
- **An architecture test** checks that no card or game name appears in the engine's code.

## Real cards stay on this PC

Real cards live in `rulesets/battle/local-magic/` and `rulesets/battle/local-flesh-and-blood/`, which git ignores. Decklists and results stay in `results/reference/`, also ignored. Tests that need them are skipped, with a message, when the folders are missing. The app shows our generated sentences, never printed card text or art. Templates that ship with the tool use original cards only.

The project's content rule in CLAUDE.md forbids commercial games. This exception was added on 2026-12-22, with the approval of this design:

> **Exception: local test data.** Real cards, decklists and results may be used on this PC to check the tool against reality. They live only in git-ignored folders (`rulesets/battle/local-*/`, `results/`). Never commit, publish or ship them, never save a run with them as a baseline, and never put printed card text or art in the app. Committed rulesets stay generic and original.

Ignored files have no history and no backup. So each `local-` folder gets its own git repository on this PC, with no remote.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **One engine with settings files** (chosen by the user, 2026-12-22) | A designer's own game runs on the engine that the real games have tested. One place to fix mistakes | The format must fit two very different games, so the hardest design work comes first |
| One engine per game | Each engine is simpler, and the first game plays sooner | Two engines to keep correct, and neither helps a designer's own game |
| A scripting language for cards | Can express anything | Designers would have to program. Scripts are hard to check, to show as forms and to read back as sentences |
| Existing engines (Forge for Magic, Talishar for Flesh and Blood) | Most cards already work | Their rules can't be changed through settings, and they would test their bots, not ours |

## Stages

Each stage gets its own plan. Approving this design starts the plan for stage 1 only.

| Stage | What the user gets | Done when |
|---|---|---|
| **1a. The example game** | Ember Arena with about a dozen cards: load, check, read back, play in the app, Quick check. A generated list of every block, with examples | The user has changed a rule and written a card in the files without help. If the format feels wrong, this is the cheapest moment to change it |
| **1b. Magic, two decks** | Red Deck Wins against Mono Blue Faeries (27 cards): lands, blockers, answers. Also the lands-and-creatures template | See below |
| **1c. Flesh and Blood, two decks** | Bravo against Kayo (38 cards): pitching, chains of attacks, gear | See below, then **go on or stop** |
| **2. Today's `duel` as settings** | All five presets as settings files, one of them the simple-duel template; ban test, card impact, rule profile and experiments for `battle` | Side-by-side games match exactly, and `duel-compensation` agrees within its confidence intervals. Then the user decides whether the old `duel` code goes, knowing how much slower the settings version runs. Without the old code, old duel runs can still be read but not replayed |
| **3. First check against reality** | Eight Silver Age decks (142 card names) compared with 1,201 real games | The result is reported against the pass marks below, whatever it is |
| **4. The workshop** | The card builder, a searchable help page in the app, clearer messages | The user designs a small game from a template, plays it and runs a Quick check, without code or AI |
| **5. More decks** | Silver Age to 20 decks, then Pauper towards 20 | Only if stage 3 shows it is worth it |

**Stage 1 is done** when all of this holds for Ember Arena, the Magic pair and the Flesh and Blood pair:
- 1,000 random games finish without an error and replay to the same result;
- every one of the 65 real cards, and every token they make, has a passing scenario;
- the user can play them in the app by clicking;
- the speed minimum holds;
- stronger bots win: ismcts400 beats ismcts100, which beats greedy, which beats random, each with 95% confidence.

**Going on or stopping is the user's decision**, with these results in hand. Stopping would mean one engine per game after all, or going back to today's `duel`. The card data, the scenarios and the collected real results stay useful either way. The 65 cards don't start from zero either: the paper test already has their abilities written down.

**Why the reality check (3) comes before the workshop (4).** Eight decks settle the format before screens are built on it, and they show whether the tool's advice is worth building screens for. The order can be swapped: files and forms work from stage 1, so the workshop doesn't depend on stage 3.

**Pass marks for stage 3, fixed now, before any bot plays.** Each bot plays 200 games per matchup, the search bot at ismcts400.
1. The correlation between predicted and real win rates over the 28 matchups is higher than in 95% of random shufflings of the deck names.
2. In at least 9 of the 11 matchups that are clearly lopsided in reality, the predicted favourite is the real one. Guessing gets there 3% of the time.
3. Both kinds of bot pass marks 1 and 2. If only one does, the result is "unclear", not a pass.

The report also shows two things that aren't pass marks. One is what a simple race predicts, in which each deck plays against an opponent who does nothing: if that does as well as the bots, the bots add nothing. The other is whether the tool flags the two decks that real games put outside its 40–60% band: Zane (63% against the other seven) and Bravo (33%).

Eight decks can't settle it alone. If the bots' true agreement with reality is good (a correlation of 0.7), they pass mark 1 in 84% of tries; if it is middling (0.5), in 51%. With 20 decks those become 100% and 95%. So after a miss on eight decks we first look at which matchups are wrong and why (the bots, a simplified card, the lists), before calling it a failure.

## Left to the builder

- Code structure inside `src/games/battle/`, and the exact names of settings and fields, as long as the shape above holds.
- How a play with several choices (targets, modes, payment) is split into steps for the bots.
- How card names are written in move texts.
- How templates are bundled for the browser.
- The weights of the estimate, and how the whole-turn bot searches.
- The format of scenario files, and the check command's name and layout.
- How Play draws the stack and the current attack, using the existing zones view.

## Calls to check

The user approved these with the design, without discussing them one by one, so they are easy to reopen:

1. Plain JSON rather than YAML or another format: the app, the editor support and every other file in the project already use it.
2. Copying a template rather than building on one game from another.
3. Stage 3 before stage 4.
4. The list of simplifications.
5. The speed minimums and the pass marks.
6. A separate local git repository for the real cards.
7. The wording of the content-rule exception.

## Appendix: every block

Words in brackets are the extra fields a block can take. Every effect can also have `then` and `else`, for whether it happened.

| Group | Blocks |
|---|---|
| Abilities (4) | `when`, `pay`, `while` / `always`, `asSoonAs`. The fifth form, `instead`, is counted under effects because it is also one |
| Playing a card (3) | `alsoPay` (an extra cost), `ways` (other ways to play it, for example from the discard), `playOnlyIf` |
| Effects: numbers (6) | `damage` (to, from), `gainLife` (who), `loseLife` (who), `gain` resources (who), `addCounters` (count, to), `removeCounters` (count, from) |
| Effects: moving cards (13) | `draw` (who), `discard` (who, random), `move` (to, position, order, by, face down, tapped, attacking), `create` (count, tapped), `copy` (new targets), `destroy`, `sacrifice`, `look` (of, put), `reveal`, `search` (to), `shuffle`, `play` (for), `flip` (to) |
| Effects: in play (5) | `give` (to, until, during), `tap`, `ready`, `attack`, `cancel` |
| Effects: choices and timing (10) | `may` (who), `chooseOne`, `pay`, `if`, `as` another player (do), `repeat` (do), `later` (of, who, do), `instead` (who, within, once, reduce by, do), `contest` (by, winner), `roll` |
| Events (20) | `played`, `activated`, `resolved`, `targeted`, `enters`, `leaves`, `dies`, `moved`, `attacks`, `defends`, `hits`, `dealsDamage`, `damaged`, `combatEnds`, `drawn`, `emptyDraw`, `discarded`, `turnStarts`, `phaseStarts`, `won` (a contest) |
| Changes, inside `give` (9) | any number of the card, `keywords`, `abilities`, `loses`, `timing`, `can`, `cannot`, `cost`, `uses` |
| Conditions (10) | `count`, `compare`, `happened`, `paid`, `this`, `it`, `that`, `you`, `not`, `allOf` |
| Costs (8) | a resource, `tap`, `discard`, `sacrifice`, `destroy`, `return`, `exile`, `life` |
| Choosing cards (6) | `target`, `choose`, `each`, `random`, `top`, `next` (the next one you play) |

**Three events that sound alike.** `hits`: this card's attack does damage to what it attacked. `dealsDamage`: it does any damage at all. `damaged`: it receives damage.

**Extra fields of an ability.** `if` (only when this is true), `who` (whose event counts), `limit` (once per turn, or only the first time each turn), `timing` (main, any time, reaction), `from` (a zone where it also works, besides the table), `now`, and `whilePaying` (usable while paying a cost). `until` and `during` name a moment or a turn, such as `endOfTurn` or `yourNextTurn`. `can` and `cannot` name an action, such as "be played", "be defended" or "be readied".

**Pointing at things.** `this` is the card itself, `it` is what the last effect dealt with, `that` is what set off the ability, and `you` and `opponent` are the players. A filter narrows a choice by `type`, `tag`, `name`, `keyword`, `zone`, `of` (whose), `other` (not this one), `ready`, `attacking`, `defending`, `counters`, or any number or cost with `atLeast`, `atMost` or `exactly`, and `not` turns any of these around. Lanes add `across` and `nextTo`.

**Amounts** are a number, a `count` of cards, a number's name ("health"), or an `if` with two amounts.

**A keyword or verb** can take a number, a cost or a list of effects, for example `{ "ward": { "energy": 2 } }`. Using a verb counts as an event, so "if you sharpened a sword this turn" needs no extra block.

**A card** can have `type`, `tag`, `cost`, its type's numbers, `keywords`, `abilities`, `do` (what happens when it is played), the three playing blocks, `versions` (copies that differ only in numbers), `slots`, `token`, `simplified` and `note`.

## Appendix: where the numbers come from

- **Blocks, cards and draft rules files:** `results/reference/building-blocks/` on this PC (git-ignored). `node format-test.mjs` checks the 128 cards; `node rules-test.mjs` checks the rules files, Ember Arena and the duel. The wider counts (one card in ten, 60 more Silver Age cards) are in [plan.md](../../../plan.md) under M3r.
- **Speed:** `npm run bench` on the duel's `skirmish` preset, 2026-12-22. Eight workers do about 2.6 times the games of one thread.
- **Real results and the odds of passing:** M3r in plan.md, and `slice.mjs` in the same folder (simulated predictions against the real sample sizes, 200 bot games per matchup).
