import {
  chanceDistribution, results, sampleChance, type AnyGame, type Game, type PlayerId,
} from "../core/game.js";
import { pick, shuffle, type Rng } from "../core/rng.js";

/**
 * Agents are ruleset-agnostic: they only use the Game interface. Graded strength
 * (random < greedy < ab1 < ab2 …) is what lets us measure skill gradients and depth.
 *
 * An Agent is a factory; `createPlayer` makes a Player for one seat of one game, which
 * may keep memory across that game's decisions (tree reuse, beliefs about hidden cards).
 */
export interface Agent {
  readonly name: string;
  /** Receives true states even in hidden-information games (a strength upper bound). */
  readonly omniscient?: boolean;
  createPlayer<S, M, O>(game: Game<S, M, O>, seat: PlayerId, rng: Rng): Player<S, M, O>;
}

export interface Decision<M> {
  move: M;
  /** The agent's own estimate of its expected result in [0, 1] (e.g. its search value). */
  value?: number;
}

export interface Player<S, M, O = S> {
  /** `view` is the observation in hidden-information games, else the state. */
  decide(view: O | S): Decision<M>;
}

/** A full state to search from: the state itself, or a sample consistent with what `seat` sees. */
function fullState<S, M, O>(game: Game<S, M, O>, view: O | S, seat: PlayerId, rng: Rng): S {
  if (!game.observe) return view as S;
  if (!game.determinize) throw new Error(`${game.name}: observe() needs determinize() for search agents`);
  return game.determinize(view as O, seat, rng);
}

/** Expected result for `player` in [0, 1]: exact if terminal, else heuristic (0.5 without one). */
function stateValue<S, M>(game: Game<S, M, any>, s: S, player: PlayerId): number {
  const o = game.outcome(s);
  if (o) return results(o, game.teams)[player];
  return game.evaluate ? game.evaluate(s)[player] : 1 / game.numPlayers;
}

/** Turn a simple move-chooser into an Agent. */
function simpleAgent(
  name: string,
  choose: (game: AnyGame, s: any, seat: PlayerId, rng: Rng) => Decision<any>,
): Agent {
  return {
    name,
    createPlayer(game, seat, rng) {
      return { decide: (view) => choose(game, fullState(game, view, seat, rng), seat, rng) };
    },
  };
}

export const randomAgent: Agent = simpleAgent("random", (game, s, _seat, rng) => ({
  move: pick(rng, game.legalMoves(s)),
}));

/** One-ply lookahead: take a win if available, else the best heuristic position. */
export const greedyAgent: Agent = simpleAgent("greedy", (game, s, seat, rng) => {
  let best = -Infinity;
  let bestMoves: any[] = [];
  for (const m of game.legalMoves(s)) {
    const v = stateValue(game, game.applyMove(s, m), seat);
    if (v > best + 1e-9) { best = v; bestMoves = [m]; }
    else if (Math.abs(v - best) <= 1e-9) bestMoves.push(m);
  }
  return { move: pick(rng, bestMoves), value: best };
});

/** Heuristic leaves are scaled into ±0.91 so proven results (≈ ±1) always rank above them. */
const HEURISTIC_SHRINK = 0.9;

/**
 * Two-player alpha-beta (expectimax at chance nodes) to a fixed depth of player decisions.
 * Values are from the root player's view in [-1, 1]: proven results are ±(1 - ply/10⁴)
 * (faster wins score higher) and heuristic leaves are shrunk into ±0.91, so a proven
 * result always outranks a heuristic one and expectations over chance stay meaningful.
 * The reported value is (v + 1) / 2. `noise` perturbs leaf values so self-play games
 * differ. Moves are ordered by `game.moveHints` priority when available.
 */
export function alphaBetaAgent(depth: number, noise = 0.02): Agent {
  return simpleAgent(`ab${depth}`, (game, state, me, rng) => {
    if (game.numPlayers !== 2) throw new Error("alphaBetaAgent supports 2-player games only");
    const hints = game.moveHints?.bind(game);
    const ordered = (s: any): any[] => {
      const moves = game.legalMoves(s);
      if (!hints) return moves;
      const pri = moves.map((m) => hints(s, m).priority ?? 0);
      return moves.map((_, i) => i).sort((a, b) => pri[b] - pri[a]).map((i) => moves[i]);
    };
    const leaf = (s: any, n: number) => HEURISTIC_SHRINK * (2 * stateValue(game, s, me) - 1 + n);

    const search = (s: any, d: number, alpha: number, beta: number, ply: number): number => {
      const actor = game.actor(s);
      if (actor === null) return (2 * results(game.outcome(s)!, game.teams)[me] - 1) * (1 - ply * 1e-4);
      if (actor === "chance") {
        // Plain expectimax: chance nodes don't consume depth (even at the horizon) and aren't pruned.
        let v = 0;
        for (const { move, p } of chanceDistribution(game, s)) {
          v += p * search(game.applyMove(s, move), d, -Infinity, Infinity, ply + 1);
        }
        return v;
      }
      if (d === 0) return leaf(s, (rng() - 0.5) * noise);
      const moves = ordered(s);
      if (moves.length === 0) return leaf(s, 0);
      const maximizing = actor === me;
      let best = maximizing ? -Infinity : Infinity;
      for (const m of moves) {
        const v = search(game.applyMove(s, m), d - 1, alpha, beta, ply + 1);
        if (maximizing) { if (v > best) best = v; if (best > alpha) alpha = best; }
        else { if (v < best) best = v; if (best < beta) beta = best; }
        if (alpha >= beta) break;
      }
      return best;
    };

    // Root: shuffled so equally good moves are chosen at random.
    const moves = shuffle(rng, game.legalMoves(state).slice());
    let best = -Infinity;
    let bestMove = moves[0];
    for (const m of moves) {
      const v = search(game.applyMove(state, m), depth - 1, best, Infinity, 1);
      if (v > best) { best = v; bestMove = m; }
    }
    return { move: bestMove, value: Math.min(1, Math.max(0, (best + 1) / 2)) };
  });
}

/**
 * UCT Monte-Carlo Tree Search for any number of players. Chance nodes are sampled by
 * their weights (not chosen by UCT). Rollouts run `rolloutDepth` random plies and the
 * leaf is scored with game.evaluate when available (rolloutDepth 0 = evaluate directly).
 * Hidden information: one determinization per decision (ISMCTS comes in M1c).
 */
export function mctsAgent(iterations: number, rolloutDepth = 20, c = 1.2): Agent {
  interface Node {
    move: any;
    state: any;
    /** Player who made `move` (whose reward this node maximises); -1 for root and chance results. */
    mover: number;
    children: Node[];
    untried: any[] | null;
    /** For chance nodes: children by outcome index. */
    chanceKids?: (Node | undefined)[];
    visits: number;
    reward: number;
  }
  return simpleAgent(`mcts${iterations}`, (game, rootState, _seat, rng) => {
    const n = game.numPlayers;
    const rewardsOf = (s: any): number[] => {
      const o = game.outcome(s);
      if (o) return results(o, game.teams);
      return game.evaluate ? game.evaluate(s) : new Array(n).fill(1 / n);
    };
    const step = (s: any) => game.applyMove(s,
      game.actor(s) === "chance" ? sampleChance(game, s, rng) : pick(rng, game.legalMoves(s)));
    const newNode = (move: any, state: any, mover: number): Node =>
      ({ move, state, mover, children: [], untried: null, visits: 0, reward: 0 });

    const root = newNode(null, rootState, -1);
    root.untried = game.legalMoves(rootState).slice();
    if (root.untried.length === 1) return { move: root.untried[0] };

    for (let it = 0; it < iterations; it++) {
      const path: Node[] = [root];
      let node = root;
      // Selection + expansion: descend until a node is expanded or the game ends.
      for (;;) {
        const actor = game.actor(node.state);
        if (actor === null) break;
        if (actor === "chance") {
          const outcomes = chanceDistribution(game, node.state);
          let r = rng(), i = 0;
          while (i < outcomes.length - 1 && (r -= outcomes[i].p) >= 0) i++;
          node.chanceKids ??= new Array(outcomes.length);
          node = node.chanceKids[i] ??= newNode(outcomes[i].move, game.applyMove(node.state, outcomes[i].move), -1);
          path.push(node);
          continue;
        }
        if (node.untried === null) node.untried = game.legalMoves(node.state).slice();
        if (node.untried.length > 0) {
          const move = node.untried.splice(Math.floor(rng() * node.untried.length), 1)[0];
          const child = newNode(move, game.applyMove(node.state, move), actor);
          node.children.push(child);
          path.push(child);
          node = child;
          break;
        }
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
      // Rollout
      let s = node.state;
      for (let d = 0; d < rolloutDepth && game.actor(s) !== null; d++) s = step(s);
      const r = rewardsOf(s);
      // Backpropagation
      for (const p of path) {
        p.visits++;
        if (p.mover >= 0) p.reward += r[p.mover];
      }
    }
    let best = root.children[0];
    for (const ch of root.children) if (ch.visits > best.visits) best = ch;
    return { move: best.move, value: best.reward / best.visits };
  });
}

/** Wraps an agent so it is handed the true state even in hidden-information games. */
export function omniscientAgent(inner: Agent): Agent {
  return {
    name: `omni:${inner.name}`,
    omniscient: true,
    createPlayer(game, seat, rng) {
      // Hide observe/determinize so the inner agent searches the true state directly.
      const fullInfo = Object.create(game, { observe: { value: undefined }, determinize: { value: undefined } });
      return inner.createPlayer(fullInfo, seat, rng);
    },
  };
}

/**
 * Parse agent specs: "random", "greedy", "ab2", "mcts500", "mcts500r0", "omni:<spec>".
 * For MCTS, rN sets the random-rollout depth before the leaf is scored with
 * game.evaluate (r0 = evaluate the new node directly; default r20).
 */
export function agentFromSpec(spec: string): Agent {
  if (spec.startsWith("omni:")) return omniscientAgent(agentFromSpec(spec.slice(5)));
  if (spec === "random") return randomAgent;
  if (spec === "greedy") return greedyAgent;
  let m = /^ab(\d+)$/.exec(spec);
  if (m) return alphaBetaAgent(Number(m[1]));
  m = /^mcts(\d+)(?:r(\d+))?$/.exec(spec);
  if (m) {
    const agent = mctsAgent(Number(m[1]), m[2] === undefined ? 20 : Number(m[2]));
    return { ...agent, name: spec };
  }
  throw new Error(`Unknown agent spec "${spec}" (use random | greedy | abN | mctsN | mctsNrD | omni:<spec>)`);
}
