import type { ContentLog } from "../core/content.js";
import { getFamily } from "../games/registry.js";
import type { TaggedRecord } from "./report.js";
import { holm, normQuantile, pTwoSided } from "./stats.js";

/**
 * Card impact (M3b): which cards of each entry (deck) go with winning, from the content each
 * game's move texts show (`Family.content`): cards dealt, drawn and played, per player.
 *
 * Two kinds of number, kept apart:
 *  - the opening-deal effect is causal: whether a card is in the opening deal is decided by
 *    the shuffle alone, so games with it and without it differ only by chance and by the
 *    card. It is the difference in the entry's mean result, stratified by opponent and seat,
 *    with a CI, tested and Holm-corrected across every card of the run;
 *  - results when a card was seen (dealt or drawn) or played are associations: long games
 *    draw more cards, and a card gets played more by the side that is ahead. They describe
 *    how a card is used, not what it does to the result.
 * Records: self-play and meta games (main and confirmation), at each self-play strength.
 * Luck-stage replicates are left out (they repeat deals), as are skill and ladder games
 * (the seats differ in strength). A card that only shows up as a ban candidate here still
 * needs a ban test (a variant, measured by the meta stage) to become a finding.
 */

export interface OpeningEffect {
  /** Games with at least one copy in the opening deal, and without. */
  n: [number, number];
  /** Mean result with and without (not stratified). */
  with: number;
  without: number;
  /** Stratified difference (with − without) and its 95% CI. */
  effect: number;
  ci: [number, number];
  p: number;
  pAdj: number;
  significant: boolean;
}

export interface CardImpact {
  card: string;
  /** Share of the entry's games in which the card was seen (dealt or drawn), and played. */
  seen: number;
  played: number;
  /** Mean result of the entry in games where the card was seen / not seen, played / not played (associations). */
  resultSeen: number;
  resultNotSeen: number;
  resultPlayed: number;
  resultNotPlayed: number;
  /** Null when too few games have the card in the opening deal, or lack it. */
  opening: OpeningEffect | null;
}

export interface CardDeck {
  entry: string;
  games: number;
  /** The entry's mean result. */
  result: number;
  cards: CardImpact[];
}

export interface CardCondition {
  variant: number;
  agent: string;
  decks: CardDeck[];
}

export interface CardReport {
  conditions: CardCondition[];
  /** Opening-deal tests in the Holm family. */
  tests: number;
}

/** Fewest games with (and without) a card in the opening deal for its effect to be estimated. */
const MIN_GROUP = 10;
const KINDS = new Set(["self", "confirm", "meta", "confirm-meta"]);

const cache = new WeakMap<object, ContentLog | null>();

/**
 * A record's content: attached in memory (`r.content`, e.g. by the app server, which drops
 * moves), or parsed from its moves by the family's parser (cached per record object).
 */
export function contentOf(family: string, r: TaggedRecord): ContentLog | null {
  if (r.content) return r.content;
  const hit = cache.get(r);
  if (hit !== undefined) return hit;
  const parse = getFamily(family).content;
  const c = parse && r.moves ? parse(r.moves, r.actors) : null;
  cache.set(r, c);
  return c;
}

/**
 * The same content with every card name taken from `pool` (one string per name), for holders
 * that keep content logs of many games in memory (the app server): names parsed out of move
 * texts would otherwise each keep their whole move text alive.
 */
export function internContent(c: ContentLog, pool: Map<string, string>): ContentLog {
  const one = (s: string) => {
    const hit = pool.get(s);
    if (hit !== undefined) return hit;
    pool.set(s, s);
    return s;
  };
  const all = (xs: string[][]) => xs.map((l) => l.map(one));
  return { opening: all(c.opening), drawn: all(c.drawn), played: all(c.played), other: all(c.other) };
}

/** Card names as small integers, shared by every analysis (accumulators are arrays indexed by id). */
const cardIds = new Map<string, number>();
const cardNames: string[] = [];
function idOf(name: string): number {
  let id = cardIds.get(name);
  if (id === undefined) { id = cardNames.length; cardIds.set(name, id); cardNames.push(name); }
  return id;
}

/**
 * Per player: each card the content log shows, as id × 8 + flags (1 = in the opening deal,
 * 2 = seen: dealt or drawn, 4 = played). Cached per log: the app server re-analyses the same
 * games every few seconds.
 */
const flagCache = new WeakMap<ContentLog, Int32Array[]>();
function cardFlags(c: ContentLog): Int32Array[] {
  const hit = flagCache.get(c);
  if (hit) return hit;
  const out = c.opening.map((_, p) => {
    const f = new Map<number, number>();
    const or = (card: string, bit: number) => { const id = idOf(card); f.set(id, (f.get(id) ?? 0) | bit); };
    for (const x of c.opening[p]) or(x, 1 | 2);
    for (const x of c.drawn[p] ?? []) or(x, 2);
    for (const x of c.played[p] ?? []) or(x, 4);
    return Int32Array.from([...f], ([id, bits]) => id * 8 + bits);
  });
  flagCache.set(c, out);
  return out;
}

/** Sums of results: count, sum, sum of squares. */
interface Sums { n: number; s: number; ss: number }
const zero = (): Sums => ({ n: 0, s: 0, ss: 0 });
const add = (a: Sums, x: number) => { a.n++; a.s += x; a.ss += x * x; };
const minus = (a: Sums, b: Sums): Sums => ({ n: a.n - b.n, s: a.s - b.s, ss: a.ss - b.ss });
const meanOf = (a: Sums) => (a.n ? a.s / a.n : NaN);
const varOf = (a: Sums) => (a.n >= 2 ? Math.max(0, (a.ss - (a.s * a.s) / a.n) / (a.n - 1)) : NaN);

/** Per card: results when seen and played, and per stratum (by index) with the card in the opening deal. */
interface CardAcc { seen: Sums; played: Sums; opening: (Sums | undefined)[] }
/** Strata (opponent, seat) by index in order of first appearance; cards by id. */
interface DeckAcc { all: Sums; strata: Map<string, number>; strataSums: Sums[]; cards: (CardAcc | undefined)[] }

export function analyzeCards(input: {
  family: string;
  variants: unknown[];
  agents: string[];
  lineups?: string[][];
  records: TaggedRecord[];
  alpha: number;
}): CardReport | null {
  if (!getFamily(input.family).content) return null;
  const decks = new Map<string, DeckAcc>();
  for (const r of input.records) {
    if (!KINDS.has(r.kind) || r.results.length !== 2) continue;
    const lineup = r.lineup ?? input.lineups?.[r.variant];
    if (!lineup || lineup.length !== 2) continue;
    const content = contentOf(input.family, r);
    if (!content) continue;
    const flags = cardFlags(content);
    for (let p = 0; p < 2; p++) {
      const key = `${r.variant}|${r.agents[p]}|${lineup[p]}`;
      let d = decks.get(key);
      if (!d) decks.set(key, (d = { all: zero(), strata: new Map(), strataSums: [], cards: [] }));
      const x = r.results[p];
      const stratum = `${lineup[1 - p]}|${p}`;
      add(d.all, x);
      let si = d.strata.get(stratum);
      if (si === undefined) { si = d.strataSums.length; d.strata.set(stratum, si); d.strataSums.push(zero()); }
      add(d.strataSums[si], x);
      const fl = flags[p];
      if (!fl) continue;
      for (let k = 0; k < fl.length; k++) {
        const id = fl[k] >> 3, f = fl[k] & 7;
        let c = d.cards[id];
        if (!c) d.cards[id] = c = { seen: zero(), played: zero(), opening: [] };
        if (f & 2) add(c.seen, x);
        if (f & 4) add(c.played, x);
        if (f & 1) add(c.opening[si] ??= zero(), x);
      }
    }
  }

  const tests: OpeningEffect[] = [];
  const z = normQuantile(0.975);
  const conditions: CardCondition[] = [];
  input.variants.forEach((_, v) => input.agents.forEach((agent) => {
    const prefix = `${v}|${agent}|`;
    const keys = [...decks.keys()].filter((k) => k.startsWith(prefix)).sort();
    if (!keys.length) return;
    conditions.push({
      variant: v, agent,
      decks: keys.map((key) => {
        const d = decks.get(key)!;
        const ids = d.cards.flatMap((c, id) => (c ? [id] : [])).sort((a, b) => (cardNames[a] < cardNames[b] ? -1 : cardNames[a] > cardNames[b] ? 1 : 0));
        const cards = ids.map((id): CardImpact => {
          const c = d.cards[id]!;
          return {
            card: cardNames[id],
            seen: c.seen.n / d.all.n, played: c.played.n / d.all.n,
            resultSeen: meanOf(c.seen), resultNotSeen: meanOf(minus(d.all, c.seen)),
            resultPlayed: meanOf(c.played), resultNotPlayed: meanOf(minus(d.all, c.played)),
            opening: openingEffect(d, c, z),
          };
        });
        for (const c of cards) if (c.opening) tests.push(c.opening);
        return { entry: key.slice(prefix.length), games: d.all.n, result: meanOf(d.all), cards };
      }),
    });
  }));
  const h = holm(tests.map((t) => t.p), input.alpha);
  tests.forEach((t, i) => { t.pAdj = h.adjusted[i]; t.significant = h.reject[i]; });
  return { conditions, tests: tests.length };
}

/**
 * Stratified difference in mean result, with the card in the opening deal minus without:
 * strata are (opponent, seat), weighted by their games; strata where either group has
 * fewer than 2 games are left out.
 */
function openingEffect(d: DeckAcc, c: CardAcc, z: number): OpeningEffect | null {
  const w1 = zero(), w0 = zero();
  let wsum = 0, num = 0, varNum = 0;
  for (let si = 0; si < d.strataSums.length; si++) {
    const st = d.strataSums[si];
    const g1 = c.opening[si] ?? zero();
    const g0 = minus(st, g1);
    w1.n += g1.n; w1.s += g1.s; w0.n += g0.n; w0.s += g0.s;
    if (g1.n < 2 || g0.n < 2) continue;
    const w = st.n;
    wsum += w;
    num += w * (meanOf(g1) - meanOf(g0));
    varNum += w * w * (varOf(g1) / g1.n + varOf(g0) / g0.n);
  }
  if (w1.n < MIN_GROUP || w0.n < MIN_GROUP || wsum === 0) return null;
  const effect = num / wsum;
  const se = Math.sqrt(varNum) / wsum;
  const p = se > 0 ? pTwoSided(effect / se) : effect === 0 ? 1 : 0;
  return {
    n: [w1.n, w0.n], with: meanOf(w1), without: meanOf(w0),
    effect, ci: [effect - z * se, effect + z * se], p, pAdj: 1, significant: false,
  };
}
