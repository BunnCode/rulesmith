import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareReports } from "../src/analysis/compare.js";
import { summarizePlaytests } from "../src/analysis/playtests.js";
import { sampleChance, type AnyGame } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { expandVariants, parseExperiment, plannedGames } from "../src/experiments/experiment.js";
import { FAMILIES, makeGame, resolveRules } from "../src/games/registry.js";
import { HUMAN, PlaytestSchema, type Playtest } from "../src/sim/playtest.js";
import { jsonSchemaOf } from "../src/app/lib/engine.js";
import { defaultAxisValues, knobsOf } from "../src/app/lib/knobs.js";
import { leafDiffs, patchLeaves, pathKey, setAt } from "../src/app/lib/paths.js";
import { firstLineup, remember } from "../src/app/play/lineup.js";
import { current, playMove, startLine, undoLine } from "../src/app/play/session.js";
import { checkClicks, checkNoLeak } from "./conformance.js";

/** Random playouts of every family preset: [family, preset, game, states visited]. */
function presetStates(perPreset = 2, maxPlies = 160): { family: string; preset: string; game: AnyGame; states: unknown[] }[] {
  return Object.values(FAMILIES).flatMap((fam) => Object.keys(fam.presets).map((preset) => {
    const game = makeGame({ family: fam.id, rules: fam.presets[preset] });
    const rng = makeRng(42);
    const states: unknown[] = [];
    for (let g = 0; g < perPreset; g++) {
      let s = game.initialState();
      for (let ply = 0; ply < maxPlies && game.actor(s) !== null; ply++) {
        if (game.actor(s) !== "chance") states.push(s);
        const legal = game.legalMoves(s);
        s = game.applyMove(s, game.actor(s) === "chance" ? sampleChance(game, s, rng) : legal[Math.floor(rng() * legal.length)]);
      }
    }
    return { family: fam.id, preset, game, states };
  }));
}

describe("play page logic", () => {
  const tricks = makeGame({ family: "tricks", rules: FAMILIES.tricks.presets.three });

  it("resolves the opening deal from the seed, the same way every time", () => {
    const a = startLine(tricks, 7), b = startLine(tricks, 7), c = startLine(tricks, 8);
    expect(typeof tricks.actor(current(a))).toBe("number");
    expect(a.actors.every((x) => x === -1)).toBe(true);
    expect(a.texts).toEqual(b.texts);
    expect(a.texts).not.toEqual(c.texts);
  });

  it("chance after a move depends on the ply, so undo and replay never reroll", () => {
    const race = makeGame({ family: "race", rules: FAMILIES.race.presets.race24 });
    let l = startLine(race, 3);
    for (let i = 0; i < 6; i++) l = playMove(l, race, race.legalMoves(current(l))[0], 3);
    let again = startLine(race, 3);
    for (let i = 0; i < 6; i++) again = playMove(again, race, race.legalMoves(current(again))[0], 3);
    expect(again.texts).toEqual(l.texts);
  });

  it("undo goes back to before the last move a person made", () => {
    const lines = makeGame({ family: "lines", rules: FAMILIES.lines.presets.line3 });
    let l = startLine(lines, 1);
    expect(undoLine(l, new Set([0]))).toBeNull();
    l = playMove(l, lines, lines.legalMoves(current(l))[0], 1); // person (seat 0)
    l = playMove(l, lines, lines.legalMoves(current(l))[0], 1); // bot (seat 1)
    const back = undoLine(l, new Set([0]))!;
    expect(back.texts).toEqual([]);
    expect(lines.actor(current(back))).toBe(0);
    // With both seats human, undo takes back only the last move.
    expect(undoLine(l, new Set([0, 1]))!.texts.length).toBe(1);
  });

  it("every family supports click-to-move, and every anchored move can be reached by clicking", () => {
    for (const { game, states } of presetStates()) checkClicks(game, states.slice(0, 60));
  });

  it("a player's view does not depend on cards they cannot see (no leak)", () => {
    for (const { game, states } of presetStates(1)) checkNoLeak(game, states.slice(0, 20));
  });
});

describe("picking decks on the Play page", () => {
  const seated = Object.values(FAMILIES).filter((f) => f.seating);

  it("every pairing of every preset's decks can be played, and leaves the ruleset alone", () => {
    expect(seated.map((f) => f.id).sort()).toEqual(["battle", "duel"]);
    for (const fam of seated) for (const [preset, rules] of Object.entries(fam.presets)) {
      const before = JSON.stringify(rules), decks = fam.seating!.entries(rules);
      expect(decks, preset).toEqual(expect.arrayContaining(fam.seating!.lineup(rules)));
      for (const a of decks) for (const b of decks) {
        const other = fam.seating!.seat(rules, [a, b]);
        expect(fam.seating!.lineup(other)).toEqual([a, b]);
        const game = makeGame({ family: fam.id, rules: other });
        expect(typeof game.actor(current(startLine(game, 5))), `${preset}: ${a} / ${b}`).toBe("number");
      }
      expect(JSON.stringify(rules)).toBe(before);
    }
  });

  it("begins with the picked decks, until the ruleset names others or loses one", () => {
    const seating = FAMILIES.duel.seating!;
    const rules = resolveRules("duel", "skirmish") as { decks: Record<string, unknown>; seats: string[] };
    const [a, b, c] = Object.keys(rules.decks), own = { ...rules, seats: [a, a] };
    const saved = JSON.parse(JSON.stringify(remember(seating, own, [b, c])));
    expect(firstLineup(seating, own, saved)).toEqual([b, c]);
    expect(firstLineup(seating, { ...own, seats: [c, a] }, saved)).toEqual([c, a]);
    const { [c]: _gone, ...left } = rules.decks;
    expect(firstLineup(seating, { ...own, decks: left }, saved)).toEqual([a, a]);
    for (const junk of [null, 3, "x", [], {}, { own: [a, a] }, { own: [a, a], picked: [b] }, { own: [a, a], picked: 1 }]) {
      expect(firstLineup(seating, own, junk)).toEqual([a, a]);
    }
  });
});

describe("experiment builder helpers", () => {
  it("lists a ruleset's knobs, with records expanded to the ruleset's own keys", () => {
    const rules = resolveRules("chesslike", "mini6");
    const knobs = knobsOf(jsonSchemaOf("chesslike"), rules);
    const keys = knobs.map((k) => pathKey(k.path));
    expect(keys).toContain("pieces.P.betza");
    expect(keys).toContain("checkRule");
    expect(keys).not.toContain("name");
    const check = knobs.find((k) => pathKey(k.path) === "checkRule")!;
    expect(defaultAxisValues(check)).toEqual([true, false]);
    const stalemate = knobs.find((k) => pathKey(k.path) === "stalemate")!;
    expect(new Set(defaultAxisValues(stalemate))).toEqual(new Set(stalemate.schema.enum));
  });

  it("patch leaves and diffs describe what a variant changes", () => {
    const patch = setAt({}, ["pieces", "P", "betza"], "mfW");
    expect(patchLeaves(patch)).toEqual([{ path: ["pieces", "P", "betza"], value: "mfW" }]);
    expect(leafDiffs({ a: 1, b: { c: [1] } }, { a: 1, b: { c: [2] }, d: true })).toEqual([
      { path: ["b", "c"], from: [1], to: [2] }, { path: ["d"], from: undefined, to: true },
    ]);
  });

  it("plans the games a sweep will play", () => {
    const exp = parseExperiment(JSON.parse(readFileSync("experiments/mini6-rules.json", "utf8")));
    const plan = plannedGames(exp, expandVariants(exp).length);
    // 8 variants: self-play 8 × 2 × 200, skill 8 × 60, ladder 8 × 6 pairs × 30.
    expect(plan).toMatchObject({ selfPlay: 3200, skill: 480, ladder: 1440, total: 5120 });
  });
});

describe("playtest summaries", () => {
  const pt = (over: Partial<Playtest>, result: number, rating: Playtest["rating"]): Playtest => PlaytestSchema.parse({
    format: 1, family: "lines", ruleset: "line3", rules: {}, seats: [HUMAN, "ab2"], seed: 1, playedAt: "2026-12-14T00:00:00Z",
    durationSec: 60, undos: 1,
    record: { moves: [], actors: [], plies: 7, scores: [result, 1 - result], results: [result, 1 - result], winner: result === 1 ? 0 : 1, reason: "line" },
    rating, ...over,
  });

  it("groups by ruleset and averages ratings and the people's results", () => {
    const s = summarizePlaytests([
      pt({}, 1, { fun: 4, tension: 3, agency: 5 }),
      pt({ playedAt: "2026-12-14T01:00:00Z" }, 0, { fun: 2, tension: 5, agency: 3 }),
      pt({}, 0, null),
      pt({ ruleset: "other" }, 1, null),
    ]);
    expect(s.map((x) => x.ruleset)).toEqual(["line3", "other"]);
    const a = s[0];
    expect(a).toMatchObject({ games: 3, rated: 2, undos: 3, endings: { line: 3 }, opponents: { ab2: 3 }, last: "2026-12-14T01:00:00Z" });
    expect(a.fun!.mean).toBe(3);
    expect(a.fun!.ci).not.toBeNull();
    expect(a.humanResult).toBeCloseTo(1 / 3);
    expect(s[1].fun).toBeNull();
  });
});

describe("run comparison", () => {
  const report = JSON.parse(readFileSync("baselines/m1b/mini6-rules.json", "utf8")).report;

  it("finds no differences between a report and itself", () => {
    const c = compareReports(report, report);
    expect(c.tests).toBeGreaterThan(50);
    expect(c.differing).toBe(0);
    expect(c.onlyA).toEqual([]);
  });

  it("flags a large change and lists variants missing on either side", () => {
    const changed = structuredClone(report);
    const e = changed.variants[0].conditions[0].estimates.firstPlayerShare;
    e.value = 0.9;
    e.ci = [0.85, 0.94];
    changed.variants.pop();
    const c = compareReports(changed, report);
    const row = c.rows.find((r) => r.variant === report.variants[0].variant && r.metric === "firstPlayerShare" && r.key === "ab2")!;
    expect(row.significant).toBe(true);
    expect(c.onlyB).toEqual([report.variants[report.variants.length - 1].variant]);
  });
});

describe("ban-test drafts (Card impact → experiment editor)", () => {
  it("keep the run's variant, add a ban axis, and expand to two valid variants", async () => {
    const { banDraft } = await import("../src/app/lib/drafts.js");
    const run = {
      name: "duel-meta", description: "", family: "duel", base: "skirmish",
      axes: [
        { name: "compensation", values: [{ label: "both", set: {} }, { label: "skipDraw", set: { firstPlayerSkipsDraw: true, secondPlayerExtraCards: 0 } }] },
        { name: "ban", values: [{ label: "none" }] },
      ],
      selfPlay: { agents: ["ismcts100"], games: 0 }, meta: { games: 20 },
    };
    const draft = banDraft(run, { compensation: "skipDraw", ban: "none" }, "Banner Captain", "swarm");
    expect(draft.name).toBe("duel-meta-ban-Banner-Captain");
    expect(draft.baseline).toEqual({ compensation: "skipDraw", ban: "none", ban_: "none" });
    const variants = expandVariants(parseExperiment(draft));
    expect(variants).toHaveLength(2);
    const [kept, banned] = variants.map((v) => v.rules as { decks: Record<string, Record<string, number>>; firstPlayerSkipsDraw: boolean; secondPlayerExtraCards: number });
    expect(kept.secondPlayerExtraCards).toBe(0);
    expect(kept.decks.swarm["Banner Captain"]).toBe(3);
    expect(banned.decks.swarm["Banner Captain"]).toBeUndefined();
    expect(banned.decks.midrange["Banner Captain"]).toBe(2); // other decks keep it
    expect(Object.values(banned.decks.swarm).reduce((a, b) => a + b, 0)).toBe(24);
  });

  it("add a meta stage when the run had none", async () => {
    const { banDraft } = await import("../src/app/lib/drafts.js");
    const draft = banDraft({ name: "x", description: "", family: "duel", base: "skirmish", axes: [], selfPlay: { agents: ["random"], games: 10 } }, {}, "Blast", "aggro");
    expect(draft.meta).toEqual({ games: 200 });
    expect(expandVariants(parseExperiment(draft))).toHaveLength(2);
  });
});
