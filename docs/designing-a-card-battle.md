# Designing a card battle

For people who design games. You don't need to program.

You will copy a finished game, change its rules, write cards, and play the result. A game is a folder of text files, and there are two ways to work on it:

- **In the app.** Open a terminal in the project's folder (in VS Code: Terminal › New Terminal), type `npm run app` and leave it running. Then open <http://localhost:5178>. You get forms, the text of every file, and problems shown as you type. You also play there.
- **In the files**, with an editor such as VS Code. After a change, save the file and type `npm run check "--" --rules my-game` in a terminal, with the quotes. It tells you what is wrong.

You can switch between them. Save in one before you go on in the other, and reload the app's page after you have changed a file yourself. The app never saves over a file that has changed since you opened it.

## 1. Copy the example

The example is called Ember Arena. Each player has 20 life and gets one more energy each turn to play cards with. You attack with one fighter at a time, and defend by throwing cards from your hand in the way.

- **App:** open **Rulesets** and pick `ember-arena` under *battle*. It is built in, so it can't be changed. Type `my-game` in the box beside **Save as**, then click **Save as**. Your copy opens.
- **Files:** copy the folder `rulesets/battle/ember-arena` and call the copy `my-game`.

There is a second built-in game, `lands-and-creatures`. There you play lands that pay for your cards, attack with all your creatures at once, and defend with creatures on the table, which *block*. Copy that one instead if it is closer to the game you have in mind. This guide follows Ember Arena.

A folder's name can have letters, digits, `-`, `_` and `.`, but no spaces. Now check it:

```sh
npm run check "--" --rules my-game
```

You should see this (the last number depends on your computer):

```text
Ember Arena: 15 cards, 2 decks
No problems, no warnings.
Scenarios: 16 of 16 pass.
Random games: 200 of 200 finished and replayed the same (life 175, emptyDraw 25); 148 steps a game, 9.2 µs a step.
```

*Scenarios* are small tests of the rules (step 7). *Random games* are played by moves drawn by lot. They show that every game comes to an end (`life` and `emptyDraw` say how it was lost), not that the game is good.

## 2. Look at the files

| In `my-game/` | Holds |
|---|---|
| `rules.json` | how the game works |
| `cards/fighters.json`, `cards/tricks.json` | the cards, in as many files as you like |
| `decks/quick-sparks.json`, `decks/slow-burn.json` | one deck each |
| `scenarios/…` | small tests |

The app shows them under **Rules**, **Cards**, **Decks** and **Problems** (the scenarios are at the bottom of that tab). It can change files, but not add, rename or remove them. Do that in the folder, then reload the page.

**Pictures** are optional. Make a folder `art/` in `my-game/` and put one file in it for each card that should have a picture, named after the card in small letters, with `-` for spaces: `ash-guard.jpg` for "Ash Guard" (apostrophes and accents are left out; `.png` and `.webp` work too). About 600 × 340 pixels is enough. Reload the page to see them. A copy made with **Save as** starts without pictures: copy the `art/` folder, too.

All files are written the same way, called JSON:

- `{ }` holds **fields**: a name, a colon and a value, as in `"life": 20`.
- `[ ]` holds a **list**.
- Commas stand between fields and between the items of a list, never after the last one.
- Names and texts stand in double quotes. Numbers, `true` and `false` don't.
- To leave yourself a remark, add a field `"note": "any text"` inside any `{ }`. The game ignores it.

The line that starts with `"$schema"` helps editors such as VS Code to suggest words. Leave it where it is.

## 3. Change a rule

Open `rules.json`. In the app, click **Rules**: the form has a box for every value, and **Text** shows the file. Below is each line as it could look afterwards; only the number or word that is mentioned has changed.

First give your game its own name:

```json
"name": "My Game",
```

**Life.** 30 instead of 20:

```json
"players": { "life": 30 },
```

**Energy** is what cards are paid with. You get `first` on your first turn, `growsBy` more on each turn after that, and never more than `max`. This starts with 2 instead of 1:

```json
"income": { "energy": { "first": 2, "growsBy": 1, "max": 8 } },
```

**Hand size.** 7 cards at the start instead of 5. With `redraw once` each player may swap the whole hand once. The player who goes second gets 1 extra card:

```json
"setup": { "openingHand": 7, "mulligan": "redraw once", "secondPlayerExtraCards": 1 },
```

**Who can attack.** This line, under `combat`, describes the cards that can: fighters that are *ready* (not used yet this turn). The original also had `"here": "since your turn began"`. Without it, a fighter can attack in the turn in which you play it:

```json
"who": { "type": "fighter", "ready": true },
```

**What can be attacked.** In the example that is the opponent or a fighter. Now only the opponent:

```json
"canAttack": ["opponent"],
```

Make one change, then click **Save** or run the check. Energy and hand size break nothing. After the other three, some scenarios fail. With 30 life the check says `Scenarios: 7 of 16 pass`, the app says `9 of 16 scenarios don't end as they say`, and both tell you what went differently: `opponent life: expected 19, got 29`. That is no mistake of yours. The scenarios describe Ember Arena, and your game now works differently. You can save and play it all the same. When you are happy with a rule, change what those scenarios expect, or put `[]` in place of a scenario file's whole text to empty it.

The rest of `rules.json`, for later:

| Field | Decides |
|---|---|
| `resources` | what cards are paid with (`kinds`), and when what is left over vanishes (`emptyAt`): as your next turn starts (`yourTurnStarts`), or everybody's as each phase ends (`phaseEnds`). `paying`: see "Cards that pay for others" below |
| `setup` | also: `"mulligan": "redraw, then put one card back per redraw"` lets players redraw as often as they like, and `"firstPlayerSkipsDraw": true` leaves out the draw in the first turn |
| `types` | the kinds of cards. `play`: `main` means on your own turn, `anytime` also as an answer to the opponent. `goesTo`: where the card goes when it has been played. `stats`: which numbers it has. `perTurn`: how many of them you can play in one turn. `"respond": false`: nobody can answer such a card, it happens at once |
| `turn` | the phases of a turn. `do`: what happens as the phase starts. `act`: you can play cards. `combat`: you can attack, `"any time"` among your other moves or `true` in a phase of its own. `"respond": true`: players can also play answers when nothing waits, as you leave the phase or, if nobody plays cards in it, after its `do` |
| `responses` | whether players can answer each other's cards and attacks |
| `combat` | how attacks work; a game without it has no attacks. `tapToAttack`: an attacker is *tapped* (used) until it is made ready again. `defence`: the `defence` of the cards you throw in the way is added up. `damage`: the attacker's `power` minus that defence is dealt. For attacks of all cards at once, see "Attacking together" below |
| `keywords` | your own words for abilities (step 5). `{}` is a word that does nothing itself, for filters to ask for |
| `zones` | more places for cards, beside deck, hand, table and discard pile: `"zones": { "exile": { "label": "Exile", "seenBy": "everyone" } }`. The example has none |
| `gameRules` | rules that always apply. Here: a fighter is destroyed as soon as its damage reaches its health |
| `loses` | when a player has lost. `emptyDraw`: they should draw, but their deck is empty |
| `maxTurns` | after this many turns, both players' counted, the game is a draw |
| `deckRules` | how big a deck should be (`"size": 30`, or `{ "min": 40 }` for that many or more), and how many `copies` of a card it may have, except for cards with the tag in `anyNumberOf` |
| `seats` | which deck the first and the second player use |

**Cards that pay for others.** In some games you play lands, which stay on the table and give what other cards cost. Write `"paying": "automatic"` in `resources`, leave out `income`, and give each land the ability `{ "pay": { "tap": "this" }, "whilePaying": true, "do": [{ "gain": { "energy": 1 } }] }`. It is never a move of its own: when you play a card, the tool taps what is needed. With several `kinds`, say `sun` and `moon`, a cost can ask for `"sun": 1`, for `"sun/moon": 1` (either of them) and for `"any": 1` (whichever you have). What you have already is used first. Then come the cards on the table, those that came first before the others, but what another part of the cost needs is left for it.

**Attacking together.** In Ember Arena cards attack one at a time. In `lands-and-creatures` all attackers are chosen first (on the Play page in any order: click them, then **Declare**), then the other player says which of their cards block which attacker, and then all damage is dealt at the same moment. For that, write three things in `combat`, which belong together: `"attackers": "together"`, `"defence": { "style": "block", "who": { "type": "fighter", "ready": true }, "perAttacker": "any" }` and `"damage": { "style": "fight", "power": "power" }`. The attack also needs a phase of its own in `turn`, with `"combat": true`. A blocked attacker doesn't hit the player, even if its blocker has gone by then. If several cards block one attacker, its damage goes to them in the order in which they were chosen: enough to destroy the first, then the next, and what is left to the last. `"tapToAttack": { "unless": { "keyword": "watchful" } }` lets some cards stay ready when they attack.

## 4. Write a card

A card is its name and a `{ }` with its fields. Let's build one from nothing: Spark Runner, which is already in `cards/fighters.json` (in the app: **Cards**). Replace its five lines with these three:

```json
"Spark Runner": {
  "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2
},
```

> Spark Runner. Fighter, cost 2, 2/2.

The second part is what the tool reads from the card. The app shows this sentence beside every card; in a terminal, add `--cards 1` to the check:

```sh
npm run check "--" --rules my-game --cards 1
```

`type` is one of the types in `rules.json`; a list, `["fighter", "relic"]`, makes the card both, and it is played like the first. `cost` says what you pay (`{}` if it is free). A fighter has `power`, the damage of its attack, and `health`, the damage it can take. The sentence shortens these two to 2/2.

(Two scenarios fail until the card is finished: they are about the real Spark Runner.) Next, a **keyword**, a word that stands for an ability. `swift` is defined in this game's `rules.json`, and the sentence explains it. Mind the new comma after `"health": 2`:

```json
"Spark Runner": {
  "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2,
  "keywords": ["swift"]
},
```

> Spark Runner. Fighter, cost 2, 2/2. Swift (the first time this attacks each turn, ready it).

Last, an **ability** of its own: *when* something happens, *do* something. A card can have several, so they stand in a list, and so do the things to do:

```json
"Spark Runner": {
  "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2,
  "keywords": ["swift"],
  "abilities": [{ "when": "hits", "do": [{ "draw": 1 }] }]
},
```

> Spark Runner. Fighter, cost 2, 2/2. Swift (the first time this attacks each turn, ready it). When this hits, draw a card.

Read the sentence, not the text. If it doesn't say what you meant, the card won't do it either. And look for a warning beside it: a sentence can read well and still never come true, such as "when this enters" on a trick, which never comes into play.

### Cards to start from

Now write one of your own. Put it right after the line with `"$schema"` in one of the two files, and mind the comma at its end. Each of these works as it stands:

```json
"Bellows Smith": {
  "type": "fighter", "cost": { "energy": 4 }, "power": 2, "health": 3,
  "abilities": [{ "when": "enters", "do": [{ "destroy": { "target": { "type": "fighter", "health": { "atMost": 2 } } } }] }]
},
```

> Bellows Smith. Fighter, cost 4, 2/3. When this enters, destroy target fighter with 2 or less health.

```json
"Hearth Singer": {
  "type": "fighter", "cost": { "energy": 3 }, "power": 1, "health": 4,
  "abilities": [{ "pay": { "energy": 1, "tap": "this" }, "do": [{ "gainLife": 2 }] }]
},
```

> Hearth Singer. Fighter, cost 3, 1/4. Pay 1 and tap this: gain 2 life.

```json
"Last Coal": {
  "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2,
  "abilities": [{ "while": { "you": { "life": { "atMost": 10 } } }, "give": { "power": 2 } }]
},
```

> Last Coal. Fighter, cost 2, 2/2. While you have 10 or less life, this gets +2 power.

A trick happens once and is gone, so it has `do` instead of `abilities` (those work at most while the trick defends). Its `defence` counts when you throw it in the way of an attack:

```json
"Rain of Sparks": {
  "type": "trick", "cost": { "energy": 3 }, "defence": 2,
  "do": [{ "damage": 1, "to": { "each": { "of": "opponent", "type": "fighter" } } }, { "draw": 1 }]
},
```

> Rain of Sparks. Trick, cost 3, defence 2. Deal 1 damage to the opponent's fighters, then draw a card.

A cost can be more than energy. Here the player also gives up one of their fighters, and chooses which as the card is played. Without a fighter, it can't be played:

```json
"Kindling Bargain": {
  "type": "trick", "cost": { "energy": 1, "sacrifice": { "choose": { "type": "fighter" } } }, "defence": 1,
  "do": [{ "draw": 3 }, { "discard": 1 }]
},
```

> Kindling Bargain. Trick, cost 1 and sacrifice a fighter, defence 1. Draw 3 cards, then discard a card.

What stands in `may` can be refused. The player isn't asked at all if they can't do it, here without a card in hand:

```json
"Fuel the Fire": {
  "type": "trick", "cost": { "energy": 1 }, "defence": 2,
  "do": [{ "may": [{ "discard": 1 }], "then": [{ "draw": 2 }], "else": [{ "gainLife": 1 }] }]
},
```

> Fuel the Fire. Trick, cost 1, defence 2. You may discard a card. If you do, draw 2 cards. If you don't, gain 1 life.

### The words you will need first

| You want to say | Words |
|---|---|
| when something happens | `"when":` and `"enters"`, `"dies"`, `"leaves"` (the table, wherever it goes), `"attacks"`, `"hits"` (its attack does damage) or `"emptyDraw"` |
| what then happens | `draw`, `gainLife`, `damage … to`, `destroy`, `ready`, `tap`, `create` (a new card), `give … to`, `discard`, `move … to` (another zone; `"to": "table"` puts a card into play without paying for it, with `"tapped": true` if it shall not be ready), `look` (at the top of your deck), `cancel` (a card that is being played), `copy` (this card, while it happens), `gain` (energy), `removeCounters` (takes the damage off cards) |
| you may do something | `"may": [ … ]`, and beside it `"then": [ … ]` for what follows if you do, `"else": [ … ]` if you don't. `{ "pay": … }` as the first effect in `may` asks for a cost |
| only if something is true | `"if":` a condition, `"then": [ … ]`, `"else": [ … ]`, as an effect; or an `"if"` beside `"when"` |
| pay something to do something | `"pay":` a cost, `"do":`. A cost is energy, `"tap": "this"`, `"discard": 1`, `"sacrifice": "this"` or a card that you choose, or `"return":` a card that you choose, which goes back to your hand |
| as long as something is true | `"while":` a condition, `"give":` a change |
| as long as the card is in play | `"always": true, "give":` a change, `"to":` which cards |
| only until the turn ends | `"until": "endOfTurn"` (or `"endOfYourNextTurn"`), beside a `give` that stands in a `do` |
| what can't defend against a card | `"always": true, "give": { "cannot": { "be defended": { "by":` a filter `} } }`, for games in which cards block |
| how this card is played | `"always": true` or `"while":` with `"give": { "cost": { "energy": -1 } }` (it costs 1 less) or `"give": { "timing": "anytime" }`. After a `move` to another zone, `"give": { "can": "be played" }, "to": "it"` lets you play the card from there |

A **condition** is `{ "you": … }` with your life or energy, as in Last Coal; `{ "count": …, "atLeast": 3 }`, a number of cards, as in Pack Howler; or `{ "happened": … }`, something that happened this turn. `{ "not": … }` turns one around, and `{ "allOf": [ … ] }` asks for several. A **change** is a `{ }` with numbers to add, `keywords`, or both; the last two rows of the table show what else it can hold. Two cards of the example:

- Torch Bearer: `"always": true, "give": { "power": 1 }, "to": { "each": { "of": "you", "type": "fighter", "other": true } }` is read as "Your other fighters get +1 power."
- Flare Up: `"give": { "power": 2, "keywords": ["swift"] }, "to": { "target": { "of": "you", "type": "fighter" } }, "until": "endOfTurn"` is read as "Target fighter you have gets +2 power and swift until end of turn."

`create` takes the name of a card that you have written, as in Coal Hatchling: `{ "create": "Ember" }`. Such a card normally has `"token": true` and no cost.

**Who or what** is meant stands after `to`, `destroy`, `move`, `ready` and `tap`:

- `"this"` is the card itself, `"you"` its player, `"opponent"` the other player, and `"it"` what the effect before dealt with.
- `{ "target": … }` is one that the player chooses. `{ "target": "any" }` offers both players and every fighter.
- `{ "each": … }` is all of them.
- `{ "choose": … }` is one that the player chooses only as it happens; if there is none, the rest of the card still happens. `"count": 2` or `"count": { "upTo": 2 }` beside it asks for more.
- `{ "top": 2, "of": "deck" }` is that many cards on top of your deck.

**Which cards** is a *filter*: a `{ }` that lists what must be true of a card. `{ }` alone means every card in play.

| In a filter | Means |
|---|---|
| `"of": "you"` or `"of": "opponent"` | whose card; if left out, anybody's |
| `"type": "fighter"` | its type; a list, as in `["fighter", "trick"]`, means any of them |
| `"name": "Ember"`, `"keyword": "swift"`, `"tag": "Canine"` | its name, a keyword that it has now, or a tag: any word that you give to cards with `"tag": ["Canine"]`. Lists work here, too |
| `"zone": "discard"` | where it is, if not in play |
| `"other": true` | not this card itself |
| `"ready": true`, `"attacking": true`, `"defending": true` | how it is now; `false` for the opposite. `"defended": true` is an attacker that something defends against |
| `"power": 3`, `"health": { "atMost": 2 }`, `"damage": { "atLeast": 1 }` | its numbers: exactly 3, 2 or less, 1 or more. `"cost"` is what it costs in all |
| `"not": { … }`, `"anyOf": [{ … }, { … }]` | not a card like this; like at least one of these |

**How much** is a whole number. In a filter it can also be the name of another number of the same card: `"damage": { "atLeast": "health" }` means that its damage has reached its health. And it can be a number of cards: `{ "gainLife": { "count": { "of": "you", "type": "fighter" } } }` is 1 life for each fighter you have. `{ "if": …, "then": 4, "else": 2 }` is one of two numbers.

Two things to know about changes. A card's number never goes below 0. And changes that depend on a card's numbers or keywords ("fighters with power 5 or more get…") come after all other changes and don't see each other's numbers, so two of them can't set each other off.

Every word is explained, with an example, in [battle-blocks.md](battle-blocks.md). The examples there belong to another small game, so write your own types and `energy` in place of its `figure`, `order` and `coin`.

## 5. Add a keyword

If several cards share an ability, give it a name. In `rules.json` (in the app: **Rules** › **Text**), add a line to `keywords`:

```json
"keywords": {
  "swift": { "when": "attacks", "limit": "firstEachTurn", "do": [{ "ready": "this" }] },
  "parting": { "when": "dies", "do": [{ "draw": 1 }] }
},
```

A keyword is one ability, written as on a card. `limit` makes it work only the first time each turn. Now any card can have it:

```json
"Paper Lantern": {
  "type": "fighter", "cost": { "energy": 1 }, "power": 1, "health": 1,
  "keywords": ["parting"]
},
```

> Paper Lantern. Fighter, cost 1, 1/1. Parting (when this dies, draw a card).

A keyword can take something, which is then different on each card: `"takes": "number"`, `"cost"`, `"effects"` or `"player"`. In its definition, `"$number"` (or `"$cost"` and so on) stands for it. This one is an extra cost that the player may pay as they play the card; `"paid"` asks whether they did:

```json
"keywords": {
  "swift": { "when": "attacks", "limit": "firstEachTurn", "do": [{ "ready": "this" }] },
  "parting": { "when": "dies", "do": [{ "draw": 1 }] },
  "stoked": { "takes": "cost", "alsoPay": "$cost", "optional": true }
},
```

```json
"Bonfire Caller": {
  "type": "fighter", "cost": { "energy": 2 }, "power": 2, "health": 2,
  "keywords": [{ "stoked": { "energy": 2 } }],
  "abilities": [{ "when": "enters", "if": { "paid": "stoked" }, "do": [{ "create": "Ember", "count": 2 }] }]
},
```

> Bonfire Caller. Fighter, cost 2, 2/2. Stoked 2 (you may also pay 2). When this enters, if stoked was paid, create 2 Embers.

In play that is two moves: `play Bonfire Caller` and `play Bonfire Caller [stoked]`. In the same way, `verbs` in `rules.json` gives a name to effects that several cards share: with `"verbs": { "foresee": { "takes": "number", "do": [{ "look": "$number", "of": "deck", "put": "any to the bottom" }] } }`, cards can say `{ "foresee": 2 }`.

## 6. Put your card in a deck

A card is only in the game if a deck has it. Open `decks/quick-sparks.json` (in the app: **Decks**), take three cards out and put three of yours in. The example here and in step 7 is Bellows Smith from step 4. If you wrote another card, use its name, or add Bellows Smith to your cards first. In the app, click **remove** beside a card, pick yours under **+ add…** and set its number to 3. In the file, change the line `"Cinder Pup": 3,` to:

```json
"Bellows Smith": 3,
```

The number says how many copies. If the deck doesn't have 30 cards, or has more than 3 copies of one, you get a warning, but you can still play. That is handy: with 12 copies you will soon see your card.

For a deck of its own, copy a deck's file in the folder and change its `"name"`. Then name it in `rules.json`, the first player's deck first:

```json
"seats": ["Quick Sparks", "Slow Burn"],
```

## 7. Write a scenario

A scenario is a small test: a position, some moves, and what must be true afterwards. It shows whether a card works, and keeps an eye on it when you change the rules later. Scenarios stand in a list. Add this one to `scenarios/cards.json`, right after the `[` at the top (in the app: **Problems**, at the bottom). If you emptied that file to `[]`, leave out the last comma:

```json
{
  "name": "Bellows Smith destroys a weak fighter",
  "start": {
    "you": { "energy": 4, "hand": ["Bellows Smith"] },
    "opponent": { "table": ["Spark Runner", "Ash Guard"] }
  },
  "moves": ["play Bellows Smith", "choose P2 Spark Runner"],
  "expect": { "opponent": { "table": ["Ash Guard"], "discard": ["Spark Runner"] } }
},
```

- `start` says what each player has: `life`, `energy`, and the cards in `hand`, on the `table`, in `discard` and in zones of your own. You can leave any of them out. Life is then as in `rules.json`, energy is 0 (so give yourself what the card costs), and there are no cards there. The deck is the whole deck. You are the first player, P1; the opponent is P2.
- `moves` are written as the app writes them when you play. Not sure how? Write anything: the check then lists the moves that were possible.
- `expect` lists only what you care about. A number instead of a list counts the cards: `"hand": 2`. Beside `you` and `opponent` it can check the numbers of single cards: `"cards": { "Last Coal": { "power": 4 } }`. For the opponent's card, write `"P2 Last Coal"`. If the game ends, the scenario fails unless `expect` says who wins (`"winner": "you"`, `"opponent"` or `"draw"`) or why (`"ending": "life"`).

There is one scenario more now, and it should pass.

## 8. Check, play and measure

**Check.** `No problems` and all scenarios passing is what you want. *Problems* must be fixed before you can play. *Warnings* are advice: you can play, but something probably doesn't work as you meant it.

**Play.** Click **Play** at the top of your game's page. You are P1, at the bottom, and a bot plays P2; choose others at the top of the page (`ismcts1000` thinks longer than `ismcts100`). There you also pick the deck that each player uses. That counts only for the games you play on this page. The quick check and experiments use the decks in `seats`. First keep your hand or redraw it. The box above the cards says which phase the turn is in and what can be done there in general; it is made from your rules. Cards with a blue edge can be used: click one, then its target if it needs one. Every move is also in the list on the right, and some, such as `end turn`, only there. **Undo** takes a move back.

**Measure.** **Run quick check**, at the top of your game's page, lets bots play a few hundred games, which takes some minutes, and opens a report. Look first at how often the first player wins, how many turns a game takes, and whether the better bot wins more often. In Ember Arena the first player always has Quick Sparks, so there a high number can mean that this deck is stronger, not that going first helps. With the same deck in both `seats` you see which it is. The report marks what looks unusual. The bots are not strong players, so take it as a hint for your own play-testing.

To compare versions of one number, save your game and click **New experiment**. Give it a name. Under **Add an axis over a knob** choose the number, for example `cards.Spark Runner.power`, type its values (`1, 2, 3`), and click **Add axis**, then **Save and run**. `experiments/ember-runner.json` is such an experiment, and can also be started in a terminal:

```sh
npm run sweep "--" --exp ember-runner
```

## 9. When no block fits

First look through [battle-blocks.md](battle-blocks.md): two blocks together often do it. If they don't, write the nearest card that works and add what is missing as a text, for example `"simplified": "should also work from the discard pile"`. The tool reads it out with the card and lists it in every report, so you won't forget it. A truly new kind of effect needs a programmer, once; after that every game can use it.

## When something goes wrong

A message says where and what: `cards/fighters.json › Bellows Smith › ability 1: unknown event "enter". Did you mean "enters"?` In the app, click it to go to the line.

| Message | What to do |
|---|---|
| `a comma is missing before …` or `a comma too many before …` | look at the end of the line **above** the one it names |
| `the file ends too early: a "}" is missing` | a `{` was never closed, often at the end of the last card you wrote |
| `use double quotes (") around names and text` | every name and text needs `"` on both sides |
| `"…" is here twice` or `is already in …` | two cards have the same name; rename one |
| `unknown card "…"` in a deck | the card was renamed or removed; change the deck, too |
| `unknown effect "…"` without a suggestion | the word doesn't exist; look for another one in battle-blocks.md |
| `needs a list, like ["swift"]` | put `[ ]` around it |
| `… has changed on disk since you opened it` when saving | the file was changed outside the app. Click **Load the files from disk** (your unsaved changes are lost), or save under another name |
| `step-limit` among the endings of the random games | a turn never ended, or more than 100 cards and abilities waited to happen, so the game was stopped as a draw. An ability that costs nothing can be used again and again, or a rule or ability keeps setting itself off. Give it a cost, or change its effects |
| `turn-limit` among them | the game was a draw after `maxTurns` turns. If that is common, games are too slow: try less `life` or stronger cards |
| `Unexpected argument …` | the command needs its quotes: `npm run check "--" --rules my-game` |
| `No folder …` | the name after `--rules` isn't the name of a folder in `rulesets/battle` |
| the app's page doesn't open | `npm run app` isn't running; start it again |

If you are stuck, go back to the last version that worked: **Revert** in the app undoes everything since your last save. Or copy the file from `ember-arena` again.
