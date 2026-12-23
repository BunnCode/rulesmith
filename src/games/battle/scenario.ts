import { sampleChance } from "../../core/game.js";
import { deriveSeed, keyedStreams } from "../../core/rng.js";
import { checkScenario, issueText } from "./check.js";
import { settle, type BattleGame } from "./engine.js";
import type { Scenario } from "./format.js";
import { refText } from "./moves.js";
import { change, EVERYONE, emptyState, newCard, putInHand, putOnTable, type BState, type Player } from "./state.js";
import { num } from "./values.js";
import { inPlay, listed, namesIn } from "./zones.js";

/** Small tests of a game's rules: a position, some moves, and how it must stand afterwards. */

const SEATS = [["you", 0], ["opponent", 1]] as const;

/** The state that a scenario starts from. Left out: life as in the rules, no resources, nothing in any other zone, and the seat's whole deck. */
export function startPosition(game: BattleGame, start: any = {}): BState {
  const b = game.battle, s = emptyState(b);
  const defOf = (name: string): number => {
    const def = b.index.get(name);
    if (def === undefined) throw new Error(`unknown card "${name}"`);
    return def;
  };
  s.turn = start.turn ?? 1;
  s.active = (s.turn - 1) % 2 as Player;
  s.phase = b.phases.findIndex((phase) => (start.phase === undefined ? phase.act : phase.name === start.phase));
  if (s.phase < 0) throw new Error(`unknown phase "${start.phase}"`);
  // The game would move on at once, and what the phase does as it starts would be left out.
  const { act, combat, respond } = b.phases[s.phase];
  if (!act && !combat && !respond) throw new Error(`a scenario can't start in phase "${start.phase}", because nobody can act or attack there`);
  for (const [seat, p] of SEATS) {
    const side = s.sides[p];
    for (const [key, value] of Object.entries<any>(start[seat] ?? {})) {
      if (key === "note") continue;
      if (key === "life") side.life = value;
      else if (Object.hasOwn(b.noResources, key)) side.resources[key] = value;
      else if (key === "deck") {
        side.deck = b.cards.map(() => 0);
        for (const name of value) side.deck[defOf(name)]++;
      } else if (key === "hand") {
        for (const name of value) putInHand(s, p, newCard(s, p, defOf(name), 1 << p));
      } else if (key === "discard" || Object.hasOwn(side.piles, key)) {
        const refs = value.map((name: string) => newCard(s, p, defOf(name), EVERYONE));
        if (key === "discard") side.discard = refs;
        else side.piles = { ...side.piles, [key]: refs };
      } else if (key === "table") {
        for (const item of value) {
          const { card, ready = true, damage = 0, new: fresh = false } = typeof item === "string" ? { card: item } : item;
          const ref = newCard(s, p, defOf(card), EVERYONE);
          putOnTable(s, ref);
          change(s, ref, { ready, damage, arrived: fresh ? s.turn : 0 });
        }
      } else throw new Error(`unknown field "${key}"`);
    }
  }
  settle(b, s);
  return s;
}

/** Plays a scenario and says what went wrong; [] if it passed. */
export function runScenario(game: BattleGame, scenario: Scenario): string[] {
  const wrong = checkScenario(game.rules, scenario).map(issueText);
  if (wrong.length) return wrong;
  let where = "start";
  try {
    let s = startPosition(game, scenario.start);
    const chance = keyedStreams(deriveSeed(1, 0));
    const texts = () => game.legalMoves(s).map((m) => game.moveToString(s, m));
    const play = (at: number) => { s = game.applyMove(s, game.legalMoves(s)[at]); };
    const roll = () => { s = game.applyMove(s, sampleChance(game, s, chance(game.chanceKey!(s)))); };
    /** Lets the others go on: the place of `pass` or `done` among the moves, or -1. */
    const giveWay = (legal: string[]) => legal.findIndex((t) => t === "pass" || t === "done");
    const choices = (legal: string[]) => (s.outcome ? `the game is over (${s.outcome.reason})` : `legal: ${legal.join(", ")}`);

    let before = "";                                                             // what was legal when the others began to go on
    for (let i = 0; i < scenario.moves.length;) {
      const text = scenario.moves[i], legal = texts(), at = legal.indexOf(text);
      if (at >= 0) {
        where = `move ${++i} ("${text}")`;
        play(at);
        before = "";
      } else if (game.actor(s) === "chance") roll();
      else if (giveWay(legal) >= 0) {
        before ||= `${choices(legal)}; after passing, `;
        play(giveWay(legal));
      } else return [`move ${i + 1}: "${text}" isn't legal; ${before}${choices(legal)}`];
    }

    while (game.actor(s) === "chance") roll();
    const legal = texts();
    for (const text of scenario.legal ?? []) if (!legal.includes(text)) wrong.push(`legal: "${text}" isn't legal; ${choices(legal)}`);
    for (const text of scenario.notLegal ?? []) if (legal.includes(text)) wrong.push(`notLegal: "${text}" is legal`);

    // What is under way comes to its end before the result is looked at. If nothing is, passing would only lead to the next phase.
    while (s.queue.length || s.stack.length || s.combat) {
      if (game.actor(s) === "chance") roll();
      else {
        const at = giveWay(texts());
        if (at < 0) break;
        play(at);
      }
    }
    return [...wrong, ...differences(game, s, scenario.expect ?? {})];
  } catch (e) {
    return [...wrong, `${where}: ${(e as Error).message}`];                      // that move, or what followed from it
  }
}

function differences(game: BattleGame, s: BState, expected: any): string[] {
  const b = game.battle, out: string[] = [];
  const compare = (what: string, want: unknown, got: unknown) => {
    if (want !== got) out.push(`${what}: expected ${want}, got ${got ?? "none yet"}`);
  };
  const list = (names: string[]) => [...names].sort().join(", ") || "nothing";
  for (const [seat, p] of SEATS) {
    const { life, resources } = s.sides[p];
    for (const [key, want] of Object.entries<any>(expected[seat] ?? {})) {
      if (key === "note") continue;
      if (listed(b.zones).includes(key)) {
        const names = namesIn(b, s, p, key);
        if (Array.isArray(want)) compare(`${seat} ${key}`, list(want), list(names));
        else compare(`${seat} ${key}`, want, names.length);
      } else compare(`${seat} ${key}`, want, key === "life" ? life : resources[key]);
    }
  }
  for (const [name, wants] of Object.entries<any>(expected.cards ?? {})) {
    if (name === "note") continue;
    const ref = inPlay(s).find((r) => refText(b, s, r, 0) === name);
    if (ref === undefined) {
      out.push(`${name}: not in play`);
      continue;
    }
    for (const [key, want] of Object.entries(wants)) {
      if (key !== "note") compare(`${name} ${key}`, want, key === "ready" ? s.cards[ref]!.ready : num(b, s, ref, key));
    }
  }
  if (expected.winner) compare("winner", expected.winner, s.outcome && ["opponent", "draw", "you"][s.outcome.scores[0] * 2]);
  if (s.outcome && !expected.winner && !expected.ending) out.push(`the game is over (${s.outcome.reason}), but neither "winner" nor "ending" is expected`);
  if (expected.ending) compare("ending", expected.ending, s.outcome?.reason);
  return out;
}
