import { DEFAULT_MAX_PLIES, sampleChance, type AnyGame, type Outcome } from "../core/game.js";
import { deriveSeed, keyedStreams, makeRng, pick } from "../core/rng.js";
import { replayMoves } from "./replay.js";

/** Random games that look for mistakes in a game's rules or in its engine. */

export interface SoakResult {
  games: number;
  /** Moves and chance steps of all games. */
  steps: number;
  /** How long the games took, with their move texts, but without looking for problems and replaying them. */
  ms: number;
  /** How many games ended for each reason. */
  reasons: Record<string, number>;
  /** At most one for each game: it broke, never ended, had two moves with one text, or can't be replayed. */
  problems: string[];
}

/** Plays `games` random games, on the seeds from `seed` on, and replays each. */
export function soak(game: AnyGame, o: { games: number; seed: number }): SoakResult {
  const out: SoakResult = { games: o.games, steps: 0, ms: 0, reasons: {}, problems: [] };
  for (let seed = o.seed; seed < o.seed + o.games; seed++) {
    const played: Played = { states: [], moves: [] }, start = performance.now();
    try {
      try {
        playAtRandom(game, seed, played);
      } finally {
        out.ms += performance.now() - start;
        out.steps += played.moves.length;
      }
      const { reason } = checkGame(game, played);
      out.reasons[reason] = (out.reasons[reason] ?? 0) + 1;
    } catch (e) {
      out.problems.push(`seed ${seed}: ${(e as Error).message}`);
    }
  }
  return out;
}

/** The state before each move, then the last one; and the text of each move. */
interface Played { states: any[]; moves: string[] }

/** Fills `played` with a game of random moves. Chance does the same as in every other game on this seed. */
function playAtRandom(game: AnyGame, seed: number, { states, moves }: Played): void {
  const chance = keyedStreams(deriveSeed(seed, 0)), rng = makeRng(deriveSeed(seed, 1)), most = game.maxPlies ?? DEFAULT_MAX_PLIES;
  try {
    let s = game.initialState();
    states.push(s);
    for (let actor = game.actor(s); actor !== null && moves.length < most; actor = game.actor(s)) {
      const m = actor === "chance" ? sampleChance(game, s, chance(game.chanceKey?.(s) ?? "")) : pick(rng, game.legalMoves(s));
      const text = game.moveToString(s, m);
      s = game.applyMove(s, m);
      states.push(s);
      moves.push(text);
    }
  } catch (e) {
    throw new Error(`step ${moves.length + 1}: ${(e as Error).message}`);
  }
}

/** Throws the first thing that is wrong with a game that was played; gives how it ended. */
function checkGame(game: AnyGame, { states, moves }: Played): Outcome {
  const last = states.at(-1), ending = game.outcome(last);
  if (game.actor(last) !== null) throw new Error(`no ending after ${moves.length} steps`);
  if (!ending) throw new Error(`nobody can act after ${moves.length} steps, but the game has no outcome`);
  states.forEach((s, i) => {
    const texts = new Set<string>();
    for (const m of game.legalMoves(s)) {
      const text = game.moveToString(s, m);
      if (texts.has(text)) throw new Error(`step ${i + 1}: two moves are called "${text}"`);
      texts.add(text);
    }
  });
  let again: Outcome | null;
  try {
    again = game.outcome(replayMoves(game, moves).states.at(-1));
  } catch (e) {
    throw new Error(`replay: ${(e as Error).message}`);
  }
  const [first, second] = [ending, again].map((o) => JSON.stringify(o));
  if (first !== second) throw new Error(`the replay ends with ${second}, not with ${first}`);
  return ending;
}
