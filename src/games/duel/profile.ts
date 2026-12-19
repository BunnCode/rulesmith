import type { PlayerId } from "../../core/game.js";
import {
  raceOutcome, type ProfileItem, type ProfileOptions, type ProfileSection, type RuleProfile,
} from "../../core/profile.js";
import { deriveSeed, makeRng, type Rng } from "../../core/rng.js";
import { solve } from "../../analysis/stats.js";
import { Duel, type DMove, type DState } from "./duel.js";
import { KEYWORDS, type DuelRules, type Effect } from "./rules.js";

/**
 * Rule profile of a duel ruleset (docs/measurement-strategy.md P1): what the decks and the
 * rules imply before any bot plays them.
 *  - resource development per seat: exact draw odds (multivariate hypergeometric DP);
 *  - castability of every card on its curve turn, from the same DP;
 *  - mana curves; a cost model over the pool (outliers = candidates for a ban test);
 *  - lint: knobs and card text that can never do anything under these rules;
 *  - the goldfish clock: turns to beat a passive opponent, by sampling deals through the
 *    real engine with a scripted policy, and the first-player share it predicts.
 */

/** Own turns covered by the resource tables. */
const TURNS = 10;
/** Deals per seat for the goldfish clock (ProfileOptions.samples overrides). */
const GOLDFISH_DEALS = 300;

export function duelProfile(rules: DuelRules, opts: ProfileOptions = {}): RuleProfile {
  const t0 = Date.now();
  const g = new Duel(rules);
  const seats = [0, 1].map((p) => seatSetup(g, rules, p as PlayerId));
  const sections: ProfileSection[] = [
    developmentSection(g, rules, seats),
    castabilitySection(g, rules, seats),
    curveSection(g, rules),
    costModelSection(rules),
    lintSection(g, rules),
    goldfishSection(g, rules, opts.samples ?? GOLDFISH_DEALS),
  ].filter((s): s is ProfileSection => s !== null);
  return { sections, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------------------
// Resource development: an exact DP over the cards seen and the resources played.

interface SeatSetup {
  seat: PlayerId;
  deckName: string;
  /** Resource-capable cards per colour slot (0 = colourless), and the rest. */
  sources: number[];
  other: number;
  /** Opening hand size. */
  hand: number;
  /** Cards drawn at the start of own turn t. */
  draws: (t: number) => number;
  /** Extra resources usable on own turn t only. */
  bonus: (t: number) => number;
}

function seatSetup(g: Duel, r: DuelRules, p: PlayerId): SeatSetup {
  const deck = r.decks[r.seats[p]];
  const sources = new Array<number>(g.slots.length).fill(0);
  let other = 0;
  for (const [name, k] of Object.entries(deck)) {
    const info = g.cards[g.cardIndex.get(name)!];
    if (info.type === "resource" || r.resources.anyCardAsResource) sources[info.produces] += k;
    else other += k;
  }
  return {
    seat: p, deckName: r.seats[p], sources, other,
    hand: r.startingHand + (p === 1 ? r.secondPlayerExtraCards : 0),
    draws: (t) => (p === 0 && t === 1 && r.firstPlayerSkipsDraw ? 0 : 1),
    bonus: (t) => (p === 1 && t === 1 ? r.secondPlayerFirstTurnResource : 0),
  };
}

/** The most resources the rules allow on own turn t (every possible resource play made). */
function maxPossible(r: DuelRules, st: SeatSetup, t: number): number {
  const res = r.resources;
  return Math.min(res.max, res.start + res.gainPerTurn * t + res.playsPerTurn * t) + st.bonus(t);
}

/** Resources a seat has on each own turn, as a distribution over per-slot availability. */
type AvailDist = Map<string, number>;

/**
 * Exact distribution of available resources on own turns 1..turns. Assumptions: a resource is
 * played whenever one is in hand and a play is left; colours in `need` are played first (else
 * colourless, else the colour with most cards in hand); resource cards and card effects that
 * add resources are ignored; with resource cards, a hand with no resource or nothing but
 * resources is mulliganed once (if the rules allow a mulligan).
 */
function develop(r: DuelRules, st: SeatSetup, need: number[] | null, turns = TURNS): AvailDist[] {
  const K = st.sources.length;
  const N = st.sources.reduce((a, b) => a + b, 0) + st.other;
  const res = r.resources;
  const screwMulligan = r.mulligan !== "none" && !res.anyCardAsResource && res.playsPerTurn > 0 && st.sources.some((x) => x > 0);
  // State: unplayed sources seen per slot, played per slot, other cards seen.
  type S = { u: number[]; p: number[]; o: number };
  const key = (s: S) => `${s.u.join(",")}|${s.p.join(",")}|${s.o}`;
  const add = (m: Map<string, [S, number]>, s: S, w: number) => {
    const k = key(s);
    const e = m.get(k);
    if (e) e[1] += w; else m.set(k, [s, w]);
  };
  const hands = (size: number) => {
    const out: [number[], number, number][] = []; // per-slot counts, other, probability
    const total = binom(N, size);
    const rec = (k: number, left: number, h: number[], w: number) => {
      if (k === K) {
        if (left <= st.other) out.push([h.slice(), left, (w * binom(st.other, left)) / total]);
        return;
      }
      for (let x = 0; x <= Math.min(left, st.sources[k]); x++) { h[k] = x; rec(k + 1, left - x, h, w * binom(st.sources[k], x)); }
    };
    rec(0, Math.min(size, N), new Array<number>(K).fill(0), 1);
    return out;
  };
  let states = new Map<string, [S, number]>();
  for (const [h, o, w] of hands(st.hand)) {
    const res0 = h.reduce((a, b) => a + b, 0);
    if (screwMulligan && (res0 === 0 || o === 0)) {
      const size = Math.max(0, st.hand - (r.mulligan === "minusOne" ? 1 : 0));
      for (const [h2, o2, w2] of hands(size)) add(states, { u: h2, p: new Array<number>(K).fill(0), o: o2 }, w * w2);
    } else add(states, { u: h, p: new Array<number>(K).fill(0), o }, w);
  }
  const out: AvailDist[] = [];
  for (let t = 1; t <= turns; t++) {
    for (let d = 0; d < st.draws(t); d++) {
      const next = new Map<string, [S, number]>();
      for (const [s, w] of states.values()) {
        const seen = s.u.reduce((a, b) => a + b, 0) + s.p.reduce((a, b) => a + b, 0) + s.o;
        const left = N - seen;
        if (left <= 0) { add(next, s, w); continue; }
        for (let k = 0; k < K; k++) {
          const avail = st.sources[k] - s.u[k] - s.p[k];
          if (avail > 0) { const u = s.u.slice(); u[k]++; add(next, { ...s, u }, (w * avail) / left); }
        }
        if (st.other - s.o > 0) add(next, { ...s, o: s.o + 1 }, (w * (st.other - s.o)) / left);
      }
      states = next;
    }
    const next = new Map<string, [S, number]>();
    const base = res.start + res.gainPerTurn * t;
    for (const [s0, w] of states.values()) {
      const s = { u: s0.u.slice(), p: s0.p.slice(), o: s0.o };
      for (let play = 0; play < res.playsPerTurn; play++) {
        if (base + s.p.reduce((a, b) => a + b, 0) >= res.max) break;
        let pick = -1;
        if (need) for (let k = 1; k < K; k++) if (s.u[k] > 0 && need[k] - s.p[k] > 0 && (pick < 0 || need[k] - s.p[k] > need[pick] - s.p[pick])) pick = k;
        if (pick < 0 && s.u[0] > 0) pick = 0;
        if (pick < 0) for (let k = 1; k < K; k++) if (s.u[k] > 0 && (pick < 0 || s.u[k] > s.u[pick])) pick = k;
        if (pick < 0) break;
        s.u[pick]--;
        s.p[pick]++;
      }
      add(next, s, w);
    }
    states = next;
    const dist: AvailDist = new Map();
    for (const [s, w] of states.values()) {
      const played = s.p.reduce((a, b) => a + b, 0);
      const totalRes = Math.min(res.max, base + played) + st.bonus(t);
      const avail = s.p.map((x, k) => (k === 0 ? totalRes - (played - s.p[0]) : x));
      const k = avail.join(",");
      dist.set(k, (dist.get(k) ?? 0) + w);
    }
    out.push(dist);
  }
  return out;
}

const parse = (k: string) => k.split(",").map(Number);
const sumAvail = (a: number[]) => a.reduce((x, y) => x + y, 0);

function developmentSection(_g: Duel, r: DuelRules, seats: SeatSetup[]): ProfileSection {
  const devs = seats.map((st) => develop(r, st, null));
  const res = r.resources;
  const system = res.anyCardAsResource ? "any card can be played as a resource"
    : res.playsPerTurn === 0 ? `no resource plays (${res.gainPerTurn} per turn automatically)`
      : `resource cards in the deck (${seats.map((s) => `${s.sources.reduce((a, b) => a + b, 0)} of ${s.sources.reduce((a, b) => a + b, 0) + s.other}`).join(" / ")})`;
  const rows = Array.from({ length: 8 }, (_, i) => {
    const t = i + 1;
    return [t, ...seats.flatMap((st, p) => {
      const d = devs[p][i];
      const top = maxPossible(r, st, t);
      let mean = 0, on = 0, behind = 0;
      for (const [k, w] of d) {
        const n = sumAvail(parse(k));
        mean += w * n;
        if (n >= top) on += w;
        if (n <= top - 2) behind += w;
      }
      return [mean, on, behind];
    })];
  });
  const fourth = rows[3];
  const items: ProfileItem[] = [];
  if (!res.anyCardAsResource && res.playsPerTurn > 0 && seats.some((s) => s.sources.some((x) => x > 0))) {
    items.push({ level: "info", text: `On their own turn 4: P1 is on curve in ${pctText(fourth[2] as number)} of games and P2 in ${pctText(fourth[5] as number)}; 2+ resource plays behind: P1 ${pctText(fourth[3] as number)}, P2 ${pctText(fourth[6] as number)}.` });
    if (Math.max(fourth[3] as number, fourth[6] as number) > 0.25) {
      items.push({ level: "warn", text: "More than a quarter of games are 2+ resource plays behind by turn 4: resource screw is a large lever on outcomes (more resource cards, or a mulligan rule, reduce it)." });
    }
  }
  return {
    id: "resources", title: "Resource development", kind: "rule", method: "exact",
    note: `Resources each seat has on its own turns 1–8: ${system}. "On curve" = as many as the rules allow; differences between seats come from first-player compensation.`,
    assumptions: [
      "a resource is played whenever one is in hand",
      "card effects that add resources (e.g. gainResource) are ignored",
      ...(r.mulligan !== "none" && !res.anyCardAsResource && res.playsPerTurn > 0 ? ["a hand with no resource, or nothing but resources, is mulliganed once"] : ["no mulligan"]),
    ],
    table: {
      columns: ["Own turn", "P1 mean", "P1 on curve", "P1 2+ behind", "P2 mean", "P2 on curve", "P2 2+ behind"],
      formats: ["int", "num", "pct", "pct", "num", "pct", "pct"],
      rows,
    },
    items,
  };
}

function castabilitySection(g: Duel, r: DuelRules, seats: SeatSetup[]): ProfileSection | null {
  const res = r.resources;
  if (res.anyCardAsResource && !res.colours.length) return null; // every card is a resource: castability is about cards in hand, not draws
  // One DP per seat and distinct colour need (the needed colours are played first).
  const cache = new Map<string, AvailDist[]>();
  const devFor = (p: number, needs: number[]) => {
    const k = `${p}|${needs.join(",")}`;
    if (!cache.has(k)) cache.set(k, develop(r, seats[p], needs.some((x) => x > 0) ? needs : null));
    return cache.get(k)!;
  };
  const names = new Set<string>();
  for (const st of seats) for (const name of Object.keys(r.decks[st.deckName])) if (r.cards[name].type !== "resource") names.add(name);
  const rows: (string | number | null)[][] = [];
  let worst = { p: 1, text: "" };
  for (const name of [...names].sort((a, b) => r.cards[a].cost - r.cards[b].cost || a.localeCompare(b))) {
    const info = g.cards[g.cardIndex.get(name)!];
    const row: (string | number | null)[] = [name, costLabel(r, name)];
    let turn: number | null = null;
    for (const [p, st] of seats.entries()) {
      const copies = r.decks[st.deckName][name] ?? 0;
      if (!copies) { row.push(null, null); continue; }
      const t = Array.from({ length: TURNS }, (_, i) => i + 1).find((x) => maxPossible(r, st, x) >= info.cost);
      if (t === undefined) { row.push(null, null); continue; }
      turn ??= t;
      const d = devFor(p, info.needs);
      const ok = (i: number) => {
        let w = 0;
        for (const [k, x] of d[i]) {
          const a = parse(k);
          if (sumAvail(a) >= info.cost && info.needs.every((n, s) => s === 0 || a[s] >= n)) w += x;
        }
        return w;
      };
      const pOn = ok(t - 1);
      row.push(pOn, t + 1 < TURNS ? ok(t + 1) : null);
      if (pOn < worst.p) worst = { p: pOn, text: `${name} (P${p + 1}, turn ${t})` };
    }
    rows.push([row[0], row[1], turn, ...row.slice(2)]);
  }
  return {
    id: "castability", title: "Castability", kind: "rule", method: "exact",
    note: "Chance that each card's cost (and colours) can be paid on its curve turn, the first own turn the rules allow it, and two turns later. It is about resources only, not about drawing the card.",
    assumptions: ["a resource is played whenever one is in hand; the card's colours are played first", "card effects that add resources are ignored"],
    table: {
      columns: ["Card", "Cost", "Curve turn", "P1 on curve", "P1 two turns later", "P2 on curve", "P2 two turns later"],
      formats: ["text", "text", "int", "pct", "pct", "pct", "pct"],
      rows,
    },
    items: worst.text ? [{ level: worst.p < 0.5 ? "warn" : "info", text: `Hardest to cast on curve: ${worst.text}, ${pctText(worst.p)}.` }] : [],
  };
}

function costLabel(r: DuelRules, name: string): string {
  const c = r.cards[name];
  const needs = Object.entries(c.needs).map(([col, k]) => `${k} ${col}`);
  return needs.length ? `${c.cost} (${needs.join(", ")})` : String(c.cost);
}

// ---------------------------------------------------------------------------------------
// Mana curves

function curveSection(_g: Duel, r: DuelRules): ProfileSection {
  const decks = [...new Set(r.seats)];
  const buckets = ["0–1", "2", "3", "4", "5", "6+"];
  const bucket = (c: number) => (c <= 1 ? 0 : Math.min(5, c - 1));
  const rows = decks.map((d) => {
    const list = r.decks[d];
    let size = 0, resources = 0, units = 0, spells = 0, costSum = 0;
    const counts = new Array<number>(buckets.length).fill(0);
    for (const [name, k] of Object.entries(list)) {
      const c = r.cards[name];
      size += k;
      if (c.type === "resource") { resources += k; continue; }
      if (c.type === "unit") units += k; else spells += k;
      costSum += c.cost * k;
      counts[bucket(c.cost)] += k;
    }
    const seatsOf = r.seats.map((s, i) => (s === d ? `P${i + 1}` : "")).filter(Boolean).join(", ");
    return [`${d} (${seatsOf})`, size, resources, units, spells, units + spells ? costSum / (units + spells) : null, ...counts];
  });
  return {
    id: "curve", title: "Mana curve", kind: "rule", method: "exact",
    note: "Deck composition of the decks in play: card types and how many cards cost what.",
    assumptions: [],
    table: {
      columns: ["Deck", "Cards", "Resource cards", "Units", "Spells", "Mean cost", ...buckets.map((b) => `cost ${b}`)],
      formats: ["text", "int", "int", "int", "int", "num", ...buckets.map(() => "int" as const)],
      rows,
    },
  };
}

// ---------------------------------------------------------------------------------------
// Cost model: what the pool's own prices say each card should cost.

const FEATURES = ["spell", "attack", "health", ...KEYWORDS, "damage", "heal", "draw", "discard", "ramp", "summon", "buff", "removal", "grant"] as const;

const MULTI = new Set(["allUnits", "allEnemyUnits", "allFriendlyUnits", "otherFriendlyUnits", "allEnemies", "adjacentFriendlyUnits"]);
const TRIGGER: Record<Effect["on"], number> = { play: 1, death: 0.7, attack: 1.5, turnStart: 2, turnEnd: 2 };

function features(r: DuelRules, name: string): number[] {
  const c = r.cards[name];
  const f: Record<string, number> = Object.fromEntries(FEATURES.map((x) => [x, 0]));
  f.spell = c.type === "spell" ? 1 : 0;
  if (c.type === "unit") {
    f.attack = c.attack;
    f.health = c.health;
    for (const k of c.keywords) f[k] = 1;
  }
  for (const e of c.effects) {
    const target = e.target ?? "";
    const w = TRIGGER[e.on] * (MULTI.has(target) ? 2 : 1) * (e.per ? 1.5 : 1) * (e.if ? 0.7 : 1);
    const temp = e.temporary ? 0.5 : 1;
    switch (e.do) {
      case "damage": f.damage += e.amount * w; break;
      case "heal": f.heal += e.amount * w; break;
      case "draw": f.draw += e.amount * w; break;
      case "discard": f.discard += e.amount * w; break;
      case "gainResource": f.ramp += e.amount * w * (e.temporary ? 0.3 : 1); break;
      case "summon": {
        const s = e.card ? r.cards[e.card] : undefined;
        f.summon += e.amount * w * (s ? s.attack + s.health : 2);
        break;
      }
      case "buff": f.buff += (e.attack + e.health) * w * temp; break;
      case "destroy": f.removal += w; break;
      case "bounce": f.removal += 0.6 * w; break;
      case "grant": f.grant += w * temp; break;
    }
  }
  return [1, ...FEATURES.map((x) => f[x])];
}

/** Ridge regression (intercept not penalised): coefficients. */
function ridge(X: number[][], y: number[], lambda: number): number[] {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  X.forEach((row, i) => {
    for (let a = 0; a < k; a++) {
      b[a] += row[a] * y[i];
      for (let c = 0; c < k; c++) A[a][c] += row[a] * row[c];
    }
  });
  for (let a = 1; a < k; a++) A[a][a] += lambda;
  return solve(A, b);
}

function costModelSection(r: DuelRules): ProfileSection {
  const names = Object.keys(r.cards).filter((n) => r.cards[n].type !== "resource");
  const base: ProfileSection = {
    id: "cost-model", title: "Cost model", kind: "rule", method: "model",
    note: "A linear price list fitted to the pool itself (attack, health, keywords, effect sizes), each card predicted with itself left out. Cards far from their predicted cost are candidates for a closer look (M3b's ban test), not verdicts.",
    assumptions: ["a card's value is the sum of its parts (no synergies)", "effect sizes are weighted by rough multipliers (all-targets ×2, repeating triggers ×2, temporary ×½)", "the pool's average prices are right"],
  };
  if (names.length < 10) return { ...base, items: [{ level: "info", text: `Only ${names.length} non-resource cards: too few to fit a cost model.` }] };
  const X = names.map((n) => features(r, n));
  const y = names.map((n) => r.cards[n].cost);
  const inDeck = new Set(r.seats.flatMap((d) => Object.keys(r.decks[d])));
  const rows: (string | number | null)[][] = [];
  const unique: string[] = [];
  let sq = 0, fitted = 0;
  names.forEach((n, i) => {
    // A card with a feature no other card has can't be priced from the others.
    const alone = FEATURES.find((_, a) => X[i][a + 1] !== 0 && X.every((row, j) => j === i || row[a + 1] === 0));
    if (alone) { unique.push(`${n} (${alone})`); return; }
    fitted++;
    const beta = ridge(X.filter((_, j) => j !== i), y.filter((_, j) => j !== i), 1);
    const pred = X[i].reduce((s, x, a) => s + x * beta[a], 0);
    const resid = y[i] - pred;
    sq += resid * resid;
    if (Math.abs(resid) >= 1) rows.push([n, y[i], pred, resid, resid < 0 ? "cheap for what it does" : "expensive for what it does", inDeck.has(n) ? "yes" : "no"]);
  });
  rows.sort((a, b) => Math.abs(b[3] as number) - Math.abs(a[3] as number));
  return {
    ...base,
    note: base.note + ` Leave-one-out error over ${fitted} cards: ±${Math.sqrt(sq / Math.max(1, fitted)).toFixed(1)} cost.`,
    table: { columns: ["Card", "Cost", "Predicted", "Difference", "Reading", "In a deck in play"], formats: ["text", "int", "num", "num", "text", "text"], rows },
    items: [
      ...(rows.length ? [] : [{ level: "info" as const, text: "No card is a full cost point away from the pool's prices." }]),
      ...(unique.length ? [{ level: "info" as const, text: `Not priced (the only card with that feature): ${unique.join(", ")}.` }] : []),
    ],
  };
}

// ---------------------------------------------------------------------------------------
// Lint: rules and card text that can never do anything here.

function lintSection(g: Duel, r: DuelRules): ProfileSection {
  const items: ProfileItem[] = [];
  const model = r.combat.model;
  const decks = [...new Set(r.seats)];
  const played = new Set(decks.flatMap((d) => Object.keys(r.decks[d])));
  for (const [name, c] of Object.entries(r.cards)) if (c.type === "unit") for (const e of c.effects) if (e.do === "summon" && e.card && played.has(name)) played.add(e.card);
  const pool = Object.entries(r.cards).filter(([n]) => played.has(n));
  const grants = (k: string) => pool.some(([, c]) => c.effects.some((e) => e.do === "grant" && e.keyword === k));
  const withKw = (k: string) => pool.filter(([, c]) => c.keywords.includes(k as never)).map(([n]) => n);
  const list = (ns: string[]) => ns.slice(0, 6).join(", ") + (ns.length > 6 ? ` and ${ns.length - 6} more` : "");
  const warn = (text: string) => items.push({ level: "warn", text });
  const info = (text: string) => items.push({ level: "info", text });

  const guards = withKw("guard");
  if (model !== "targets" && (guards.length || grants("guard"))) {
    warn(`guard does nothing under ${model} combat (it only redirects attacks when the attacker picks targets): ${list(guards) || "granted by a card"}.`);
  }
  if (!r.combat.summoningSickness && (withKw("haste").length || grants("haste"))) {
    warn(`haste does nothing without summoning sickness: ${list(withKw("haste")) || "granted by a card"}.`);
  }
  const defHaste = pool.filter(([, c]) => c.keywords.includes("defender") && c.keywords.includes("haste")).map(([n]) => n);
  if (defHaste.length) warn(`haste on a defender (which never attacks): ${list(defHaste)}.`);
  const noAttack = pool.filter(([, c]) => c.type === "unit" && (c.keywords.includes("defender") || c.attack === 0) && c.effects.some((e) => e.on === "attack"))
    .map(([n]) => n);
  if (noAttack.length) warn(`"when this attacks" effects on units that never attack (defender or 0 attack): ${list(noAttack)}.`);
  if (model !== "lanes") {
    const across = pool.filter(([, c]) => c.effects.some((e) => e.target === "acrossUnit")).map(([n]) => n);
    if (across.length) warn(`acrossUnit exists only in lanes combat, so these effects never hit anything here: ${list(across)}.`);
  }
  if (model === "targets" && withKw("evasive").length && !guards.length && !grants("guard")) {
    info(`evasive only ignores guards in targets combat, and no card in play has guard: ${list(withKw("evasive"))}.`);
  }
  const res = r.resources;
  const horizon = Math.ceil(r.maxTurns / 2);
  const reach = Math.min(res.max, res.start + res.gainPerTurn * horizon + res.playsPerTurn * horizon) + r.secondPlayerFirstTurnResource;
  const tooDear = pool.filter(([, c]) => c.type !== "resource" && c.cost > reach).map(([n]) => n);
  if (tooDear.length) warn(`never castable: cost above the most resources a player can reach (${reach}): ${list(tooDear)}.`);
  if (res.playsPerTurn === 0) {
    const dead = pool.filter(([, c]) => c.type === "resource").map(([n]) => n);
    if (dead.length) warn(`resource cards can never be played (resources.playsPerTurn is 0): ${list(dead)}.`);
  }
  for (const d of decks) {
    const produced = new Set<number>();
    for (const name of Object.keys(r.decks[d])) {
      const info = g.cards[g.cardIndex.get(name)!];
      if (info.type === "resource" || res.anyCardAsResource) produced.add(info.produces);
      for (const e of r.cards[name].effects) if (e.do === "gainResource") produced.add(e.colour ? g.slots.indexOf(e.colour) : 0);
    }
    const stuck = Object.keys(r.decks[d]).filter((name) => Object.keys(r.cards[name].needs).some((col) => !produced.has(g.slots.indexOf(col))));
    if (stuck.length) warn(`deck ${d}: no source of a colour these cards need, so they can never be cast: ${list(stuck)}.`);
  }
  if (r.startingHand + r.secondPlayerExtraCards > r.maxHand) {
    warn(`the second player's opening hand (${r.startingHand + r.secondPlayerExtraCards}) is above maxHand (${r.maxHand}): the extra cards are discarded.`);
  }
  const summoned = new Set(Object.values(r.cards).flatMap((c) => c.effects.filter((e) => e.do === "summon" && e.card).map((e) => e.card!)));
  const unused = Object.keys(r.cards).filter((n) => !played.has(n) && !summoned.has(n) && !Object.values(r.decks).some((l) => l[n]));
  if (unused.length) info(`in the pool but in no deck: ${list(unused)}.`);
  if (!items.length) info("Nothing inert found.");
  return {
    id: "lint", title: "Inert rules and cards", kind: "rule", method: "exact",
    note: "Keywords, effects and knobs that can never do anything under these rules (checked statically, for the cards in the decks in play).",
    assumptions: [],
    items,
  };
}

// ---------------------------------------------------------------------------------------
// Goldfish clock: turns to beat an opponent who does nothing.

interface Clock {
  /** P(kill on own turn t), t = 1.. (index t-1); the rest = no kill before the turn limit. */
  dist: number[];
  kills: number[];
  deals: number;
}

function goldfishSection(g: Duel, r: DuelRules, deals: number): ProfileSection {
  const clocks = [0, 1].map((p) => goldfish(g, r, p as PlayerId, deals, deriveSeed(7919, p)));
  const horizon = Math.ceil(r.maxTurns / 2);
  const summary = (c: Clock) => {
    const sorted = [...c.kills].sort((a, b) => a - b);
    const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : NaN;
    const by = (t: number) => c.kills.filter((k) => k <= t).length / c.deals;
    return { mean, median: sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : NaN, by, never: 1 - c.kills.length / c.deals };
  };
  const s = clocks.map(summary);
  const race = raceOutcome(clocks[0].dist, clocks[1].dist);
  // Bootstrap the share over deals (seeded): sampling error only.
  const rng = makeRng(deriveSeed(7919, 9));
  const shares: number[] = [];
  for (let b = 0; b < 200; b++) shares.push(raceOutcome(resample(clocks[0], rng, horizon), resample(clocks[1], rng, horizon)).firstShare);
  shares.sort((a, b) => a - b);
  const ci: [number, number] = [shares[4], shares[195]];
  const rows = [0, 1].map((p) => [`P${p + 1} (${r.seats[p]})`, s[p].mean, s[p].median, s[p].by(5), s[p].by(7), s[p].by(9), s[p].never]);
  const items: ProfileItem[] = [{
    level: "info",
    text: `If neither player could stop the other, the first player would win ${pctText(race.firstShare)} of decided races [${pctText(ci[0])}–${pctText(ci[1])}]` +
      `${race.neither > 0.005 ? `, and ${pctText(race.neither)} would reach the turn limit` : ""}. Interaction (blocking, removal, trading) is what moves real games away from this.`,
  }];
  return {
    id: "goldfish", title: "Goldfish clock", kind: "rule", method: "model",
    note: `Own turns each seat needs to bring a passive opponent (who never plays a card) to 0 life, over ${deals} sampled deals per seat. The two clocks make a race: the first player's turn t comes before the second's.`,
    assumptions: [
      "the opponent does nothing (no units, no blocks, no removal)",
      "a scripted policy: play a resource first; with any card as a resource, use the most expensive card while below 4 resources (below 7 with 3+ cards in hand); then cast whatever adds the most damage over the next turns; attack the opponent with everything",
      "a hand with no resource or nothing but resources is mulliganed once (resource cards only)",
    ],
    table: {
      columns: ["Seat", "Mean kill turn", "Median", "Kill by turn 5", "by turn 7", "by turn 9", "No kill by the limit"],
      formats: ["text", "num", "int", "pct", "pct", "pct", "pct"],
      rows,
    },
    items,
    predictions: [{ metric: "firstPlayerShare", value: race.firstShare, interval: ci, basis: "goldfish race: each seat's clock against a passive opponent, no interaction" }],
  };
}

function resample(c: Clock, rng: Rng, horizon: number): number[] {
  const dist = new Array<number>(horizon).fill(0);
  for (let i = 0; i < c.deals; i++) {
    const j = Math.floor(rng() * c.deals);
    if (j < c.kills.length) dist[c.kills[j] - 1] += 1 / c.deals;
  }
  return dist;
}

/** Plays `deals` games with seat p on the goldfish policy and the other seat passive. */
function goldfish(g: Duel, r: DuelRules, p: PlayerId, deals: number, seed: number): Clock {
  const horizon = Math.ceil(r.maxTurns / 2);
  const dist = new Array<number>(horizon).fill(0);
  const kills: number[] = [];
  for (let d = 0; d < deals; d++) {
    const rng = makeRng(deriveSeed(seed, d));
    let s = g.initialState();
    for (let guard = 0; guard < 5000 && !g.outcome(s); guard++) {
      const who = g.actor(s);
      if (who === null) break;
      const moves = g.legalMoves(s);
      let m: DMove;
      if (who === "chance") {
        const w = g.chanceWeights(s);
        let u = rng() * w.reduce((a, b) => a + b, 0);
        let i = 0;
        while (i < w.length - 1 && (u -= w[i]) >= 0) i++;
        m = moves[i];
      } else if (who === p) m = goldfishMove(g, r, s, moves, p);
      else m = passiveMove(moves);
      s = g.applyMove(s, m);
    }
    const o = g.outcome(s);
    if (o && o.scores[p] === 1) {
      const own = Math.ceil(s.turn / 2);
      kills.push(own);
      if (own <= horizon) dist[own - 1] += 1 / deals;
    }
  }
  return { dist, kills, deals };
}

function passiveMove(moves: DMove[]): DMove {
  return moves.find((m) => m.k === "keep") ?? moves.find((m) => m.k === "end") ?? moves.find((m) => m.k === "done")
    ?? moves.find((m) => m.k === "go") ?? moves[0];
}

function goldfishMove(g: Duel, r: DuelRules, s: DState, moves: DMove[], me: PlayerId): DMove {
  const side = s.sides[me];
  if (s.queue[0]?.t === "mulligan") {
    const sources = side.hand.filter((c) => g.cards[c].type === "resource").length;
    const screw = !r.resources.anyCardAsResource && r.resources.playsPerTurn > 0 && (sources === 0 || sources === side.handCount);
    return moves.find((m) => m.k === (screw ? "mull" : "keep"))!;
  }
  if (s.phase === "declare") return moves.find((m) => m.k === "atk") ?? moves.find((m) => m.k === "go")!;
  const resCard = moves.find((m) => m.k === "play" && g.cards[m.c].type === "resource");
  if (resCard) return resCard;
  const total = side.res.reduce((a, b) => a + b, 0);
  const asRes = moves.filter((m): m is Extract<DMove, { k: "res" }> => m.k === "res");
  if (asRes.length && side.handCount >= 2 && (total < 4 || (total < 7 && side.handCount >= 3))) {
    return asRes.reduce((a, b) => (g.cards[b.c].cost > g.cards[a.c].cost ? b : a));
  }
  let best: DMove | null = null, bestValue = 0;
  for (const m of moves) {
    if (m.k !== "play" || g.cards[m.c].type === "resource") continue;
    const v = castValue(g, s, m, me) + 0.01 * g.cards[m.c].cost;
    if (v > bestValue) { best = m; bestValue = v; }
  }
  if (best) return best;
  const atk = moves.filter((m): m is Extract<DMove, { k: "atk" }> => m.k === "atk");
  if (atk.length) return atk.find((m) => !m.t || m.t.uid < 0) ?? atk[0];
  return moves.find((m) => m.k === "end") ?? moves[0];
}

/** Rough face damage a play adds over the next few turns against a passive opponent. */
function castValue(g: Duel, s: DState, m: Extract<DMove, { k: "play" }>, me: PlayerId): number {
  const info = g.cards[m.c];
  const board = s.sides[me].board;
  const ready = board.filter((u) => !u.used && !(u.sick && g.rules.combat.summoningSickness)).length;
  let v = 0;
  if (info.type === "unit") {
    const haste = info.kw & (1 << KEYWORDS.indexOf("haste"));
    const defender = info.kw & (1 << KEYWORDS.indexOf("defender"));
    if (!defender) v += info.attack * (haste ? 3 : 2);
    v += 0.1;
  }
  for (const e of info.effects) {
    const t = e.target;
    const face = m.t ? m.t.p !== me && m.t.uid < 0 : t === "opponent" || t === "randomEnemy" || t === "allEnemies";
    const onPlay = e.on === "play";
    const times = onPlay ? 1 : e.on === "turnStart" || e.on === "turnEnd" || e.on === "attack" ? 2 : 0;
    switch (e.do) {
      case "damage": if (face || (!onPlay && (t === "randomEnemy" || t === "allEnemies" || t === "opponent"))) v += e.amount * times; break;
      case "draw": if (t === "self") v += 2 * e.amount * times; break;
      case "gainResource": if (!e.temporary) v += 1.5 * e.amount * times; break;
      case "summon": {
        const c = e.card ? g.cards[g.cardIndex.get(e.card)!] : undefined;
        if (onPlay && c) v += 2 * c.attack * e.amount;
        break;
      }
      case "buff": {
        const targets = t === "this" ? 1 : t === "allFriendlyUnits" ? board.length + (info.type === "unit" ? 1 : 0)
          : t === "otherFriendlyUnits" ? board.length : m.t && m.t.p === me && m.t.uid >= 0 ? 1 : 0;
        v += e.attack * targets * (e.temporary ? (ready ? 1 : 0) : 2);
        break;
      }
    }
  }
  if (info.type === "spell" && m.t && m.t.p === me && m.t.uid >= 0) {
    const u = board.find((x) => x.uid === m.t!.uid);
    if (u && u.sick && g.rules.combat.summoningSickness) v *= 0.8; // buff a unit that can attack soon
  }
  return v;
}

// ---------------------------------------------------------------------------------------

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let v = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) v = (v * (n - Math.min(k, n - k) + i)) / i;
  return v;
}

const pctText = (x: number) => `${Math.round(100 * x)}%`;
