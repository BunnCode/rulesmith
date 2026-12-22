import { agentFromSpec } from "../agents/agents.js";
import { chanceDistribution, DEFAULT_MAX_PLIES, sampleChance, type AnyGame } from "../core/game.js";
import { deriveSeed, makeRng } from "../core/rng.js";
import { makeGame } from "../games/registry.js";
import { wilson } from "./stats.js";

/**
 * Rule activation (docs/measurement-strategy.md P7): how often does a rule change make any
 * difference to what happens in a game?
 *
 * The same game is played under rules A and rules B in lockstep. A policy (random moves by
 * default) chooses under A, chance is drawn under A, and the same move (by its text) is
 * made under B. Each rule set keeps its own positions. The games differ at the first ply
 * where B differs in what can be seen of the game's course:
 *  - who acts (a player, chance, or nobody because the game is over), and the result;
 *  - which moves are legal (for chance: which outcomes, with which probabilities).
 * Positions are never compared directly, so data a position merely stores (a card's
 * keyword list, say) counts only once it changes what happens. A change that never makes a
 * difference in these games is inert there; one that rarely does can only matter through
 * rare situations, unless bots react to it ahead of time (a searching bot sees rules before
 * they activate), so a large measured effect from a rule active in 0.5% of games is a red
 * flag. The probe runs both ways (the policy playing under A, then under B), because one
 * rule set can reach situations the other avoids.
 */

export type DiffKind = "actor" | "result" | "moves" | "chance";

export const DIFF_KINDS: Record<DiffKind, string> = {
  actor: "a different player (or chance) acts",
  result: "the game ends under one rule set only, or with a different result",
  moves: "a different set of legal moves (or chance outcomes)",
  chance: "the same chance outcomes with different probabilities",
};

export interface ActivationCounts {
  games: number;
  /** Plies played identically (up to the first difference, or the end). */
  plies: number;
  gamesDiffering: number;
  /** Games by the kind of their first difference (several kinds can appear at once). */
  byKind: Record<DiffKind, number>;
  /** For each game with a difference: the ply of its first one. */
  firstPly: number[];
  examples: { game: number; ply: number; kind: DiffKind; text: string }[];
}

export interface ActivationOptions {
  games: number;
  /** The policy that chooses the moves (an agent spec, every seat). Default "random". */
  agent?: string;
  seed?: number;
  /** Index of the first game (to run a probe in batches, then merge the counts). */
  from?: number;
  maxPlies?: number;
}

const MAX_EXAMPLES = 8;

/** Games chosen under `rulesA`, followed move for move under `rulesB`. */
export function probeActivation(family: string, rulesA: unknown, rulesB: unknown, opts: ActivationOptions): ActivationCounts {
  const gA = makeGame({ family, rules: rulesA });
  const gB = makeGame({ family, rules: rulesB });
  const agent = agentFromSpec(opts.agent ?? "random");
  const counts = emptyCounts();
  const from = opts.from ?? 0;
  for (let i = from; i < from + opts.games; i++) {
    const seed = deriveSeed(opts.seed ?? 1, i);
    const chance = makeRng(deriveSeed(seed, 0));
    const players = Array.from({ length: gA.numPlayers }, (_, p) => agent.createPlayer(gA, p, makeRng(deriveSeed(seed, p + 1))));
    let sA = gA.initialState(), sB = gB.initialState();
    let diff: Map<DiffKind, string> | null = null;
    let ply = 0;
    for (; ply < (opts.maxPlies ?? gA.maxPlies ?? DEFAULT_MAX_PLIES); ply++) {
      const d = compare(gA, sA, gB, sB);
      if (d.kinds.size) { diff = d.kinds; break; }
      const actor = gA.actor(sA);
      if (actor === null) break;
      const m = actor === "chance" ? sampleChance(gA, sA, chance)
        : players[actor].decide(gA.observe && !agent.omniscient ? gA.observe(sA, actor) : sA).move;
      const text = gA.moveToString(sA, m);
      sA = gA.applyMove(sA, m);
      sB = gB.applyMove(sB, d.movesB.get(text)!); // compare() checked that B has the same moves
    }
    counts.games++;
    counts.plies += ply;
    if (diff) {
      counts.gamesDiffering++;
      counts.firstPly.push(ply);
      for (const [k, text] of diff) {
        counts.byKind[k]++;
        if (counts.examples.length < MAX_EXAMPLES && !counts.examples.some((x) => x.kind === k)) counts.examples.push({ game: i, ply, kind: k, text });
      }
    }
  }
  return counts;
}

export function emptyCounts(): ActivationCounts {
  return { games: 0, plies: 0, gamesDiffering: 0, byKind: { actor: 0, result: 0, moves: 0, chance: 0 }, firstPly: [], examples: [] };
}

/** Counts of two batches together (batches of one probe: same rules, agent and seed). */
export function mergeCounts(a: ActivationCounts, b: ActivationCounts): ActivationCounts {
  const byKind = { ...a.byKind };
  for (const k of Object.keys(byKind) as DiffKind[]) byKind[k] += b.byKind[k];
  return {
    games: a.games + b.games, plies: a.plies + b.plies, gamesDiffering: a.gamesDiffering + b.gamesDiffering, byKind,
    firstPly: [...a.firstPly, ...b.firstPly],
    examples: [...a.examples, ...b.examples.filter((x) => !a.examples.some((y) => y.kind === x.kind))].slice(0, MAX_EXAMPLES),
  };
}

export interface ActivationSummary {
  games: number;
  /** Plies played identically under both rule sets. */
  plies: number;
  /** Share of games that differ at some ply, with a 95% interval. */
  gameShare: number;
  gameShareCI: [number, number];
  /** Share of games per kind of first difference. */
  kinds: { kind: DiffKind; label: string; share: number }[];
  /** Median ply of the first difference, in the games that have one. */
  firstPlyMedian: number | null;
  verdict: "inert" | "rare" | "common";
  examples: ActivationCounts["examples"];
}

/** Shares and a one-word reading of a probe's counts. "Rare" = in fewer than 5% of games. */
export function summarizeActivation(c: ActivationCounts): ActivationSummary {
  const sorted = [...c.firstPly].sort((a, b) => a - b);
  const gameShare = c.games ? c.gamesDiffering / c.games : 0;
  return {
    games: c.games,
    plies: c.plies,
    gameShare,
    gameShareCI: wilson(c.gamesDiffering, c.games),
    kinds: (Object.keys(c.byKind) as DiffKind[]).filter((k) => c.byKind[k] > 0)
      .map((k) => ({ kind: k, label: DIFF_KINDS[k], share: c.byKind[k] / Math.max(1, c.games) })),
    firstPlyMedian: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    verdict: c.gamesDiffering === 0 ? "inert" : gameShare < 0.05 ? "rare" : "common",
    examples: c.examples,
  };
}

// ---------------------------------------------------------------------------------------

/** What can be seen of the game at this ply under each rule set, and B's moves by text. */
function compare(gA: AnyGame, sA: unknown, gB: AnyGame, sB: unknown): { kinds: Map<DiffKind, string>; movesB: Map<string, unknown> } {
  const kinds = new Map<DiffKind, string>();
  const movesB = new Map<string, unknown>();
  const actorA = gA.actor(sA), actorB = gB.actor(sB);
  if (actorA !== actorB) kinds.set("actor", `${who(actorA)} acts under A, ${who(actorB)} under B`);
  const oA = gA.outcome(sA), oB = gB.outcome(sB);
  if (JSON.stringify(oA?.scores ?? null) !== JSON.stringify(oB?.scores ?? null)) {
    kinds.set("result", `result ${oA ? JSON.stringify(oA.scores) : "none yet"} under A, ${oB ? JSON.stringify(oB.scores) : "none yet"} under B`);
  }
  if (actorA === null || actorB === null || kinds.size) return { kinds, movesB };
  const textA = gA.legalMoves(sA).map((m) => gA.moveToString(sA, m));
  for (const m of gB.legalMoves(sB)) movesB.set(gB.moveToString(sB, m), m);
  const onlyA = textA.filter((t) => !movesB.has(t)), onlyB = [...movesB.keys()].filter((t) => !textA.includes(t));
  if (onlyA.length || onlyB.length) {
    kinds.set("moves", [onlyA.length ? `only under A: ${list(onlyA)}` : "", onlyB.length ? `only under B: ${list(onlyB)}` : ""].filter(Boolean).join("; "));
  } else if (actorA === "chance") {
    const pA = new Map(chanceDistribution(gA, sA).map((x) => [gA.moveToString(sA, x.move), x.p]));
    const differs = chanceDistribution(gB, sB).some((x) => Math.abs((pA.get(gB.moveToString(sB, x.move)) ?? 0) - x.p) > 1e-12);
    if (differs) kinds.set("chance", "chance outcomes have different probabilities");
  }
  return { kinds, movesB };
}

const who = (a: number | "chance" | null) => (a === null ? "nobody (game over)" : a === "chance" ? "chance" : `P${a + 1}`);
const list = (xs: string[]) => (xs.length > 4 ? `${xs.slice(0, 4).join(", ")} …(${xs.length})` : xs.join(", "));
