# The building blocks of a card battle

*This page is made from the tool itself: `npm run blocks` writes it, so changes made by hand are lost.*

Cards, keywords and the rules of a game are written with the words on this page. Below each word is what it means, what can stand beside it, and a card that uses it, with the sentence that the tool reads from that card. Every example is also a test, so it works as shown.

The examples belong to a small game of their own. A **figure** has power and health, stays on the table and can attack. An **order** happens once and is gone. Both are paid for with **coins**, and an order in your hand can defend. Figures in the examples are called Scout, Boulder and Helper. The game has one more zone, **exile**, whose cards everybody sees. If a figure is **tireless**, it becomes ready again the first time it attacks each turn.

## Abilities

What a card can do, beside being played: in the `abilities` of a card, and in `keywords`. The `gameRules` use `when` and `asSoonAs`.

### `when`

When this happens, do that. A list means any of these events.

Beside it:

- `do`: The effects, in order
- `limit` (can be left out; `"firstEachTurn"`): Only the first time in each turn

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

### `pay`

Pay this to do that.

Beside it:

- `do`: The effects, in order

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 1, "health": 2,
    "abilities": [{ "pay": { "coin": 1, "tap": "this" }, "do": [{ "draw": 1 }] }]
  }
}
```

> Example. Figure, cost 2, 1/2. Pay 1 and tap this: draw a card.

### `while`

As long as this is true, the cards in `to` are changed, or this card if `to` is left out.

Beside it:

- `give`: The change: numbers to add, keywords, or both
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

As long as this card is in play, the cards in `to` are changed, or this card if `to` is left out.

Beside it:

- `give`: The change: numbers to add, keywords, or both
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

Put cards into another zone of their owner. What happened to a card in play is over then, and a token is gone.

Beside it:

- `to`: The zone: `"hand"`, `"discard"` or one of the game's own `zones`
- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier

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

Look at this many cards on top of your deck, without showing them. First choose those that go to the bottom, then the order of the others.

Beside it:

- `of` (`"deck"`): Where they are
- `put` (`"any to the bottom"`): What you may do with them; the rest goes back on top in any order

```json
{
  "Example": {
    "type": "order", "cost": { "coin": 1 }, "defence": 1,
    "do": [{ "look": 2, "of": "deck", "put": "any to the bottom" }]
  }
}
```

> Example. Order, cost 1, defence 1. Look at the top 2 cards of your deck; put any of them at the bottom and the rest back on top in any order.

### `give`

Change something: its numbers or its keywords.

Beside it:

- `to`: Which cards
- `count` (can be left out): How many cards to `choose`; if left out, one. `{ "upTo": 2 }` lets the player stop earlier
- `until` (can be left out; `"endOfTurn"`): When it is over; if left out, when the card leaves play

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

## Events

What can set an ability off: after `when`. A condition can ask for it, too: after `happened`.

### `enters`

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

## Conditions

What can be true or not: after `while`, and in `loses`.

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

- `who` (can be left out; `"you"` or `"opponent"`): To which player, or to one of whose cards; if left out, to this card or to you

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

## Costs

What has to be paid: in the `cost` of a card, and after `pay`. All parts that stand side by side are paid.

### a resource of the game

Pay this many of the resource.

```json
{
  "Example": {
    "type": "figure", "cost": { "coin": 2 }, "power": 3, "health": 1
  }
}
```

> Example. Figure, cost 2, 3/1.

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

Discard this many cards from your hand; you choose them. A card can't pay for itself.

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

## Picks

Who or what is meant: after `to`, `destroy`, `move`, `ready` and `tap`. A list means all of them.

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
