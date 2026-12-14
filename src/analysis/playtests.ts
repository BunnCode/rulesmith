import { HUMAN, type Playtest } from "../sim/playtest.js";
import { mean, meanCI } from "./stats.js";

/**
 * Summaries of games people played in the app (playtests/<family>.jsonl), per ruleset:
 * how many, the ratings (mean with a 95% interval), how people fared against the bots,
 * and how games ended. Pure, like the sweep analysis, so the app and any CLI agree.
 *
 * These are small samples from one or a few people: read them as notes, not findings.
 */

export interface RatingSummary { mean: number; ci: [number, number] | null; n: number }

export interface PlaytestSummary {
  family: string;
  ruleset: string;
  games: number;
  rated: number;
  fun: RatingSummary | null;
  tension: RatingSummary | null;
  agency: RatingSummary | null;
  /** Mean result of the people's seats in [0, 1] (1 = people always won); null in all-bot games. */
  humanResult: number | null;
  /** Opponents people played against (agent specs), with games. */
  opponents: Record<string, number>;
  meanPlies: number;
  meanMinutes: number;
  undos: number;
  endings: Record<string, number>;
  last: string;
}

function rating(xs: number[]): RatingSummary | null {
  if (!xs.length) return null;
  return { mean: mean(xs), ci: xs.length >= 2 ? meanCI(xs) : null, n: xs.length };
}

export function summarizePlaytests(list: Playtest[]): PlaytestSummary[] {
  const groups = new Map<string, Playtest[]>();
  for (const p of list) {
    const k = `${p.family}\n${p.ruleset}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  return [...groups.values()].map((ps) => {
    const rated = ps.filter((p) => p.rating);
    const humanScores = ps.flatMap((p) => p.seats.flatMap((s, i) => (s === HUMAN ? [p.record.results[i]] : [])));
    const opponents: Record<string, number> = {};
    const endings: Record<string, number> = {};
    for (const p of ps) {
      for (const s of new Set(p.seats.filter((s) => s !== HUMAN))) opponents[s] = (opponents[s] ?? 0) + 1;
      endings[p.record.reason] = (endings[p.record.reason] ?? 0) + 1;
    }
    return {
      family: ps[0].family,
      ruleset: ps[0].ruleset,
      games: ps.length,
      rated: rated.length,
      fun: rating(rated.map((p) => p.rating!.fun)),
      tension: rating(rated.map((p) => p.rating!.tension)),
      agency: rating(rated.map((p) => p.rating!.agency)),
      humanResult: humanScores.length ? mean(humanScores) : null,
      opponents,
      meanPlies: mean(ps.map((p) => p.record.plies)),
      meanMinutes: mean(ps.map((p) => p.durationSec / 60)),
      undos: ps.reduce((a, p) => a + p.undos, 0),
      endings,
      last: ps.map((p) => p.playedAt).sort().at(-1)!,
    };
  }).sort((a, b) => b.last.localeCompare(a.last));
}
