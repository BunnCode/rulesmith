import {
  raceOutcome, type ProfileItem, type ProfileOptions, type ProfileSection, type RuleProfile,
} from "../../core/profile.js";
import type { RaceRules } from "./rules.js";

/**
 * Rule profile of a race ruleset (docs/measurement-strategy.md P1, P4).
 *  - interaction and lint: whether players can affect each other at all, and knobs that
 *    can never do anything under these rules;
 *  - dice facts: bonus-turn and entry odds per roll (exact);
 *  - the race played alone: without interaction each player's number of turns is a
 *    one-player problem, solved exactly over every token position, both for the policy
 *    that finishes fastest on average and for random moves. That gives the first-mover
 *    share, the game length, the draw rate at the turn limit and how much better play
 *    beats random moves. Exact game values when the rules have no interaction; a model
 *    (hits and blockades ignored) when they do.
 */

/** Largest solo race solved by default: token states × distinct rolls (ProfileOptions.budget overrides). */
const DEFAULT_BUDGET = 250_000;

export function raceProfile(rules: RaceRules, opts: ProfileOptions = {}): RuleProfile {
  const t0 = Date.now();
  const inter = interactionOf(rules);
  const solo = soloRace(rules, opts.budget ?? DEFAULT_BUDGET);
  const sections: ProfileSection[] = [
    interactionSection(rules, inter),
    diceSection(rules),
    raceSection(rules, inter, solo),
  ];
  return { sections, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------------------
// Rolls and interaction.

export interface Roll {
  /** Sorted dice. */
  dice: number[];
  p: number;
  /** The roller rolls again after this roll. */
  bonus: boolean;
}

/** Distinct rolls (sorted dice) with their probabilities, as the engine's chance node. */
export function raceRolls(r: RaceRules): Roll[] {
  const out = new Map<string, Roll>();
  const total = r.faces ** r.dice;
  const rec = (prefix: number[]) => {
    if (prefix.length === r.dice) {
      const dice = [...prefix].sort((a, b) => a - b);
      const k = dice.join("-");
      const e = out.get(k);
      if (e) e.p += 1 / total;
      else out.set(k, { dice, p: 1 / total, bonus: isBonus(r, dice) });
      return;
    }
    for (let f = 1; f <= r.faces; f++) rec([...prefix, f]);
  };
  rec([]);
  return [...out.values()];
}

function isBonus(r: RaceRules, dice: number[]): boolean {
  if (r.bonusTurn === "doubles") return dice.length >= 2 && dice.every((x) => x === dice[0]);
  if (r.bonusTurn === "highest") return dice.includes(r.faces);
  return false;
}

interface Interaction {
  /** Track cells where a token can be hit (0 when hitting is off). */
  hitCells: number;
  hits: boolean;
  blocks: boolean;
  any: boolean;
}

function interactionOf(r: RaceRules): Interaction {
  const safe = new Set(r.safeCells);
  let hitCells = 0;
  if (r.hitting) for (let c = 1; c <= r.trackLength; c++) if (!safe.has(c)) hitCells++;
  const hits = hitCells > 0;
  const blocks = r.blockades && r.tokens >= 2;
  return { hitCells, hits, blocks, any: hits || blocks };
}

function interactionSection(r: RaceRules, x: Interaction): ProfileSection {
  const items: ProfileItem[] = [];
  const warn = (text: string) => items.push({ level: "warn", text });
  const info = (text: string) => items.push({ level: "info", text });
  if (x.hits) info(`Hitting: landing on an opponent's token sends it back to the start, on ${x.hitCells} of ${r.trackLength} cells${r.safeCells.length ? ` (safe: ${[...new Set(r.safeCells)].sort((a, b) => a - b).join(", ")})` : ""}.`);
  if (x.blocks) info("Blockades: two or more tokens of one player on a cell stop the opponent from landing on it or passing it.");
  if (!x.any) info("No interaction: neither player can ever affect the other, so the race below is the whole game and its numbers are exact game values.");
  // Knobs that can never do anything.
  if (r.hitting && !x.hits) warn("Hitting is on, but every cell is safe: no token can ever be hit.");
  if (!r.hitting && r.safeCells.length) warn("Safe cells do nothing while hitting is off.");
  if (r.blockades && r.tokens < 2) warn("Blockades need two tokens of one player on a cell; with one token each they never form.");
  if (r.dice === 1 && !r.splitDice) info("With one die, summed and split dice are the same rule.");
  if (new Set(r.safeCells).size < r.safeCells.length) info("Some safe cells are listed twice.");
  if (r.exactFinish && !r.splitDice && r.dice >= 2) {
    const stuck = r.dice - 1;
    warn(`Exact finish with summed dice: the smallest move is ${r.dice}, so a token on the last ${stuck === 1 ? "cell" : `${stuck} cells`} can never finish${x.hits ? " unless it is hit back" : ""}. Games where that happens end only at the turn limit.`);
  }
  if (r.bonusTurn === "highest" && r.enterOn === "highest") info("Every roll that lets a token enter also gives a bonus turn.");
  return {
    id: "interaction",
    title: "Interaction and inert rules",
    note: "Whether the players can affect each other at all, and rule settings that can never change a game.",
    kind: "rule",
    method: "exact",
    assumptions: [],
    items,
  };
}

function diceSection(r: RaceRules): ProfileSection {
  const rolls = raceRolls(r);
  const mean = (r.dice * (r.faces + 1)) / 2;
  const pips = r.tokens * (r.trackLength + 1);
  const rows: (string | number | null)[][] = [
    ["Cells to travel per player", pips],
    ["Mean pips per roll", mean],
  ];
  if (r.bonusTurn !== "none") {
    const pb = rolls.filter((x) => x.bonus).reduce((a, x) => a + x.p, 0);
    rows.push([`Rolls that give a bonus turn (${r.bonusTurn})`, pctText(pb)]);
  }
  if (r.enterOn === "highest") {
    const pe = 1 - ((r.faces - 1) / r.faces) ** r.dice;
    rows.push([`Rolls that let a token enter (a ${r.faces} showing)`, pctText(pe)]);
    rows.push(["Mean rolls to enter the first token", 1 / pe]);
  }
  return {
    id: "dice",
    title: "Dice and track",
    note: "Exact per-roll odds of the dice rules.",
    kind: "rule",
    method: "exact",
    assumptions: [],
    table: { columns: ["", "value"], formats: ["text", "num"], rows },
  };
}

// ---------------------------------------------------------------------------------------
// The race played alone: an exact single-player solve over token positions.

/** One policy's clock: when a player finishes, counted in their own turns. */
export interface Clock {
  /** P(finishing on own turn t), at index t - 1 (a turn includes its bonus rolls). */
  pT: number[];
  /** Expected plies (rolls and token moves) spent in own turn t, at index t - 1, counting 0 once finished. */
  plies: number[];
  /** P(never finishing): a token that gets stuck for good (the turn limit is applied later, by raceBetween). */
  never: number;
  /** Expected own turns (Infinity if some games never finish). */
  mean: number;
}

export interface SoloRace {
  /** Token positions solved (multisets of positions per player). */
  states: number;
  /** The policy that minimises the expected number of own turns. */
  best: Clock;
  /** A player choosing uniformly among the legal moves at every ply (the `random` agent). */
  random: Clock;
  /** P(finishing on own roll k) at k - 1, for each policy; differs from pT only with bonus turns. */
  bestRolls: number[];
  randomRolls: number[];
  /** Fewest rolls in which a player can finish (the best rolls, played well). */
  fewest: number;
  /** A token can get stuck for good whatever the player does, so expected turns are infinite. */
  stuck: boolean;
  /** Share of a well-playing player's rolls after which more than one position can be reached. */
  choiceShare: number;
}

/**
 * Solve one player's race alone, as if the opponent's tokens were not on the track: the
 * engine's movement rules (entry roll, exact finish, split or summed dice, bonus turns,
 * forced moves) without hits and blockades. Returns null if the state space is above
 * `budget` (token states × distinct rolls).
 */
export function soloRace(r: RaceRules, budget = DEFAULT_BUDGET): SoloRace | { tooLarge: number } {
  const L = r.trackLength, n = r.tokens, F = L + 1, B = L + 2;
  const rolls = raceRolls(r);
  const nR = rolls.length;
  const count = binom(B + n - 1, n);
  if (count * nR > budget) return { tooLarge: count * nR };

  // Every multiset of token positions (0 = start, F = finished), sorted ascending, ordered by
  // decreasing progress: a move always adds progress, so successors come first.
  const states: number[][] = [];
  const gen = (prefix: number[], min: number) => {
    if (prefix.length === n) { states.push(prefix.slice()); return; }
    for (let v = min; v <= F; v++) { prefix.push(v); gen(prefix, v); prefix.pop(); }
  };
  gen([], 0);
  const progress = (s: number[]) => s.reduce((a, b) => a + b, 0);
  states.sort((a, b) => progress(b) - progress(a));
  const enc = (pos: number[]) => { let k = 0; for (let i = n - 1; i >= 0; i--) k = k * B + pos[i]; return k; };
  const idOf = new Map<number, number>();
  states.forEach((s, i) => idOf.set(enc(s), i));
  const nS = states.length;
  const DONE = 0; // every token finished: the most progress
  const START = nS - 1;

  const target = (from: number, d: number, roll: number[]): number => {
    if (from === 0 && r.enterOn === "highest" && !(r.splitDice ? d === r.faces : roll.includes(r.faces))) return -1;
    const to = from + d;
    if (to > F) return r.exactFinish ? -1 : F;
    return to;
  };

  // Where one roll can leave the tokens, as flat triples [end state, probability under random
  // moves, mean plies to get there]. Legal moves are distinct (die value, token position) pairs,
  // as in the engine; pos and dice are sorted. Positions after the first move are memoised by
  // (positions, dice left): with split dice the same ones recur from many starts and rolls.
  let roll: number[] = [];
  const memo = new Map<number, number[]>();
  const DK = (r.faces + 1) ** r.dice;
  const diceKey = (dice: number[]) => { let k = 0; for (const d of dice) k = k * (r.faces + 1) + d; return k; };
  const DONE_OUT = [DONE, 1, 0];
  function outcomes(pos: number[], dice: number[], first: boolean): number[] {
    if (pos[0] === F) return DONE_OUT;
    const key = first ? 0 : enc(pos) * DK + diceKey(dice);
    if (!first) { const hit = memo.get(key); if (hit) return hit; }
    const mf: number[] = [], md: number[] = [];
    for (let a = 0; a < dice.length; a++) {
      if (a > 0 && dice[a] === dice[a - 1]) continue;
      for (let b = 0; b < n; b++) {
        if ((b > 0 && pos[b] === pos[b - 1]) || pos[b] > L) continue;
        if (target(pos[b], dice[a], roll) >= 0) { mf.push(pos[b]); md.push(dice[a]); }
      }
    }
    let res: number[];
    if (!mf.length) res = [idOf.get(enc(pos))!, 1, 0];
    else {
      res = [];
      const k = mf.length;
      for (let j = 0; j < k; j++) {
        const next = pos.slice();
        next[next.indexOf(mf[j])] = target(mf[j], md[j], roll);
        next.sort((x, y) => x - y);
        const rest = dice.slice();
        rest.splice(rest.indexOf(md[j]), 1);
        const sub = outcomes(next, rest, false);
        for (let t = 0; t < sub.length; t += 3) {
          const e = sub[t], w = sub[t + 1] / k, pl = sub[t + 2] + 1;
          let u = 0;
          while (u < res.length && res[u] !== e) u += 3;
          if (u === res.length) res.push(e, w, w * pl); else { res[u + 1] += w; res[u + 2] += w * pl; }
        }
      }
      for (let u = 0; u < res.length; u += 3) res[u + 2] /= res[u + 1];
    }
    if (!first) memo.set(key, res);
    return res;
  }
  const ends = (start: number[], dice: number[]): number[] => {
    roll = dice;
    return outcomes(start, r.splitDice ? dice.slice() : [dice.reduce((a, b) => a + b, 0)], true);
  };

  // H = expected turn handovers before finishing, from the start of a roll. Pass rolls
  // (no legal move) leave the state as it is, so H(s) appears on both sides: solved in closed form.
  const H = new Float64Array(nS);
  const G = new Float64Array(nS); // fewest rolls to finish
  const pairs = nS * nR;
  const bestEnd = new Int32Array(pairs);
  const bestPlies = new Float64Array(pairs);
  const choice = new Uint8Array(pairs);
  const off = new Int32Array(pairs + 1);
  const rEnd: number[] = [], rP: number[] = [], rPlies: number[] = [];
  for (let i = 0; i < nS; i++) {
    if (i === DONE) { for (let k = 0; k < nR; k++) off[k + 1] = 0; continue; }
    let num = 0, pass = 0, passNoBonus = 0, g = Infinity;
    for (let k = 0; k < nR; k++) {
      const roll = rolls[k], pair = i * nR + k;
      const e = ends(states[i], roll.dice);
      for (let u = 0; u < e.length; u += 3) { rEnd.push(e[u]); rP.push(e[u + 1]); rPlies.push(e[u + 2]); }
      off[pair + 1] = rEnd.length;
      if (e.length === 3 && e[0] === i) {
        pass += roll.p;
        if (!roll.bonus) passNoBonus += roll.p;
        bestEnd[pair] = i;
        continue;
      }
      let be = e[0], bh = Infinity, bp = e[2];
      for (let u = 0; u < e.length; u += 3) {
        const end = e[u], h = end === DONE ? -1 : H[end];
        if (h < bh) { bh = h; be = end; bp = e[u + 2]; }
        g = Math.min(g, end === DONE ? 1 : 1 + G[end]);
      }
      bestEnd[pair] = be;
      bestPlies[pair] = bp;
      choice[pair] = e.length > 3 ? 1 : 0;
      num += roll.p * (be === DONE ? 0 : roll.bonus ? H[be] : 1 + H[be]);
    }
    H[i] = pass >= 1 - 1e-12 ? Infinity : (num + passNoBonus) / (1 - pass);
    G[i] = g;
  }

  // Forward passes: the distribution of own turns under each policy.
  // Run until (almost) every race has finished; raceBetween applies the turn limit.
  const maxOwn = Math.max(r.maxTurns, 200);
  const forward = (useBest: boolean, byRoll: boolean): Clock & { choice: number } => {
    let dist = new Float64Array(nS);
    dist[START] = 1;
    const pT: number[] = [], plies: number[] = [];
    let choiceMass = 0, rollMass = 0;
    for (let t = 1; t <= maxOwn; t++) {
      let cur = dist;
      const next = new Float64Array(nS);
      let done = 0, pl = 0;
      for (let guard = 0; guard < 1000; guard++) {
        const again = byRoll ? next : new Float64Array(nS); // bonus rolls stay in this turn
        let againMass = 0;
        for (let i = 0; i < nS; i++) {
          const m = cur[i];
          if (m === 0) continue;
          for (let k = 0; k < nR; k++) {
            const pair = i * nR + k, q = m * rolls[k].p;
            const to = rolls[k].bonus && !byRoll ? again : next;
            rollMass += q;
            if (choice[pair]) choiceMass += q;
            const j0 = useBest ? -1 : off[pair], j1 = useBest ? 0 : off[pair + 1];
            for (let j = j0; j < j1; j++) {
              const e = j < 0 ? bestEnd[pair] : rEnd[j];
              const w = j < 0 ? q : q * rP[j];
              pl += w * (1 + (j < 0 ? bestPlies[pair] : rPlies[j]));
              if (e === DONE) done += w;
              else { to[e] += w; if (to === again && to !== next) againMass += w; }
            }
          }
        }
        if (byRoll || againMass < 1e-15) break;
        cur = again;
      }
      pT.push(done);
      plies.push(pl);
      dist = next;
      let rest = 0;
      for (let i = 0; i < nS; i++) rest += dist[i];
      if (rest < 1e-10) break;
    }
    const fin = pT.reduce((a, b) => a + b, 0);
    const never = Math.max(0, 1 - fin);
    const mean = never > 1e-6 ? Infinity : pT.reduce((a, p, t) => a + p * (t + 1), 0);
    return { pT, plies, never, mean, choice: rollMass > 0 ? choiceMass / rollMass : 0 };
  };

  const best = forward(true, false);
  const random = forward(false, false);
  const bonus = rolls.some((x) => x.bonus);
  return {
    states: nS,
    best: { pT: best.pT, plies: best.plies, never: best.never, mean: best.mean },
    random: { pT: random.pT, plies: random.plies, never: random.never, mean: random.mean },
    bestRolls: bonus ? forward(true, true).pT : best.pT,
    randomRolls: bonus ? forward(false, true).pT : random.pT,
    fewest: G[START],
    choiceShare: best.choice,
    stuck: !Number.isFinite(H[START]),
  };
}

/** What two players with these clocks get when they race (first mover = `a`). */
export function raceBetween(r: RaceRules, a: Clock, b: Clock) {
  const m = r.maxTurns;
  // The first mover's own turn t is the game's turn 2t - 1: the turn limit allows ceil(m/2) of
  // theirs and floor(m/2) of the second mover's (exact without bonus turns).
  const first = a.pT.slice(0, Math.ceil(m / 2)), second = b.pT.slice(0, Math.floor(m / 2));
  const o = raceOutcome(first, second);
  const tail = (d: number[], t: number) => 1 - d.slice(0, t - 1).reduce((x, y) => x + y, 0); // P(T >= t)
  // Plies: the first mover plays own turn t when the second hasn't finished in t - 1 turns,
  // the second plays turn t when the first hasn't finished in t.
  let plies = 0;
  for (let t = 1; t <= first.length; t++) plies += (a.plies[t - 1] ?? 0) * tail(second, t);
  for (let t = 1; t <= second.length; t++) plies += (b.plies[t - 1] ?? 0) * tail(first, t + 1);
  return { ...o, plies };
}

function raceSection(r: RaceRules, x: Interaction, solo: SoloRace | { tooLarge: number }): ProfileSection {
  const base = {
    id: "race",
    title: x.any ? "The race without interaction (a relaxation)" : "The race, solved exactly",
    note: x.any
      ? "Each player's race as if the opponent's tokens were not on the track, solved exactly over every token position. With hitting or blockades this is a model of the real game: it shows the seat share and length that the dice and the track alone imply."
      : "Neither player can affect the other, so each player's number of turns is a one-player problem, solved here over every token position. The first mover wins when they finish in no more of their own turns than the second mover.",
    kind: "value" as const,
    method: x.any ? "model" as const : "exact" as const,
    assumptions: [
      ...(x.any ? [`${[x.hits && "hits", x.blocks && "blockades"].filter(Boolean).join(" and ")} are ignored: they lengthen games and can move the seat share either way`] : []),
      "\"best play\" minimises the expected number of own turns. A player who is behind could gain by gambling on variance; on 11 small boards the exact game value (the solver, fully adaptive play) was within 0.06 points of this",
    ],
  };
  if ("tooLarge" in solo) {
    return { ...base, assumptions: [], items: [{ level: "info", text: `Too large to solve in the editor (${solo.tooLarge.toLocaleString("en-US")} token states × rolls). In a terminal (slow: minutes for millions): npm run profile -- --family race --rules <name or file> --budget ${Math.ceil(solo.tooLarge / 1e5) * 1e5}` }] };
  }
  if (solo.stuck) {
    return { ...base, assumptions: [], items: [{ level: "warn", text: "Whatever a player does, a token can get stuck for good (it can never finish exactly; see above), so some races never end and \"finishing fastest on average\" is undefined. Not solved: such games end at the turn limit." }] };
  }
  const items: ProfileItem[] = [];
  const bb = raceBetween(r, solo.best, solo.best);
  const rr = raceBetween(r, solo.random, solo.random);
  const asFirst = raceBetween(r, solo.best, solo.random), asSecond = raceBetween(r, solo.random, solo.best);
  const skill = (asFirst.first + asFirst.neither / 2 + asSecond.second + asSecond.neither / 2) / 2;
  const bonus = r.bonusTurn !== "none";
  const q = (d: number[], p: number) => { let c = 0; for (let t = 0; t < d.length; t++) { c += d[t]; if (c >= p - 1e-12) return t + 1; } return Infinity; };
  const turns = (c: Clock) => (Number.isFinite(c.mean) ? c.mean.toFixed(1) : "∞");
  const spread = (c: Clock) => `${q(c.pT, 0.1)}–${q(c.pT, 0.9)}`;
  // Draws at the turn limit. With bonus turns the limit counts rolls, not turns: at the limit one
  // player has made at least half the rolls without finishing, which bounds the draw rate.
  const draws = (byRoll: number[], o: { neither: number }) =>
    bonus ? Math.min(1, 2 * (1 - byRoll.slice(0, Math.ceil(r.maxTurns / 2)).reduce((a, b) => a + b, 0))) : o.neither;
  const drawBest = draws(solo.bestRolls, bb), drawRandom = draws(solo.randomRolls, rr);
  const drawCell = (d: number) => `${bonus ? "≤ " : ""}${drawText(d)}`;
  const rows: (string | number | null)[][] = [
    ["Own turns to finish, mean", turns(solo.best), turns(solo.random)],
    ["Own turns, 10th–90th percentile", spread(solo.best), spread(solo.random)],
    ["First mover's share of decided games", pctText(bb.firstShare, 1), pctText(rr.firstShare, 1)],
    ["Game length in plies, mean", bb.plies.toFixed(0), rr.plies.toFixed(0)],
    [`Draws at the turn limit (${r.maxTurns} turns)`, drawCell(drawBest), drawCell(drawRandom)],
  ];
  items.push({ level: "info", text: `Fewest rolls to finish, with the best rolls: ${solo.fewest}. ${pctText(solo.choiceShare)} of a good player's rolls leave a real choice (more than one reachable position).` });
  items.push({ level: "info", text: `Best play against random moves wins ${pctText(skill, 1)} of games (seats alternated): how much the movement decisions matter${x.any ? " in the race alone" : ""}.` });
  if (drawBest > 0.01) items.push({ level: "warn", text: `The turn limit (${r.maxTurns}) cuts off ${bonus ? "up to " : ""}${pctText(drawBest)} of well-played games${x.any ? " even before hits" : ""}: raise maxTurns.` });
  const how = x.any ? "solo races, hits and blockades ignored" : "exact, both players finishing as fast as possible on average";
  const predictions = [
    { metric: "firstPlayerShare", value: bb.firstShare, basis: how },
    { metric: "lengthMean", value: bb.plies, format: "num" as const, basis: `${how}${x.any ? "; hits make games longer" : ""}` },
    ...(!bonus ? [{ metric: "drawRate", value: bb.neither, basis: how }] : []),
    ...(!x.any ? [{ metric: "skill", value: skill, basis: "an ideal racer against random moves; a weaker strong player scores less" }] : []),
  ];
  return {
    ...base,
    table: { columns: ["", "best play", "random moves"], formats: ["text", "text", "text"], rows },
    items,
    predictions,
  };
}

// ---------------------------------------------------------------------------------------

function binom(n: number, k: number): number {
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
  return Math.round(c);
}

function pctText(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}

function drawText(x: number): string {
  return x < 0.0005 ? "<0.1%" : pctText(x, 1);
}
