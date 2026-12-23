import { describe, expect, it } from "vitest";
import type { ZonesView } from "../src/core/game.js";
import { plural } from "../src/games/battle/blocks/words.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { startPosition } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { statesOf, withRules } from "./battle-helpers.js";

const phaseOf = (g: BattleGame, s: BState, viewer?: 0 | 1) => (g.view!(s, undefined, viewer) as ZonesView).phase!;
/** The state as it would stand in another phase or turn. */
const at = (s: BState, change: Partial<BState>): BState => ({ ...s, ...change });

const TURN = [
  { phase: "start", do: [{ ready: { each: { of: "you" } } }, { draw: 1 }] },
  { phase: "build", act: true },
  { phase: "fight", combat: "any time" },
  { phase: "end" },
];

describe("the text about the phase", () => {
  it("says whose turn and which phase it is, and what they can do", () => {
    const g = createBattle(withRules({})), s = startPosition(g, {});
    expect(phaseOf(g, s)).toEqual({
      name: "Turn 1 · P1 · phase: main",
      text: "P1 can play fighters and tricks, use abilities, and attack P2 or P2's fighters with ready fighters that didn't come into play this turn. "
        + "P2 can defend with tricks from their hand. Both players can answer with tricks and abilities. When P1 is done: \"end turn\".",
    });
  });

  it("names the other player on their turn", () => {
    const g = createBattle(withRules({})), s = at(startPosition(g, {}), { turn: 2, active: 1 });
    expect(phaseOf(g, s).name).toBe("Turn 2 · P2 · phase: main");
    expect(phaseOf(g, s).text).toMatch(/^P2 can play .* attack P1 or P1's fighters .* P1 can defend .* When P2 is done/);
  });

  it("follows the rules of the game: phases apart, no answers, other targets, abilities to use", () => {
    const g = createBattle(withRules({
      turn: TURN, responses: false,
      combat: { canAttack: ["opponent"], who: { here: null } },
    }));
    const s = startPosition(g, {}), text = (phase: number) => phaseOf(g, at(s, { phase })).text;
    expect(text(1)).toBe("P1 can play fighters and tricks, and use abilities. When P1 is done: \"go to fight\".");
    expect(text(2)).toBe("P1 can attack P2 with ready fighters. P2 can defend with tricks from their hand. When P1 is done: \"end turn\".");
  });

  it("says what happens by itself, and where nobody can do anything", () => {
    const g = createBattle(withRules({})), s = startPosition(g, {}), text = (phase: number) => phaseOf(g, at(s, { phase })).text;
    expect(text(0)).toMatch(/^As it starts \("you" is P1\): .*draw a card\. Nobody can play cards or attack\.$/);
    expect(text(2)).toBe("Nobody can play cards or attack.");
    expect(phaseOf(g, at(s, { phase: 3 }))).toEqual({ name: "Turn 1 · P1 · end of turn", text: "Nobody can play cards or attack." });
  });

  it("writes the plural of a type's name as English does", () => {
    expect(["fighter", "remedy", "ally", "relay", "torch", "wish", "hex", "boss"].map(plural))
      .toEqual(["fighters", "remedies", "allies", "relays", "torches", "wishes", "hexes", "bosses"]);
  });

  it("tells about the opening hands before the first turn", () => {
    const g = createBattle(withRules({}));
    expect(phaseOf(g, g.initialState())).toEqual({ name: "Before turn 1", text: "Both players draw their opening hand. Each may redraw it once." });
    const none = createBattle(withRules({ setup: { mulligan: null } }));
    expect(phaseOf(none, none.initialState()).text).toBe("Both players draw their opening hand.");
  });

  it("is the same for everybody, so it tells nothing about hidden cards", () => {
    const g = createBattle(withRules({}));
    for (const s of statesOf(g, 3, 200)) {
      expect(phaseOf(g, s, 0)).toEqual(phaseOf(g, s));
      expect(phaseOf(g, s, 1)).toEqual(phaseOf(g, s));
    }
  });
});
