import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { afterSave, isChanged, look, openDraft, setRules, setText } from "../src/app/rulesets/battle/draft.js";
import { jsonSchemaOf, sanityCheck } from "../src/app/lib/engine.js";
import { knobsOf } from "../src/app/lib/knobs.js";
import { branchOf, choicesOf, follow, skeleton, type Schema } from "../src/app/lib/schema.js";
import { EditorHead } from "../src/app/rulesets/EditorHead.js";
import { askedInSecret, choicesAt, clickModel, clickOnCard, current, logOf, moveByText, playMove, startLine, undoLine } from "../src/app/play/session.js";
import type { CardFace, CardRef, ZonesView } from "../src/core/game.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { lineFinder, mergeFiles } from "../src/games/battle/files.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { readFolder } from "../src/node/rulesets.js";
import { move, playTexts, statesOf, withRules } from "./battle-helpers.js";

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
it("writes the format's version with rules from the form, which doesn't show it", () => {
  const { format, ...rest } = rulesFile, written = (rules: object) => JSON.parse(setRules(openDraft(files), rules).files.find((f) => f.path === "rules.json")!.text);
  expect(written(rest)).toEqual(rulesFile);
  expect(Object.keys(written(rest))).toEqual(Object.keys(rulesFile));            // at its usual place
  expect(written({ ...rest, format: 2 }).format).toBe(2);                        // a wrong one is for the person to change
});
it("counts random games that get stuck in a turn, and says what may cause it", () => {
  const free = { cards: { "Ash Guard": { abilities: [{ pay: {}, do: [{ gainLife: 1 }] }] } } };
  const rule = { gameRules: [{ asSoonAs: { each: { type: "fighter" } }, do: [{ ready: "it" }, { gainLife: 1 }] }] };
  const { capped, endless, games } = sanityCheck(createBattle(withRules(rule)), 4);
  expect(endless).toBeGreaterThan(0);
  expect(capped).toBe(games.filter((g) => g.reason === "step-limit").length);
  expect(sanityCheck(createBattle(withRules({})), 4)).toMatchObject({ capped: 0, endless: 0 });
  expect(look(setRules(openDraft(files), { ...rulesFile, ...rule })).playable).toBe(true);
  expect(checkBattle(withRules(free)).warnings).toHaveLength(1);
});
it("says why a game can't be saved under a name", () => {
  const head = (name: string) => renderToStaticMarkup(createElement(EditorHead, {
    family: "battle", name, preset: false, file: "", dirty: false, play: { can: true, go: () => {} }, quickRules: null, msg: null, restored: null,
    onSave: () => {}, onRevert: () => {}, onDelete: () => {}, children: null,
  }));
  const reason = "use letters, digits, - _ . and no spaces";
  expect(head("my game")).toContain(`>${reason}</span>`);
  expect(head("my game")).toContain(`title="${reason}"`);
  expect(head("my-game")).not.toContain(reason);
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

describe("a draft of a game's files", () => {
  const lineWith = (path: string, words: string, of = files) => of.find((f) => f.path === path)!.text.split("\n").findIndex((l) => l.includes(words)) + 1;

  it("says in which file and line a card, a problem and a failing scenario stand", () => {
    const text = (path: string) => files.find((f) => f.path === path)!.text;
    let d = openDraft(files);
    expect(look(d).cards.find((c) => c.name === "Fire Dart")!.line).toBe(lineWith("cards/tricks.json", '"Fire Dart"'));

    d = setText(d, "cards/tricks.json", text("cards/tricks.json").replace('"gainLife"', '"gainLive"'));
    d = setText(d, "decks/slow-burn.json", text("decks/slow-burn.json").replace('"Burn to Ash"', '"Burn to Ashes"'));
    d = setText(d, "rules.json", text("rules.json").replace('"openingHand": 5', '"openingHand": -5'));
    d = setText(d, "scenarios/attacks.json", text("scenarios/attacks.json").replace('"energy": 1, "table"', '"enrgy": 1, "table"'));
    expect(look(d).problems.map(({ file, line }) => [file, line]).sort()).toEqual([
      ["cards/tricks.json", lineWith("cards/tricks.json", '"gainLife"')],
      ["decks/slow-burn.json", lineWith("decks/slow-burn.json", '"Burn to Ash"')],
      ["rules.json", lineWith("rules.json", '"openingHand"')],
      ["scenarios/attacks.json", lineWith("scenarios/attacks.json", '"energy": 1, "table"')],
    ]);

    const fails = look(setText(openDraft(files), "scenarios/cards.json", text("scenarios/cards.json").replace('"life": 19 } }\n', '"life": 18 } }\n')));
    expect(fails.failing).toEqual([{
      scenario: "Flame Dancer picks a target as it enters", why: ["opponent life: expected 18, got 19"],
      file: "scenarios/cards.json", line: lineWith("scenarios/cards.json", '"Flame Dancer picks a target as it enters"') - 1,
    }]);
    expect(fails.scenarios).toBe(16);
  });

  it("can be played and saved in spite of a mistake inside a scenario, but not with a card defined twice", () => {
    const scenario = look(setText(openDraft(files), "scenarios/swift.json", '{ "name": "x", "moves": [], "expct": {} }'));
    expect([scenario.problems.length, scenario.playable, scenario.savable]).toEqual([1, true, true]);
    const unread = look(setText(openDraft(files), "scenarios/swift.json", "{"));
    expect([unread.problems.length, unread.playable, unread.savable]).toEqual([1, true, false]);
    const twice = look(setText(openDraft(files), "cards/more.json", '{ "Ember": { "type": "fighter" } }'));
    expect([twice.playable, twice.savable]).toEqual([false, false]);
  });

  it("keeps what was typed while a save was under way", () => {
    const sent = setText(openDraft(files), "cards/tricks.json", files[1].text.replace(/ {2}/g, " "));
    expect(isChanged(sent)).toBe(true);
    const typed = setText(sent, "rules.json", "{ still typing");
    const after = afterSave(typed, sent, files);
    expect(after.files.find((f) => f.path === "cards/tricks.json")!.text).toBe(files[1].text);          // as the server wrote it
    expect(after.files.find((f) => f.path === "rules.json")!.text).toBe("{ still typing");
    expect(isChanged(after)).toBe(true);
    expect(isChanged(afterSave(sent, sent, files))).toBe(false);
  });

  it("finds the line of a place, or of the nearest thing around it", () => {
    const text = '{\n  "a": { "b": [1,\n    { "c": "}" }\n  ] },\n  "d": 2\n}\n';
    expect([[], ["a"], ["a", "b", 0], ["a", "b", 1, "c"], ["d"], ["a", "b", 7], ["x"]].map(lineFinder(text))).toEqual([1, 2, 2, 3, 5, 2, 1]);
  });
});

describe("schemas in the form", () => {
  const rules = mergeFiles(files).rules, root: Schema = jsonSchemaOf("battle", rules), at = (name: string) => root.$defs![name];

  it("finds the branch that a value was written with, also while it isn't finished", () => {
    const word = (value: unknown) => {
      const i = branchOf(at("effect"), value, root);
      return i < 0 ? null : at("effect").anyOf![i].$ref!.split(".").pop();
    };
    expect(word({ damage: 1, to: { target: "any" } })).toBe("damage");
    expect(word({ give: { power: 2 }, until: "endOfTurn" })).toBe("give");
    expect(word({ draw: "" })).toBe("draw");
    expect(word("nonsense")).toBeNull();
    expect(word(undefined)).toBeNull();
    expect([1, "power", { atLeast: 1 }].map((v) => branchOf(at("number"), v, root))).toEqual([0, 1, 2]);
    expect(["you", [{ each: {} }, "this"]].map((v) => branchOf(at("picks"), v, root))).toEqual([0, 1]);
  });

  it("lists each word as a choice of its own, and starts a choice with what it needs", () => {
    expect(choicesOf(at("picks"), root).map((c) => c.label.split(":")[0])).toEqual(["this", "it", "you", "opponent", "target", "each", "choose", "random", "top", "search", "a list"]);
    expect(skeleton(at("effect.damage"), root)).toEqual({ damage: 0, to: "this" });
    expect(follow({ $ref: "#/$defs/effect.damage", description: "mine" }, root)).toMatchObject({ type: "object", description: "mine" });
  });

  it("offers the events as words", () => {
    expect(at("event").enum).toContain("attacks");
  });
});

describe("clicks on cards that are alike", () => {
  const cardAt = (v: ZonesView, zone: string, index: number): CardRef => ({ zone: v.zones.findIndex((z) => z.name.startsWith(zone)), index });
  const click = (g: BattleGame, s: BState, ...refs: CardRef[]) => {
    const choices = choicesAt(g, s);
    let picked: CardRef[] = [], complete: string[] = [];
    for (const ref of refs) {
      expect(clickModel(choices, null, picked).cardTargets, "can be clicked").toContain(`${ref.zone}:${ref.index}`);
      const r = clickOnCard(choices, picked, ref);
      picked = r.picked;
      complete = r.complete.map((c) => c.text);
    }
    return complete;
  };
  const g = createBattle(withRules({}));
  const s = startPosition(g, {
    you: { energy: 3, hand: ["Flare Up", "Flare Up"], table: ["Cinder Pup", "Cinder Pup", { card: "Cinder Pup", damage: 0, ready: false }, "Kiln Keeper", "Kiln Keeper"] },
    opponent: { table: ["Ash Guard", "Ash Guard"] },
  });
  const v = g.view!(s, undefined, 0) as ZonesView, mine = (i: number) => cardAt(v, "P1 table", i), theirs = (i: number) => cardAt(v, "P2 table", i);

  it("count as a click on the copy that the move names", () => {
    expect(click(g, s, mine(1), theirs(1))).toEqual(["attack with Cinder Pup > P2 Ash Guard"]);
    expect(click(g, s, cardAt(v, "P1 hand", 1), mine(1))).toEqual(["play Flare Up > Cinder Pup"]);
    expect(click(g, s, cardAt(v, "P1 hand", 1), mine(2))).toEqual(["play Flare Up > Cinder Pup #3"]);         // that one is tapped
    // The second copy shoots the first: the same as the first shooting the second.
    expect(click(g, s, mine(4), mine(3))).toEqual(["use Kiln Keeper > Kiln Keeper #2"]);
  });

  it("count while a trigger's target is chosen, and while defending", () => {
    const enters = playTexts(g, ["play Flame Dancer"], 1, startPosition(g, { you: { energy: 3, hand: ["Flame Dancer"] }, opponent: { table: ["Ash Guard", "Ash Guard"] } })).state;
    expect(click(g, enters, cardAt(g.view!(enters, undefined, 0) as ZonesView, "P2 table", 1))).toEqual(["choose P2 Ash Guard"]);
    const attacked = playTexts(g, ["attack with Ash Guard"], 1, startPosition(g, { you: { table: ["Ash Guard"] }, opponent: { hand: ["Fire Dart", "Fire Dart"] } })).state;
    expect(click(g, attacked, cardAt(g.view!(attacked, undefined, 1) as ZonesView, "P2 hand", 1))).toEqual(["defend with Fire Dart"]);
  });
});

describe("what a player is told", () => {
  const g = createBattle(withRules({}));
  const info = (s: BState, viewer?: 0 | 1) => (g.view!(s, undefined, viewer) as ZonesView).info!;

  it("which card asks for a target, and what for", () => {
    const s = playTexts(g, ["play Flame Dancer"], 1, startPosition(g, { you: { energy: 3, hand: ["Flame Dancer"] } })).state;
    expect(info(s, 0)).toContain("Choose a target for Flame Dancer: deal 1 damage to any target.");
    expect(info(s, 1)).toContain("P1 chooses a target for P1 Flame Dancer: deal 1 damage to any target.");
    expect(info(s)).toContain("P1 chooses a target for Flame Dancer: deal 1 damage to any target.");
  });

  it("the log of a game: without a gap, and the stored moves stay whole", () => {
    let l = startLine(g, 5), secrets = 0;
    for (let i = 0; i < 80 && !g.outcome(current(l) as BState); i++) {
      const s = current(l) as BState, texts = g.legalMoves(s).map((m) => g.moveToString(s, m));
      if (askedInSecret(g, s, 0)) { secrets++; expect(g.actor(s)).toBe(1); expect(askedInSecret(g, s, 1)).toBe(false); }
      l = playMove(l, g, moveByText(g, s, texts[(i * 7) % texts.length]), 5);
    }
    const mine = logOf(l, g, 0), left = l.texts.filter((t, i) => !(l.actors[i] === 1 && (t === "pass" || t === "done")));
    expect(secrets).toBeGreaterThan(0);
    expect(mine.texts).toEqual(left.map((t) => t.replace(/^P2 draws .*/, "P2 draws a card")));
    expect(mine.actors).toHaveLength(mine.texts.length);
    expect(l.texts.some((t) => t.startsWith("P2 draws ") && t !== "P2 draws a card")).toBe(true);
    expect(logOf(l, g, undefined).texts).toBe(l.texts);
    const back = undoLine(l, new Set([0]))!;
    expect(logOf(back, g, 0).texts).toEqual(mine.texts.slice(0, logOf(back, g, 0).texts.length));
  });

  it("nothing in the log that depends on cards they can't see", () => {
    for (const s of statesOf(g, 3, 250)) {
      const actor = g.actor(s);
      for (const viewer of [0, 1] as const) for (const m of g.legalMoves(s)) {
        const line = g.logText!(s, m, viewer), text = g.moveToString(s, m);
        const secret = actor === "chance" ? !text.startsWith(`P${viewer + 1} `) : actor !== viewer && (text === "pass" || text === "done");
        if (!secret) expect(line).toBe(text);
        else expect(line).toBe(actor === "chance" ? `P${2 - viewer} draws a card` : "");
      }
    }
    // A played card is public: its face is drawn on the board.
    const s = startPosition(g, { you: { energy: 1, hand: ["Cinder Pup"] } });
    expect(g.logText!(s, move(g, s, "play Cinder Pup"), 1)).toBe("play Cinder Pup");
    expect((((g.view!(g.applyMove(s, move(g, s, "play Cinder Pup")), undefined, 1) as ZonesView).zones.find((z) => z.name === "P1 table"))!.cards[0] as CardFace).name).toBe("Cinder Pup");
  });
});
