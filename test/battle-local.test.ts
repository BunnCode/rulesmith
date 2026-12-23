import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sampleChance } from "../src/core/game.js";
import { makeRng, pick } from "../src/core/rng.js";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle, type BattleGame } from "../src/games/battle/engine.js";
import { mergeFiles } from "../src/games/battle/files.js";
import { runScenario } from "../src/games/battle/scenario.js";
import type { BState } from "../src/games/battle/state.js";
import { isFolder, readFolder } from "../src/node/rulesets.js";
import { soak } from "../src/sim/soak.js";
import { checkClicks, checkNoLeak, checkTexts } from "./conformance.js";
import { move, plain, statesOf } from "./battle-helpers.js";

/**
 * The games in `rulesets/battle/local-*`, which git ignores because they hold real cards (CLAUDE.md, "Content
 * rule"). So no name from them stands here, and on another PC these tests are skipped.
 */

const SAVED = "rulesets/battle";
/** Looked for even when they are missing, so that a run says what it left out. */
const EXPECTED = ["local-magic", "local-flesh-and-blood"];
const found = existsSync(SAVED) ? readdirSync(SAVED).filter((name) => name.startsWith("local-") && isFolder(join(SAVED, name))) : [];

for (const name of new Set([...EXPECTED, ...found])) {
  const dir = `${SAVED}/${name}`;
  if (!found.includes(name)) {
    it.skip(`${dir} is missing: real cards are not in git`, () => {});
    continue;
  }
  describe(dir, () => checkFolder(dir));
}

function checkFolder(dir: string): void {
  const { rules, origin, scenarios, problems } = mergeFiles(readFolder(dir));
  const checked = checkBattle(rules, origin);

  it("has no problems and no warnings", () => {
    expect([...problems, ...checked.problems, ...checked.warnings].map(issueText)).toEqual([]);
  });

  it("has a scenario for every card and token", () => {
    const shown = new Set(scenarios.map((s) => s.card));
    expect(Object.keys(rules.cards as object).filter((card) => !shown.has(card))).toEqual([]);
  });

  // The rest needs a game that works; without one, the first test says what is wrong.
  if (!checked.battle) return;
  const game = createBattle(checked.battle);

  it("does what its scenarios say", () => {
    const failing = scenarios.flatMap(({ file, ...s }) => runScenario(game, s).map((why) => `${file}, "${s.name}": ${why}`));
    expect(failing).toEqual([]);
  });

  it("keeps to the rules for every game, over three random games", () => {
    const states = statesOf(game, 3, 2000);
    checkTexts(game, states);
    checkNoLeak(game, states);
    checkClicks(game, states);
    states.forEach((s, i) => {
      for (const p of [0, 1] as const) {
        const seen = game.observe!(s, p);
        expect(plain(game.observe!(game.determinize!(seen, p, makeRng(i)), p)), `state ${i}, player ${p}`).toBe(plain(seen));
      }
    });
    expect(soak(game, { games: 3, seed: 1 }).problems).toEqual([]);
  });

  it("tells the other player nothing by a move that they would also see in a hand that they imagine", () => {
    let compared = 0;
    for (let n = 0; n < 6; n++) {
      const rng = makeRng(n);
      let s = game.initialState();
      for (let i = 0; i < 250 && game.actor(s) !== null; i++) {
        const p = game.actor(s), m = p === "chance" ? sampleChance(game, s, rng) : pick(rng, game.legalMoves(s)), text = game.moveToString(s, m);
        if (typeof p === "number" && game.logText!(s, m, 1 - p) === text) {
          const viewer = 1 - p as 0 | 1, other = game.determinize!(game.observe!(s, viewer), viewer, makeRng(i));
          if (textsAt(game, other).includes(text)) {                             // else they learn that this card was there
            compared++;
            const after = (at: BState) => plain(game.observe!(unanswered(game, game.applyMove(at, move(game, at, text)), viewer), viewer));
            expect(after(other), `game ${n}, move ${i}: ${text}`).toBe(after(s));
          }
        }
        s = game.applyMove(s, m);
      }
    }
    expect(compared).toBeGreaterThan(100);
  });
}

const textsAt = (game: BattleGame, s: BState) => game.legalMoves(s).map((m) => game.moveToString(s, m));

/** The state once the other player has said no to all that only their hidden cards let them do, as if they had none. */
function unanswered(game: BattleGame, s: BState, viewer: 0 | 1): BState {
  const head = s.queue[0], secret = head?.t === "choose" && head.offered && game.battle.asks[head.ask].secret;
  if (game.actor(s) !== 1 - viewer) return s;
  const no = secret ? "no" : textsAt(game, s).find((t) => t === "pass");
  return no ? unanswered(game, game.applyMove(s, move(game, s, no)), viewer) : s;
}
