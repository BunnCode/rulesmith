import type { Game, GameView } from "../core/game.js";
import { makeRng } from "../core/rng.js";

/**
 * Replaying saved games. Records store each ply as `moveToString` text (chance outcomes
 * included), so a game is rebuilt from `initialState()` by finding, at every ply, the one
 * legal move whose text matches. This needs move texts to be unique per state, which
 * `moveTextCollisions` checks for any family.
 */

export class ReplayError extends Error {
  constructor(readonly ply: number, message: string) {
    super(message);
  }
}

/** The state after every ply (index 0 = the start) and the move objects that were played. */
export function replayMoves<S, M>(game: Game<S, M, any>, moves: string[]): { states: S[]; played: M[] } {
  let s = game.initialState();
  const states = [s];
  const played: M[] = [];
  moves.forEach((text, i) => {
    if (game.actor(s) === null) throw new ReplayError(i + 1, `ply ${i + 1} (${text}): the game was already over`);
    const matches = game.legalMoves(s).filter((m) => game.moveToString(s, m) === text);
    if (matches.length !== 1) {
      throw new ReplayError(i + 1, matches.length
        ? `ply ${i + 1}: "${text}" matches ${matches.length} legal moves (move texts must be unique)`
        : `ply ${i + 1}: "${text}" is not a legal move here (record from other code or rules?)`);
    }
    played.push(matches[0]);
    s = game.applyMove(s, matches[0]);
    states.push(s);
  });
  return { states, played };
}

/** What to draw for a state: the family's `view`, else its text `render`, else a placeholder. */
export function viewOf<S, M>(game: Game<S, M, any>, s: S, lastMove?: M | null, viewer?: number): GameView {
  if (game.view) return game.view(s, lastMove ?? undefined, viewer);
  return { kind: "text", text: game.render ? game.render(s) : "(this family has no view or render)" };
}

/** One view per position of a recorded game (index 0 = the start). */
export function replayViews<S, M>(game: Game<S, M, any>, moves: string[]): GameView[] {
  const { states, played } = replayMoves(game, moves);
  return states.map((s, i) => viewOf(game, s, i > 0 ? played[i - 1] : null));
}

/** The texts that more than one legal move (or chance outcome) of this state has. */
export function duplicateTexts<S, M>(game: Game<S, M, any>, s: S): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const m of game.legalMoves(s)) {
    const text = game.moveToString(s, m);
    if (seen.has(text)) out.push(text);
    seen.add(text);
  }
  return out;
}

/**
 * Conformance check for any family: play random games and report every state where two
 * legal moves (or chance outcomes) share a text, which would make replays ambiguous.
 */
export function moveTextCollisions<S, M>(game: Game<S, M, any>, seed: number, games: number, maxPlies = 300): string[] {
  const rng = makeRng(seed);
  const problems: string[] = [];
  for (let g = 0; g < games && problems.length < 10; g++) {
    let s = game.initialState();
    for (let ply = 0; ply < maxPlies && game.actor(s) !== null; ply++) {
      const legal = game.legalMoves(s);
      for (const t of duplicateTexts(game, s)) problems.push(`game ${g} ply ${ply}: duplicate move text "${t}"`);
      s = game.applyMove(s, legal[Math.floor(rng() * legal.length)]);
    }
  }
  return problems;
}
