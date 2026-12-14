import type { Game, PlayerId } from "../core/game.js";
import { pick, shuffle, type Rng } from "../core/rng.js";

/**
 * An agent picks a move. Agents are ruleset-agnostic: they only use the Game interface.
 * Having agents of graded strength is what lets us measure "skill gradient"
 * (does playing better actually win more?), a key proxy for strategic depth.
 */
export interface Agent {
  readonly name: string;
  chooseMove<S, M>(game: Game<S, M>, state: S, rng: Rng): M;
}

export const randomAgent: Agent = {
  name: "random",
  chooseMove(game, state, rng) {
    return pick(rng, game.legalMoves(state));
  },
};

/** Value of a terminal or heuristic state for `player`, in [-1, 1]. */
function stateValue<S, M>(game: Game<S, M>, s: S, player: PlayerId): number {
  const o = game.outcome(s);
  if (o) return o.winner === null ? 0 : o.winner === player ? 1 : -1;
  return game.evaluate ? game.evaluate(s, player) : 0;
}

/** One-ply lookahead: take a win if available, else the best heuristic position. */
export const greedyAgent: Agent = {
  name: "greedy",
  chooseMove(game, state, rng) {
    const me = game.currentPlayer(state);
    let best = -Infinity;
    let bestMoves: any[] = [];
    for (const m of game.legalMoves(state)) {
      const v = stateValue(game, game.applyMove(state, m), me);
      if (v > best + 1e-9) { best = v; bestMoves = [m]; }
      else if (Math.abs(v - best) <= 1e-9) bestMoves.push(m);
    }
    return pick(rng, bestMoves);
  },
};

/**
 * Two-player negamax alpha-beta to a fixed depth using game.evaluate.
 * `noise` adds a little randomness to leaf values so self-play games differ.
 * Wins found sooner score slightly higher so the agent doesn't dawdle.
 */
export function alphaBetaAgent(depth: number, noise = 0.02): Agent {
  return {
    name: `ab${depth}`,
    chooseMove(game, state, rng) {
      if (game.numPlayers !== 2) throw new Error("alphaBetaAgent supports 2-player games only");
      // Invariant: search(s) returns the value of s from the point of view of
      // currentPlayer(s), including for terminal states. A child's value is therefore
      // negated only when the child's player differs (2 players), which also makes
      // compound turns (same player moves again) work.
      const search = (s: any, d: number, alpha: number, beta: number, ply: number): number => {
        const me = game.currentPlayer(s);
        const o = game.outcome(s);
        if (o) return o.winner === null ? 0 : (o.winner === me ? 1 : -1) * (10 - ply * 0.01);
        if (d === 0) return stateValue(game, s, me) + (rng() - 0.5) * noise;
        const moves = game.legalMoves(s);
        if (moves.length === 0) return stateValue(game, s, me);
        let best = -Infinity;
        for (const m of moves) {
          const child = game.applyMove(s, m);
          const sameMover = game.currentPlayer(child) === me;
          const v = sameMover
            ? search(child, d - 1, alpha, beta, ply + 1)
            : -search(child, d - 1, -beta, -alpha, ply + 1);
          if (v > best) best = v;
          if (best > alpha) alpha = best;
          if (alpha >= beta) break;
        }
        return best;
      };

      const moves = shuffle(rng, game.legalMoves(state).slice());
      const me = game.currentPlayer(state);
      let best = -Infinity;
      let bestMove = moves[0];
      for (const m of moves) {
        const child = game.applyMove(state, m);
        const sameMover = game.currentPlayer(child) === me;
        const v = sameMover
          ? search(child, depth - 1, best, Infinity, 1)
          : -search(child, depth - 1, -Infinity, -best, 1);
        if (v > best) { best = v; bestMove = m; }
      }
      return bestMove;
    },
  };
}

/**
 * UCT Monte-Carlo Tree Search. Works for any number of players; needs no heuristic,
 * but uses game.evaluate (if present) to score truncated rollouts, which makes it
 * far stronger on long games like chess variants.
 */
export function mctsAgent(iterations: number, rolloutDepth = 20, c = 1.2): Agent {
  interface Node {
    move: any;
    state: any;
    player: PlayerId; // player who made `move` (whose reward we maximise at this node)
    children: Node[];
    untried: any[] | null;
    visits: number;
    reward: number;
  }
  return {
    name: `mcts${iterations}`,
    chooseMove(game, rootState, rng) {
      const n = game.numPlayers;
      const rewardsOf = (s: any): number[] => {
        const o = game.outcome(s);
        if (o) {
          return Array.from({ length: n }, (_, p) =>
            o.winner === null ? 1 / n : o.winner === p ? 1 : 0);
        }
        if (!game.evaluate) return Array(n).fill(1 / n);
        return Array.from({ length: n }, (_, p) => (game.evaluate!(s, p) + 1) / 2);
      };
      const root: Node = {
        move: null, state: rootState, player: -1, children: [],
        untried: game.legalMoves(rootState), visits: 0, reward: 0,
      };
      if (root.untried!.length === 1) return root.untried![0];

      for (let it = 0; it < iterations; it++) {
        const path: Node[] = [root];
        let node = root;
        // Selection
        while (node.untried !== null && node.untried.length === 0 && node.children.length > 0) {
          const logN = Math.log(node.visits);
          let bestScore = -Infinity;
          let bestChild = node.children[0];
          for (const ch of node.children) {
            const score = ch.reward / ch.visits + c * Math.sqrt(logN / ch.visits);
            if (score > bestScore) { bestScore = score; bestChild = ch; }
          }
          node = bestChild;
          path.push(node);
        }
        // Expansion
        if (!game.outcome(node.state)) {
          if (node.untried === null) node.untried = game.legalMoves(node.state);
          if (node.untried.length > 0) {
            const i = Math.floor(rng() * node.untried.length);
            const move = node.untried.splice(i, 1)[0];
            const mover = game.currentPlayer(node.state);
            const child: Node = {
              move, state: game.applyMove(node.state, move), player: mover,
              children: [], untried: null, visits: 0, reward: 0,
            };
            node.children.push(child);
            node = child;
            path.push(node);
          }
        }
        // Rollout
        let s = node.state;
        for (let d = 0; d < rolloutDepth && !game.outcome(s); d++) {
          s = game.applyMove(s, pick(rng, game.legalMoves(s)));
        }
        const r = rewardsOf(s);
        // Backpropagation
        for (const p of path) {
          p.visits++;
          if (p.player >= 0) p.reward += r[p.player];
        }
      }
      let best = root.children[0];
      for (const ch of root.children) if (ch.visits > best.visits) best = ch;
      return best.move;
    },
  };
}

/**
 * Parse agent specs: "random", "greedy", "ab2", "mcts500", "mcts500r0".
 * For MCTS, rN sets the random-rollout depth before the leaf is scored with
 * game.evaluate (r0 = evaluate the new node directly; default r20).
 */
export function agentFromSpec(spec: string): Agent {
  if (spec === "random") return randomAgent;
  if (spec === "greedy") return greedyAgent;
  let m = /^ab(\d+)$/.exec(spec);
  if (m) return alphaBetaAgent(Number(m[1]));
  m = /^mcts(\d+)(?:r(\d+))?$/.exec(spec);
  if (m) {
    const agent = mctsAgent(Number(m[1]), m[2] === undefined ? 20 : Number(m[2]));
    return { ...agent, name: spec };
  }
  throw new Error(`Unknown agent spec "${spec}" (use random | greedy | abN | mctsN | mctsNrD)`);
}
