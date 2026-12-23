import { describe, expect, it } from "vitest";
import type { CardRef } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { clickGroup, current, groupAt, groupTargets, playDeclaration, playMove, undoLine, type Choice, type Line } from "../src/app/play/session.js";
import { createBattle } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { load, withRules } from "./battle-helpers.js";

/** People choose all attackers, and all blockers, in any order and declare them at once. */

const creature = (power: number, health: number, more: object = {}) => ({ type: "creature", cost: {}, power, health, ...more });
const game = createBattle(load("rulesets/battle/lands-and-creatures", {
  cards: { Ox: creature(5, 5), Cub: creature(2, 2), Rat: creature(1, 1), Wall: creature(0, 4), Hawk: creature(2, 1, { keywords: ["soaring"] }) },
}));
const lineAt = (you: string[], opponent: string[]): Line =>
  ({ states: [startPosition(game, { phase: "combat", you: { table: you }, opponent: { table: opponent } })], played: [], texts: [], actors: [] });
const group = (l: Line) => groupAt(game, current(l))!;
const pick = (l: Line, ...texts: string[]): Choice[] => texts.map((t) => {
  const found = group(l).parts.find((c) => c.text === t);
  if (!found) throw new Error(`no "${t}" in ${group(l).parts.map((c) => c.text)}`);
  return found;
});
const declared = (l: Line, ...texts: string[]) => playDeclaration(l, game, pick(l, ...texts), 1);
const name = (s: BState, ref: number) => game.battle.cards[s.cards[ref]!.def].name;
/** Who attacks, each with those that block it, whatever the order. */
const fights = (s: BState) => (s.combat?.attacks ?? []).map(({ attacker, defenders }) => `${name(s, attacker)} < ${defenders.map((r) => name(s, r)).sort()}`).sort();

describe("declaring a group", () => {
  it("lets the creatures on the left attack, too, if the right one was chosen first", () => {
    const l = declared(lineAt(["Ox", "Cub", "Rat"], ["Wall"]), "attack with Rat", "attack with Ox", "attack with Cub");
    expect(l.texts).toEqual(["attack with Ox", "attack with Cub", "attack with Rat"]);
    expect(fights(current(l) as BState)).toEqual(["Cub < ", "Ox < ", "Rat < "]);
    expect(group(l).verb).toBe("block");
  });
  it("ends with those that were chosen", () => {
    expect(declared(lineAt(["Ox", "Cub", "Rat"], ["Wall"]), "attack with Cub").texts).toEqual(["attack with Cub", "done"]);
  });
  it("declares all blocks at once, several of them against one attacker", () => {
    const attack = declared(lineAt(["Ox", "Rat"], ["Cub", "Wall", "Hawk"]), "attack with Ox", "attack with Rat");
    const l = declared(attack, "block with Hawk > P1 Ox", "block with Cub > P1 Ox", "block with Wall > P1 Rat");
    expect(fights({ ...(l.states[l.states.length - 2] as BState) })).toContain("Ox < Cub");
    const s = current(l) as BState;                                             // all damage was dealt at once: 5 to the Cub and the Hawk, 4 to the Ox
    expect(s.sides.map((side) => side.table.map((r) => name(s, r)))).toEqual([["Ox", "Rat"], ["Wall"]]);
    expect(s.sides[1].life).toBe(20);
  });
  it("offers to block nothing", () => {
    const attack = declared(lineAt(["Ox"], ["Cub"]), "attack with Ox"), { none } = group(attack);
    expect((current(playMove(attack, game, none!.move, 1)) as BState).sides[1].life).toBe(15);
  });
  it("is taken back as a whole", () => {
    const l = declared(lineAt(["Ox", "Cub", "Rat"], ["Wall"]), "attack with Rat", "attack with Ox");
    expect(undoLine(l, new Set([0]), game)!.texts).toEqual([]);
  });
  it("is not for attacks one at a time", () => {
    const one = createBattle(withRules({}));
    expect(groupAt(one, startPosition(one, { you: { table: ["Ash Guard"] } } as object))).toBeNull();
  });

  it("does what was chosen in any order, also with cards that are alike", () => {
    const rng = makeRng(7), kinds = ["Ox", "Cub", "Cub", "Rat", "Hawk", "Wall"], some = (n: number) => Array.from({ length: n }, () => kinds[Math.floor(rng() * kinds.length)]);
    const shuffled = <T,>(xs: T[]) => xs.map((x) => [rng(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
    let blocked = 0;
    for (let round = 0; round < 300; round++) {
      const start = lineAt(some(4), some(4)), s0 = current(start) as BState, parts = shuffled(group(start).parts).slice(0, 1 + Math.floor(rng() * 4));
      const attack = playDeclaration(start, game, parts, 1), s1 = current(attack) as BState, names = (list: Choice[]) => list.map((c) => name(s0, (c.move as { ref: number }).ref)).sort();
      expect((attack.played as { k: string; ref: number }[]).filter((m) => m.k === "attack").map((m) => name(s0, m.ref)).sort()).toEqual(names(parts));
      const g = groupAt(game, s1);
      if (g?.verb !== "block") continue;
      const each = new Map<number, Choice>();
      for (const c of shuffled(g.parts)) if (rng() < 0.7) each.set((c.move as { ref: number }).ref, c);
      const want = new Map(s1.combat!.attacks.map(({ attacker }) => [attacker, [] as string[]]));
      for (const c of each.values()) { const m = c.move as { ref: number; target: number }; want.get(m.target)!.push(name(s1, m.ref)); }
      const blocks = shuffled([...each.values()]);
      if (!blocks.length) continue;
      // The state right after the last block, before damage: the blocks stand in the moves.
      let s = s1; const got = new Map(s1.combat!.attacks.map(({ attacker }) => [attacker, [] as string[]]));
      for (const m of game.declare!(s1, blocks.map((c) => c.move as never))) {
        if (m.k === "defend") { got.get(m.target!)!.push(name(s, m.ref)); blocked++; }
        s = game.applyMove(s, m);
      }
      const shape = (m: Map<number, string[]>) => [...m].map(([a, list]) => `${name(s1, a)} < ${list.sort()}`).sort();
      expect(shape(got)).toEqual(shape(want));
    }
    expect(blocked).toBeGreaterThan(300);
  });
});

describe("clicking a group together", () => {
  const card = (c: Choice): CardRef => c.anchors.card!, target = (c: Choice): CardRef => c.anchors.targets![0];
  it("takes an attacker in and out with one click", () => {
    const { parts } = group(lineAt(["Ox", "Rat"], [])), [ox, rat] = parts;
    const one = clickGroup(parts, [], null, card(rat))!, two = clickGroup(parts, one.chosen, null, card(ox))!;
    expect(two.chosen.map((c) => c.text)).toEqual(["attack with Rat", "attack with Ox"]);
    expect(clickGroup(parts, two.chosen, null, card(rat))!.chosen).toEqual([ox]);
  });
  it("asks what a card blocks if there are several attackers", () => {
    const l = declared(lineAt(["Ox", "Rat"], ["Cub", "Wall"]), "attack with Ox", "attack with Rat"), { parts } = group(l), wall = parts.find((c) => c.text === "block with Wall > P1 Rat")!;
    const waits = clickGroup(parts, [], null, card(wall))!;
    expect(waits).toEqual({ chosen: [], first: card(wall) });
    expect(groupTargets(parts, waits.first)).toContain(`${target(wall).zone}:${target(wall).index}`);
    expect(clickGroup(parts, [], waits.first, target(wall))).toEqual({ chosen: [wall], first: null });
    expect(clickGroup(parts, [], null, target(wall))).toBeNull();                // an attacker is no blocker
  });
});
