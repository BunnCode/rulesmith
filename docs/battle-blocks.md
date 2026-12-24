# The building blocks of a card battle

*This page is made from the tool itself: `npm run blocks` writes it, so changes made by hand are lost.*

Cards, keywords and the rules of a game are written with the words on this page. Below each word is what it means, what can stand beside it, and a card that uses it, with the sentence that the tool reads from that card. Every example is also a test, so it works as shown.

The examples belong to a small game of their own. A **figure** has power and health, stays on the table and can attack. An **order** happens once and is gone. Both are paid for with **coins**, and an order in your hand can defend. Figures in the examples are called Scout, Boulder and Helper. The game has one more zone, **exile**, whose cards everybody sees. If a figure is **tireless**, it becomes ready again the first time it attacks each turn. A card with **extra** can be played for more.

## Words of your own

A game can define words of its own: `keywords` for what cards have, and `verbs` for effects that several cards share. A word can take something, which `takes` names: a `"number"`, a `"cost"`, a `"player"` or `"effects"`. In its definition `$number`, `$cost`, `$player` or `$effects` stands for that. A verb with `"alsoTakes": "effects"` gets those that stand in a `do` beside it.

```json
{
  "keywords": {
    "extra": { "takes": "cost", "alsoPay": "$cost", "optional": true }
  },
  "verbs": {
    "peek": { "takes": "number", "do": [{ "look": "$number", "of": "deck", "put": "any to the bottom" }] }
  }
}
```

A card uses them like this: `"keywords": [{ "extra": { "coin": 1 } }]`, `"do": [{ "peek": 2 }]`. A verb that takes nothing is written `{ "shine": true }`.

## Abilities

What a card can do, beside being played: in the `abilities` of a card, and in `keywords`. The `gameRules` use `when` and `asSoonAs`.

### `when`

When this happens, do that. A list means any of these events.

Beside it:

- `do`: The effects, in order
- `who` (can be left out): Cards like these set it off while this card is in play; if left out, only this card
- `limit` (can be left out; `"firstEachTurn"`): Only the first time in each turn
- `if` (can be left out): Only if this is true: as it is set off, and still as its effects happen

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "when": "attacks", "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 2/2. When this attacks, draw a card.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "when": ["attacks", "hits"], "limit": "firstEachTurn", "do": [{ "gainLife": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 2/2. The first time this attacks or hits each turn, gain 1 life.

```json
{
  "Muster": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "create": "Helper", "count": 2 }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 3,
    "abilities": [{
      "when": "enters", "who": { "of": "you", "type": "figure", "other": true },
      "do": [{ "damage": 1, "to": "opponent" }]
    }]
  }
}
```

> Example. Figure, cost 2, 1/3. When another figure you have enters, deal 1 damage to the opponent.

### `pay`, as an ability

Pay this to do that.

Beside it:

- `do`: The effects, in order
- `timing` (can be left out; `"main"` or `"anytime"`): When you can: on your own turn with nothing waiting, or at any time, as if left out
- `from` (can be left out; `"hand"` or `"discard"`): Where the card must be; if left out, in play. Whoever uses a card in their hand shows it, and nothing happens if it has left that zone by then
- `respond` (can be left out): false: nobody can answer it. It happens at once
- `whilePaying` (can be left out): Whenever its player pays for something, the card is tapped for it if it is needed. It is never a move of its own. Only for `{ "tap": "this" }` and `gain`, in a game whose `resources` say `"paying": "automatic"`

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "coin": 1, "tap": "this" }, "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. Pay 1 and tap this: draw a card.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "coin": 1 }, "timing": "main", "do": [{ "damage": 1, "to": "opponent" }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. On your own turn with nothing waiting, pay 1: deal 1 damage to the opponent.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 5 }, "power": 5, "health": 5,
    "abilities": [{
      "pay": { "coin": 1 }, "from": "hand", "timing": "main",
      "do": [{ "move": "this", "to": "discard" }, { "draw": 1 }]
    }]
  }
}
```

> Example. Figure, cost 5, 5/5. From your hand, on your own turn with nothing waiting, pay 1: put this into its owner's discard pile, then draw a card.

```json
{
  "Sweep": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "target": { "zone": "discard" } }, "to": "exile" }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 2, "health": 1,
    "abilities": [{
      "pay": { "coin": 2 }, "from": "discard", "timing": "main", "do": [{ "move": "this", "to": "table" }]
    }]
  }
}
```

> Example. Figure, cost 3, 2/1. On your own turn with nothing waiting, pay 2: put this from your discard pile onto the table.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 1,
    "abilities": [{ "pay": { "sacrifice": "this" }, "respond": false, "do": [{ "gain": { "coin": 2 } }] }]
  }
}
```

> Example. Figure, cost 2, 1/1. Sacrifice this: gain 2 coin (nobody can answer).

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 1,
    "abilities": [{ "pay": { "tap": "this" }, "whilePaying": true, "do": [{ "gain": { "coin": 1 } }] }]
  }
}
```

This example changes the rules, so that cards can pay for others:

```json
{
  "resources": { "paying": "automatic" }
}
```

> Example. Figure, cost 2, 1/1. Tap this: gain 1 coin.

### `while`

As long as this is true, the cards in `to` are changed, or this card if `to` is left out.

Beside it:

- `give`: The change: numbers to add, `keywords`, `cannot`, or several of these. For this card itself also `cost` and `timing`
- `to` (can be left out): Which cards it changes

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "while": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "give": { "power": 1 } }]
  }
}
```

> Example. Figure, cost 2, 2/2. While you have 2 or more figures, this gets +1 power.

### `always`

As long as this card is in play, the cards in `to` are changed, or this card if `to` is left out. `cost` and `timing` work before that: wherever the card can be played from.

Beside it:

- `give`: The change: numbers to add, `keywords`, `cannot`, or several of these. For this card itself also `cost` and `timing`
- `to` (can be left out): Which cards it changes

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 1, "health": 3,
    "abilities": [{ "always": true, "give": { "power": 1 }, "to": { "each": { "of": "you", "other": true } } }]
  }
}
```

> Example. Figure, cost 3, 1/3. Your other cards get +1 power.

### `asSoonAs`

As soon as this is true of a card, do that to it.

Beside it:

- `do`: The effects, in order; `it` is the card

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 4 }, "power": 1, "health": 3,
    "abilities": [{ "asSoonAs": { "each": { "damage": { "atLeast": 1 } } }, "do": [{ "destroy": "it" }] }]
  }
}
```

> Example. Figure, cost 4, 1/3. As soon as there is a card with 1 or more damage, destroy it.

### `enters`, as an ability

How this card comes into play, from wherever: `"tapped"`, so it was never ready there.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 1 }, "power": 3, "health": 3,
    "abilities": [{ "enters": "tapped" }, { "pay": { "tap": "this" }, "do": [{ "gainLife": 1 }] }]
  }
}
```

> Example. Figure, cost 1, 3/3. This enters tapped. Tap this: gain 1 life.

### `leavesTo`

Whatever would put this card from the table into another zone puts it into this one instead. So it doesn't die, though it does leave.

```json
{
  "Recall": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "target": { "type": "figure" } }, "to": "hand" }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 1 }, "power": 2, "health": 1,
    "abilities": [
      { "leavesTo": "exile" },
      { "when": "dies", "do": [{ "draw": 1 }] },
      { "when": "leaves", "do": [{ "gainLife": 1 }] }
    ]
  }
}
```

> Example. Figure, cost 1, 2/1. If this would leave the table, it goes to exile instead. When this dies, draw a card. When this leaves, gain 1 life.

## Playing a card

What changes how a card is played: in `keywords`, instead of an ability.

### `alsoPay`

An extra cost of the card. If it is `optional`, playing the card with it is a move of its own, and `paid` tells later whether it was paid.

Beside it:

- `optional`: The player needn't pay it

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "keywords": [{ "extra": { "coin": 1 } }],
    "abilities": [{ "when": "enters", "if": { "paid": "extra" }, "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 2/2. Extra 1 (you may also pay 1). When this enters, if extra was paid, draw a card.

## Effects

What happens: in every `do`, one after another.

### `damage`

Deal this much damage to something.

Beside it:

- `to`: Which cards and players
- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "damage": 2, "to": { "target": "any" } }]
  }
}
```

> Example. Order, cost 2, defence 1. Deal 2 damage to any target.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{
      "damage": { "if": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "then": 4, "else": 2 },
      "to": { "target": "any" }
    }]
  }
}
```

> Example. Order, cost 2, defence 1. Deal damage to any target: 4 if you have 2 or more figures, otherwise 2.

### `gainLife`

Gain this much life.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 2,
    "do": [{ "gainLife": 3 }]
  }
}
```

> Example. Order, cost 1, defence 2. Gain 3 life.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "gainLife": { "count": { "of": "you", "type": "figure" } } }]
  }
}
```

> Example. Order, cost 1, defence 1. Gain 1 life for each figure you have.

### `gain`

Gain this much of a resource, or of several.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "gain": { "coin": 3 } }]
  }
}
```

> Example. Order, cost 1, defence 1. Gain 3 coin.

### `draw`

Draw this many cards.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 2,
    "do": [{ "draw": 2 }]
  }
}
```

> Example. Order, cost 2, defence 2. Draw 2 cards.

### `create`

Put a new card with this name into play.

Beside it:

- `count` (can be left out): How many; if left out, one

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "create": "Helper" }]
  }
}
```

> Example. Order, cost 1, defence 1. Create a Helper.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "create": "Helper", "count": 2 }]
  }
}
```

> Example. Order, cost 2, defence 1. Create 2 Helpers.

### `destroy`

Destroy something in play.

Beside it:

- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 4 }, "defence": 1,
    "do": [{ "destroy": { "target": { "type": "figure" } } }]
  }
}
```

> Example. Order, cost 4, defence 1. Destroy target figure.

### `move`

Put cards into another zone of their owner. What happened to a card in play is over then, and a token is gone. Onto the `table` go only cards that belong there; each comes into play, unless it is there already.

Beside it:

- `to`: The zone: `"hand"`, `"table"`, `"discard"` or one of the game's own `zones`
- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier
- `tapped` (can be left out): Onto the table: tapped
- `attacking` (can be left out; `"same"`): Onto the table: it attacks what the card attacked that was returned to pay for this, and nothing has defended against it

```json
{
  "Stronger": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "give": { "power": 2 }, "to": { "target": { "type": "figure" } } }]
  },
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "target": { "type": "figure" } }, "to": "hand" }]
  }
}
```

> Example. Order, cost 1, defence 1. Return target figure to its owner's hand.

### `discard`, as an effect

Put this many cards from your hand on your discard pile; you choose them. `{ "upTo": 2 }` lets you stop earlier, `{ "downTo": 7 }` leaves 7 in your hand, and `"all"` leaves none.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "discard": { "downTo": 7 } }]
  }
}
```

> Example. Order, cost 1, defence 1. Discard down to 7 cards.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "draw": 2 }, { "discard": 1 }]
  }
}
```

> Example. Order, cost 1, defence 1. Draw 2 cards, then discard a card.

### `look`

Look at this many cards on top of your deck, without showing them. First choose those that go to the bottom, each under the one before, or to the discard pile, then the order of the others.

Beside it:

- `of` (`"deck"`): Where they are
- `put` (`"any to the bottom"` or `"any to the discard"`): What you may do with them; the rest goes back on top in any order

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "look": 2, "of": "deck", "put": "any to the bottom" }]
  }
}
```

> Example. Order, cost 1, defence 1. Look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "look": 2, "of": "deck", "put": "any to the discard" }]
  }
}
```

> Example. Order, cost 1, defence 1. Look at the top 2 cards of your deck; put any of them into your discard pile and the rest back on top in any order.

### `give`

Change cards: numbers to add, `keywords`, `cannot`, or several of these, for cards in play. Or `can` alone, for cards of yours that are neither in play nor in your hand.

Beside it:

- `to`: Which cards
- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier
- `until` (can be left out; `"endOfTurn"` or `"endOfYourNextTurn"`): When it is over: with this turn, or with the next one of the player whose effect it is. If left out, when the card goes to another zone

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 2,
    "do": [{ "give": { "power": 2 }, "to": { "target": { "type": "figure" } }, "until": "endOfTurn" }]
  }
}
```

> Example. Order, cost 1, defence 2. Target figure gets +2 power until end of turn.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "when": "attacks", "do": [{ "give": { "power": 1 }, "to": "this" }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. When this attacks, it gets +1 power.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "give": { "power": 2 }, "to": { "target": { "type": "figure" } }, "until": "endOfYourNextTurn" }]
  }
}
```

> Example. Order, cost 1, defence 1. Target figure gets +2 power until the end of your next turn.

### `ready`

Ready something, so that it can be used again.

Beside it:

- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 2,
    "do": [{ "ready": { "target": { "of": "you", "type": "figure" } } }]
  }
}
```

> Example. Order, cost 2, defence 2. Ready target figure you have.

### `tap`, as an effect

Tap something, so that it can't attack or be tapped for a cost until it is ready again.

Beside it:

- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "tap": { "target": { "type": "figure" } } }]
  }
}
```

> Example. Order, cost 1, defence 1. Tap target figure.

### `removeCounters`

Take what has gathered on cards off them. The damage on a card counts like that.

Beside it:

- `count` (`"all"`): How much of it
- `from`: Which cards

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "removeCounters": "damage", "count": "all", "from": { "each": { "type": "figure" } } }]
  }
}
```

> Example. Order, cost 1, defence 1. Remove all damage from each figure.

### `may`

The player may do this: they are asked `yes` or `no`, or if the first effect chooses a card, for a card or `no`. If it can't be done or paid, nobody is asked, and it counts as `no`. What happens inside doesn't change what `it` means afterwards.

Beside it:

- `who` (can be left out): Who may, if it isn't you: `{ "controllerOf": … }` with a card or a player is that card's player, or that player. Then `it` is that card, and inside `may` and `then`, "you" is that player
- `then` (can be left out): What happens next if they do it
- `else` (can be left out): What happens instead if they don't

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "may": [{ "draw": 1 }], "then": [{ "discard": 1 }] }]
  }
}
```

> Example. Order, cost 1, defence 1. You may draw a card. If you do, discard a card.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "may": [{ "discard": 1 }], "then": [{ "draw": 2 }] }]
  }
}
```

> Example. Order, cost 1, defence 1. You may discard a card. If you do, draw 2 cards.

### `pay`, as an effect

Pay this. It stands first in a `may`, so that the player can refuse.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{
      "may": [{ "pay": { "coin": 2 } }], "who": { "controllerOf": { "target": { "zone": "stack" } } },
      "else": [{ "cancel": "it" }]
    }]
  }
}
```

> Example. Order, cost 1, defence 1. The player of target card being played may pay 2. If they don't, cancel it.

### `if`

If this is true as the effect happens, do that.

Beside it:

- `then`: What happens then
- `else` (can be left out): What happens otherwise

```json
{
  "Blast": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "destroy": { "target": { "type": "figure" } } }]
  },
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "if": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "then": [{ "draw": 1 }] }]
  }
}
```

> Example. Order, cost 1, defence 1. If you have 2 or more figures, draw a card.

### `chooseOne`

The player chooses one of these by its name as the effect happens, and only that happens. A `target` within is chosen beforehand, whichever of them it is for.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "chooseOne": { "life": [{ "gainLife": 3 }], "cards": [{ "draw": 1 }] } }]
  }
}
```

> Example. Order, cost 1, defence 1. Choose one: life (gain 3 life) or cards (draw a card).

### `atNext`

Put this off until this phase starts next. Then it is an ability that players can answer, though its card may be gone. `it` means the same cards as now, without those that have left their zone by then; `this` is its card, wherever that is then.

Beside it:

- `do`: What happens then, in order

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "create": "Helper" }, { "atNext": "end", "do": [{ "destroy": "it" }] }]
  }
}
```

> Example. Order, cost 1, defence 1. Create a Helper. As the next phase "end" starts, destroy it.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [
      { "move": { "top": 2, "of": "deck" }, "to": "exile" },
      { "give": { "can": "be played" }, "to": "it", "until": "endOfTurn" },
      {
        "atNext": "end", "do": [{ "move": "it", "to": "discard" }, { "create": "Helper", "count": { "count": "it" } }]
      }
    ]
  }
}
```

> Example. Order, cost 1, defence 1. Put the top 2 cards of your deck into exile. You can play them until end of turn. As the next phase "end" starts, put them into their owners' discard pile, then create a Helper for each of them.

### `cancel`

Put a card that is being played into its owner's discard pile before it happens. The ability of a card can't be cancelled.

Beside it:

- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

```json
{
  "Healer": {
    "type": "figure", "cost": { "coin": 1 }, "power": 1, "health": 1,
    "abilities": [{ "pay": { "tap": "this" }, "do": [{ "gainLife": 1 }] }]
  },
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "cancel": { "target": { "zone": "stack", "type": "order" } } }]
  }
}
```

> Example. Order, cost 1, defence 1. Cancel target order being played.

### `copy`

Make a second one of this card while it happens. The copy happens next, unless somebody answers. It is yours, costs nothing and is gone afterwards: it never goes to a hand, a pile or the table.

Beside it:

- `newTargets` (can be left out): true: you choose new targets for the copy; if left out, it has the same
- `forEachPlayed` (can be left out): As many copies as other cards like this were played before it this turn, by either player; if left out, one

```json
{
  "Stop": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "cancel": { "target": { "zone": "stack" } } }]
  },
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [
      { "damage": 1, "to": { "target": "any" } },
      { "may": [{ "pay": { "coin": 1 } }], "then": [{ "copy": "this", "newTargets": true }] }
    ]
  }
}
```

> Example. Order, cost 1, defence 1. Deal 1 damage to any target. You may pay 1. If you do, copy this and choose new targets.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "damage": 1, "to": { "target": "any" } }],
    "abilities": [{ "when": "played", "do": [{ "copy": "this", "forEachPlayed": { "type": "order" } }] }]
  }
}
```

> Example. Order, cost 1, defence 1. When this is played, copy this for each other order played before it this turn. Deal 1 damage to any target.

## Events

What can set an ability off: after `when`. A condition can ask for it, too: after `happened`.

### `enters`, as an event

This comes into play.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "when": "enters", "do": [{ "gainLife": 2 }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. When this enters, gain 2 life.

### `played`

This is played: it waits to happen, and this happens before it.

```json
{
  "Stop": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "cancel": { "target": { "zone": "stack" } } }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 1,
    "abilities": [{ "when": "played", "do": [{ "gainLife": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 2/1. When this is played, gain 1 life.

### `dies`

This is destroyed or sacrificed.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 1,
    "abilities": [{ "when": "dies", "do": [{ "create": "Helper" }] }]
  }
}
```

> Example. Figure, cost 2, 2/1. When this dies, create a Helper.

### `leaves`

This leaves the table, wherever it goes.

```json
{
  "Altar": {
    "type": "order", "cost": { "sacrifice": { "choose": { "type": "figure" } } }, "defence": 1
  },
  "Homeward": {
    "type": "order", "cost": {}, "defence": 1,
    "do": [{ "move": { "target": { "type": "figure" } }, "to": "hand" }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 1 }, "power": 1, "health": 1,
    "abilities": [{ "when": ["enters", "leaves"], "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 1, 1/1. When this enters or leaves, draw a card.

### `attacks`

This attacks.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 2, "health": 2,
    "abilities": [{ "when": "attacks", "do": [{ "damage": 1, "to": "opponent" }] }]
  }
}
```

> Example. Figure, cost 3, 2/2. When this attacks, deal 1 damage to the opponent.

### `hits`

This card's attack does damage to what it attacked.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 1,
    "abilities": [{ "when": "hits", "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 2/1. When this hits, draw a card.

### `emptyDraw`

You should draw a card, but your deck is empty.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 2, "health": 3,
    "abilities": [{ "when": "emptyDraw", "do": [{ "gainLife": 3 }] }]
  }
}
```

This example changes the rules, so that drawing from an empty deck doesn't lose the game:

```json
{
  "loses": [{ "you": { "life": { "atMost": 0 } } }]
}
```

> Example. Figure, cost 3, 2/3. When you should draw from an empty deck, gain 3 life.

## Changes

How a card is different: in `give`. Several can stand side by side.

### a number of the game

Add this much to the number (less than 0 takes away). A card's number never goes below 0.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 3,
    "do": [{ "give": { "power": -2 }, "to": { "target": { "type": "figure" } }, "until": "endOfTurn" }]
  }
}
```

> Example. Order, cost 1, defence 3. Target figure gets −2 power until end of turn.

### `keywords`

It also has these keywords.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 2,
    "do": [{
      "give": { "keywords": ["tireless"] }, "to": { "target": { "of": "you", "type": "figure" } }, "until": "endOfTurn"
    }]
  }
}
```

> Example. Order, cost 1, defence 2. Target figure you have gets tireless until end of turn.

### `can`

You can do this with it, though the rules don't allow it: play a card of yours from where it is, for its cost and when you could play it from your hand. Only an effect gives this.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [
      { "move": { "top": 1, "of": "deck" }, "to": "exile" },
      { "give": { "can": "be played" }, "to": "it", "until": "endOfTurn" }
    ]
  }
}
```

> Example. Order, cost 1, defence 1. Put the top card of your deck into exile. You can play it until end of turn.

### `cannot`

What nothing can do to it: `"be defended"` by cards like those after `by`. It counts as the defending cards are chosen.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "always": true, "give": { "cannot": { "be defended": { "by": { "power": { "atMost": 1 } } } } } }]
  }
}
```

This example changes the rules, so that figures attack together, and others on the table can defend:

```json
{
  "turn": [
    { "phase": "start", "do": [{ "ready": { "each": { "of": "you" } } }, { "draw": 1 }] },
    { "phase": "main", "act": true },
    { "phase": "fight", "combat": true },
    { "phase": "end" }
  ],
  "combat": {
    "attackers": "together",
    "defence": {
      "style": "block", "stat": null, "from": null, "who": { "type": "figure", "ready": true }, "perAttacker": "any"
    },
    "damage": { "style": "fight" }
  }
}
```

> Example. Figure, cost 2, 2/2. This can't be defended by cards with 1 or less power.

### `cost`

It costs this much more to play (less than 0: less, but never below 0). Only a card's own ability gives this, to the card itself: it works where the card can be played from.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 2, "health": 2,
    "abilities": [{
      "while": { "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, "give": { "cost": { "coin": -2 } }
    }]
  }
}
```

> Example. Figure, cost 3, 2/2. While you have 2 or more figures, this costs 2 less.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 1, "gem": 1 }, "power": 2, "health": 2,
    "abilities": [{ "while": { "you": { "life": { "atMost": 5 } } }, "give": { "cost": { "coin": -2 } } }]
  }
}
```

This example changes the rules, so that there is a second resource:

```json
{
  "resources": { "kinds": ["coin", "gem"], "income": { "gem": { "first": 1 } } }
}
```

> Example. Figure, cost 1 coin + 1 gem, 2/2. While you have 5 or less life, this costs 2 coin less.

### `timing`

When it can be played, instead of what its type says. Only a card's own ability gives this, to the card itself: it works where the card can be played from.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 1 }, "power": 1, "health": 3,
    "abilities": [{ "always": true, "give": { "timing": "anytime" } }]
  }
}
```

> Example. Figure, cost 1, 1/3. This can be played at any time.

## Conditions

What can be true or not: after `while` and `if`, and in `loses`.

### `count`

There are this many of these cards.

Beside it:

- `atLeast`: How many there must be, or more

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 3,
    "abilities": [{
      "while": { "count": { "of": "opponent", "type": "figure" }, "atLeast": 2 }, "give": { "power": 2 }
    }]
  }
}
```

> Example. Figure, cost 2, 1/3. While the opponent has 2 or more figures, this gets +2 power.

### `happened`

This happened this turn.

Beside it:

- `who` (can be left out; `"you"` or `"opponent"` or `"this"`): To which player, or to one of whose cards, or only to this card; if left out, to this card or to you
- `since` (can be left out; `"turnStarts"`): Since when: this turn, as if left out

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "while": { "happened": "attacks" }, "give": { "health": 2 } }]
  }
}
```

> Example. Figure, cost 2, 2/2. While this has attacked this turn, this gets +2 health.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "while": { "happened": "dies", "who": "opponent" }, "give": { "power": 2 } }]
  }
}
```

> Example. Figure, cost 2, 1/2. While one of the opponent's cards has died this turn, this gets +2 power.

### `you`, as a condition

Your life or resources are like this.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 2, "health": 2,
    "abilities": [{ "while": { "you": { "life": { "atMost": 5 } } }, "give": { "power": 2 } }]
  }
}
```

> Example. Figure, cost 2, 2/2. While you have 5 or less life, this gets +2 power.

### `not`

This isn't true.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 1 }, "power": 1, "health": 2,
    "abilities": [{
      "pay": { "tap": "this" },
      "do": [{ "gainLife": 1 }, { "if": { "not": { "happened": "enters", "who": "this" } }, "then": [{ "draw": 1 }] }]
    }]
  }
}
```

> Example. Figure, cost 1, 1/2. Tap this: gain 1 life. If this didn't enter this turn, draw a card.

### `allOf`

All of these are true.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{
      "if": {
        "allOf": [{ "count": { "of": "you", "type": "figure" }, "atLeast": 2 }, { "you": { "life": { "atMost": 5 } } }]
      },
      "then": [{ "draw": 1 }]
    }]
  }
}
```

> Example. Order, cost 1, defence 1. If you have 2 or more figures and you have 5 or less life, draw a card.

### `paid`

The extra cost of this keyword was paid as the card was played.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "keywords": [{ "extra": { "coin": 2 } }],
    "do": [{ "gainLife": { "if": { "paid": "extra" }, "then": 5, "else": 2 } }]
  }
}
```

> Example. Order, cost 1, defence 1. Extra 2 (you may also pay 2). Gain life: 5 if extra was paid, otherwise 2.

## Costs

What has to be paid: in the `cost` of a card, and after `pay`. All parts that stand side by side are paid.

### a resource of the game

Pay this many of the resource. In a game with several, `any` stands for whichever you have, and a choice such as `"coin/gem"` for either of them. The tool picks what pays: first what you have already, and for `any` last.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 3, "health": 1
  }
}
```

> Example. Figure, cost 2, 3/1.

```json
{
  "Example": {
    "type": "figure", "cost": { "any": 1, "coin/gem": 1, "gem": 1 }, "power": 3, "health": 1
  }
}
```

This example changes the rules, so that there is a second resource:

```json
{
  "resources": { "kinds": ["coin", "gem"], "income": { "gem": { "first": 1 } } }
}
```

> Example. Figure, cost 1 any + 1 coin/gem + 1 gem, 3/1.

### `tap`, as a cost

Tap this card; it must be ready.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "tap": "this" }, "do": [{ "gainLife": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. Tap this: gain 1 life.

### `discard`, as a cost

Discard this many cards from your hand; you choose them. A card can't pay for itself. `"this"` is the card itself, for an ability with `"from": "hand"`.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "discard": 1, "sacrifice": "this" }, "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. Discard a card and sacrifice this: draw a card.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1, "discard": 1 }, "defence": 1,
    "do": [{ "gainLife": 4 }]
  }
}
```

> Example. Order, cost 1 and discard a card, defence 1. Gain 4 life.

```json
{
  "Look": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "target": { "zone": "discard" } }, "to": "exile" }]
  },
  "Example": {
    "type": "figure", "cost": { "coin": 5 }, "power": 5, "health": 5,
    "abilities": [{ "pay": { "coin": 1, "discard": "this" }, "from": "hand", "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 5, 5/5. From your hand, pay 1 and discard this: draw a card.

### `sacrifice`

Put a card of your own from play on your discard pile: `"this"`, or one that you choose. It dies.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "sacrifice": "this" }, "do": [{ "damage": 2, "to": { "target": "any" } }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. Sacrifice this: deal 2 damage to any target.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1, "sacrifice": { "choose": { "type": "figure" } } }, "defence": 1,
    "do": [{ "draw": 2 }]
  }
}
```

> Example. Order, cost 1 and sacrifice a figure, defence 1. Draw 2 cards.

### `return`

Put a card of your own that you choose from play into its owner's hand.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 3, "health": 1,
    "keywords": [{ "swap": { "coin": 1 } }]
  }
}
```

> Example. Figure, cost 3, 3/1. Swap 1 (pay 1 and return an undefended attacking figure you have to its owner's hand: put this from your hand onto the table, tapped and attacking).

```json
{
  "Example": {
    "type": "order", "cost": { "return": { "choose": { "type": "figure" } } }, "defence": 1,
    "do": [{ "gainLife": 3 }]
  }
}
```

> Example. Order, cost return a figure to its owner's hand, defence 1. Gain 3 life.

## Picks

Who or what is meant: after `to`, `destroy`, `move`, `ready`, `tap`, `cancel` and `controllerOf`. A list means all of them.

### `target`

One that the player chooses. `"any"` offers both players and every card that damage can destroy. For a card in hand or an ability with `pay`, the player chooses first: if there is nothing to choose, the card can't be played or the ability used. An ability with `when` asks once it is set off: an effect for which there is nothing to choose is left out, and if that is so for all that ask, the ability does nothing. A card that isn't in play can be chosen for one effect only.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 2,
    "do": [{ "destroy": { "target": { "type": "figure", "power": { "atMost": 1 } } } }]
  }
}
```

> Example. Order, cost 2, defence 2. Destroy target figure with 1 or less power.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 3 }, "power": 2, "health": 2,
    "abilities": [{ "when": "enters", "do": [{ "damage": 1, "to": { "target": "any" } }] }]
  }
}
```

> Example. Figure, cost 3, 2/2. When this enters, deal 1 damage to any target.

### `each`

All cards like this.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 3 }, "defence": 1,
    "do": [{ "damage": 1, "to": { "each": { "of": "opponent", "type": "figure" } } }]
  }
}
```

> Example. Order, cost 3, defence 1. Deal 1 damage to the opponent's figures.

### `choose`

Cards that the player chooses as the effect happens, one after another from left to right: `count` beside it says how many. Unlike a `target`, they are chosen last, and if there are none, the rest still happens. Only this can look in your own hand: `{ "of": "you", "zone": "hand" }`.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "ready": { "choose": { "type": "figure" } }, "count": { "upTo": 2 } }, { "gainLife": 1 }]
  }
}
```

> Example. Order, cost 1, defence 1. Ready up to 2 figures, then gain 1 life.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "choose": { "of": "you", "zone": "hand" } }, "to": "exile" }]
  }
}
```

> Example. Order, cost 1, defence 1. Put a card in your hand into exile.

### `random`

A card like this that chance chooses as the effect happens, or as many as `count` beside it says. Each has the same chance. If there are none, the rest still happens.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [
      { "move": { "random": { "of": "you", "zone": "discard", "type": "figure" } }, "to": "hand" },
      { "gainLife": 1 }
    ]
  }
}
```

> Example. Order, cost 1, defence 1. Return a random figure in your discard pile to your hand, then gain 1 life.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "destroy": { "random": { "type": "figure" } }, "count": 2 }]
  }
}
```

> Example. Order, cost 2, defence 1. Destroy 2 random figures.

### `top`

This many cards from the top of your deck; if it holds fewer, all of them.

Beside it:

- `of` (`"deck"`): Where they are

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "move": { "top": 2, "of": "deck" }, "to": "exile" }]
  }
}
```

> Example. Order, cost 2, defence 1. Put the top 2 cards of your deck into exile.

### `search`

Cards like this that you look for in your deck: `count` beside it says how many at the most, and you may find fewer. Everybody sees what you take. Then the deck is shuffled, so nobody knows any more what lies where.

```json
{
  "Glance": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "look": 1, "of": "deck", "put": "any to the bottom" }]
  },
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "move": { "search": { "type": "figure" } }, "to": "hand" }]
  }
}
```

> Example. Order, cost 1, defence 1. Search your deck for a figure, put it into your hand and shuffle.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "move": { "search": { "name": "Scout" } }, "count": 2, "to": "table", "tapped": true }]
  }
}
```

> Example. Order, cost 2, defence 1. Search your deck for up to 2 cards named Scout, put them onto the table, tapped, and shuffle.

### `this`

The card that this stands on.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 3,
    "abilities": [{ "pay": { "coin": 1 }, "do": [{ "give": { "power": 1 }, "to": "this", "until": "endOfTurn" }] }]
  }
}
```

> Example. Figure, cost 2, 1/3. Pay 1: this gets +1 power until end of turn.

### `it`

What the last effect or choice dealt with.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 2 }, "defence": 1,
    "do": [{ "create": "Helper" }, { "give": { "power": 1 }, "to": "it" }]
  }
}
```

> Example. Order, cost 2, defence 1. Create a Helper, then it gets +1 power.

### `you`, as a pick

The player whose card this is.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "draw": 2 }, { "damage": 2, "to": "you" }]
  }
}
```

> Example. Order, cost 1, defence 1. Draw 2 cards, then deal 2 damage to you.

### `opponent`

The other player.

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "damage": 2, "to": "opponent" }]
  }
}
```

> Example. Order, cost 1, defence 1. Deal 2 damage to the opponent.
