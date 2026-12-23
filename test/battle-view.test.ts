import { describe, expect, it } from "vitest";
import { cardPath, choicesAt, clickOnCard } from "../src/app/play/session.js";
import type { CardFace, ZonesView } from "../src/core/game.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { move, playTexts, statesOf, withRules } from "./battle-helpers.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";

const viewAt = (g: BattleGame, s: BState, viewer?: 0 | 1) => g.view!(s, undefined, viewer) as ZonesView;
const cardsOf = (v: ZonesView, name: string) => v.zones.find((z) => z.name === name)!.cards as (CardFace | null)[];
const tagsOf = (v: ZonesView, zone: string) => cardsOf(v, zone).map((c) => c!.tags);

/** P1 has three fighters and a trick, P2 one fighter and two tricks. */
const board = (g: BattleGame) => startPosition(g, {
  you: { energy: 3, hand: ["Flare Up"], table: ["Cinder Pup", { card: "Ash Guard", damage: 2, ready: false }, { card: "Cinder Pup", new: true }] },
  opponent: { energy: 3, hand: ["Smoke Screen", "Warm Hearth"], table: ["Ash Guard"] },
});

describe("battle view", () => {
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
    expect(v.phase!.name).toBe("Turn 1 · P1 · phase: main");
  });

  it("puts a card that the viewer knows after the unknown ones", () => {
    const g = createBattle(withRules({}));
    const s = startPosition(g, { opponent: { hand: ["Fire Dart", "Ash Guard"] } });
    const dart = s.sides[1].hand.find((ref) => g.battle.cards[s.cards[ref]!.def].name === "Fire Dart")!;
    s.cards[dart] = { ...s.cards[dart]!, known: 3 };
    expect(cardsOf(viewAt(g, s, 0), "P2 hand (2)").map((c) => c?.name ?? null)).toEqual([null, "Fire Dart"]);
  });

  it("tags cards, and shows current numbers and both cards of a name", () => {
    const g = createBattle(withRules({}));
    let s = board(g);
    expect(cardsOf(viewAt(g, s), "P1 table").map((c) => c!.name)).toEqual(["Cinder Pup", "Ash Guard", "Cinder Pup #2"]);
    expect(tagsOf(viewAt(g, s), "P1 table")).toEqual([undefined, ["damage 2"], ["new"]]);
    expect(cardsOf(viewAt(g, s), "P1 table")[1]!.dim).toBe(true);
    s = playTexts(g, ["play Flare Up > Cinder Pup", "pass"], 1, s).state;
    expect(cardsOf(viewAt(g, s), "P1 table")[0]).toMatchObject({ stats: "4/1", tags: ["swift"] });
    expect(cardsOf(viewAt(g, s), "P1 · Discard").map((c) => c!.name)).toEqual(["Flare Up"]);
  });

  it("shows the stack and an attack under way", () => {
    const g = createBattle(withRules({}));
    let s = playTexts(g, ["attack with Cinder Pup", "pass", "play Smoke Screen > P1 Cinder Pup"], 1, board(g)).state;
    let v = viewAt(g, s, 0);
    expect(v.zones.map((z) => z.name)).toEqual([
      "P2 hand (1)", "P2 · Slow Burn", "P2 table", "Stack", "P1 table", "P1 · Quick Sparks", "P1 hand (1)",
    ]);
    expect(cardsOf(v, "Stack")).toMatchObject([{ name: "Smoke Screen", tags: ["P2", "> P1 Cinder Pup"] }]);
    expect(cardsOf(v, "P1 table")[0]!.tags).toEqual(["attacking"]);
    expect(cardsOf(v, "P2 · Slow Burn")[0]!.tags).toEqual(["attacked"]);

    s = playTexts(g, ["pass", "pass", "pass", "pass", "defend with Warm Hearth"], 1, s).state;
    v = viewAt(g, s, 0);
    expect(v.zones.map((z) => z.name)).toEqual([
      "P2 hand (0)", "P2 · Slow Burn", "P2 · Discard", "P2 table", "Attack", "P1 table", "P1 · Quick Sparks", "P1 hand (1)",
    ]);
    expect(cardsOf(v, "Attack")).toMatchObject([{ name: "Warm Hearth", stats: "defence 3", tags: ["defending"] }]);
  });

  it("puts what was put on the stack last on top, and marks abilities", () => {
    const g = createBattle(withRules({}));
    const s = playTexts(g, ["play Flame Dancer", "pass", "pass", "choose P2"], 1, startPosition(g, { you: { energy: 5, hand: ["Flame Dancer", "Fire Dart"] }, opponent: { energy: 2, hand: ["Fire Dart"] } })).state;
    const t = g.applyMove(s, move(g, s, "play Fire Dart > P2"));
    expect(cardsOf(viewAt(g, t), "Stack")).toMatchObject([
      { name: "Fire Dart", tags: ["P1", "> P2"] }, { name: "Flame Dancer", tags: ["P1", "ability", "> P2"] },
    ]);
  });

  it("says in which order several cards are chosen, to whoever chooses them", () => {
    const g = createBattle(withRules({}));
    const s = playTexts(g, ["attack with Cinder Pup", "pass", "pass"], 1, board(g)).state;
    expect(g.legalMoves(s).map((m) => g.moveToString(s, m))).toContain("done");
    const line = "Choose from left to right.";
    expect(viewAt(g, s, 1).info).toContain(line);
    expect(viewAt(g, s).info).toContain(line);
    expect(viewAt(g, s, 0).info).not.toContain(line);
  });

  it("is played by clicking the card and then its target, also your own", () => {
    const g = createBattle(withRules({}));
    const s = startPosition(g, { you: { energy: 3, hand: ["Flare Up"], table: ["Kiln Keeper", "Cinder Pup"] } });
    const choices = choicesAt(g, s), v = viewAt(g, s, 0);
    const byText = (text: string) => choices.find((c) => c.text === text)!;
    const path = cardPath(byText("play Flare Up > Cinder Pup").anchors);
    expect(path.map((r) => (v.zones[r.zone].cards[r.index] as CardFace).name)).toEqual(["Flare Up", "Cinder Pup"]);
    const first = clickOnCard(choices, [], path[0]);
    expect(clickOnCard(choices, first.picked, path[1]).complete.map((c) => c.text)).toEqual(["play Flare Up > Cinder Pup"]);
    // A second click on the same card drops the choice, so this move stays in the list.
    expect(byText("use Kiln Keeper > Kiln Keeper").anchors).toEqual({});
    expect(byText("use Kiln Keeper > Cinder Pup").anchors.card).toBeDefined();
  });
});
