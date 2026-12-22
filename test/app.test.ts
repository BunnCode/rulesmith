import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareReports } from "../src/analysis/compare.js";
import { summarizePlaytests } from "../src/analysis/playtests.js";
import { sampleChance, type AnyGame, type CardRef } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { expandVariants, parseExperiment, plannedGames } from "../src/experiments/experiment.js";
import { FAMILIES, makeGame, resolveRules } from "../src/games/registry.js";
import { HUMAN, PlaytestSchema, type Playtest } from "../src/sim/playtest.js";
import { viewOf } from "../src/sim/replay.js";
import { jsonSchemaOf } from "../src/app/lib/engine.js";
import { defaultAxisValues, knobsOf } from "../src/app/lib/knobs.js";
import { leafDiffs, patchLeaves, pathKey, setAt } from "../src/app/lib/paths.js";
import {
  cardPath, choicesAt, clickCell, clickOnCard, current, playMove, startLine, undoLine,
} from "../src/app/play/session.js";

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
    for (const { family, preset, game, states } of presetStates()) {
      expect(game.moveAnchors, `${family} has moveAnchors`).toBeTypeOf("function");
      for (const s of states.slice(0, 60)) {
        const actor = game.actor(s) as number;
        const view = viewOf(game, s, null, actor);
        const choices = choicesAt(game, s);
        for (const c of choices) {
          const a = c.anchors, where = `${family}/${preset} "${c.text}"`;
          if (a.card) {
            expect(view.kind, where).toBe("zones");
            const path = cardPath(a);
            path.forEach((r, i) => {
              const zone = view.kind === "zones" ? view.zones[r.zone] : undefined;
              expect(zone && r.index >= 0 && r.index < zone.cards.length, `${where}: click ${i} is on the view`).toBe(true);
              // The card played must be visible; later clicks may be empty slots.
              if (i === 0 || !zone!.slots) expect(zone!.cards[r.index], `${where}: the player sees card ${i}`).toBeTruthy();
            });
            // Click the path card by card: every click but the last keeps the selection, the last offers the move.
            let picked: CardRef[] = [];
            path.forEach((r, i) => {
              const res = clickOnCard(choices, picked, r);
              if (i < path.length - 1) expect(res.picked, `${where}: click ${i}`).toEqual(path.slice(0, i + 1));
              else expect(res.complete.map((x) => x.text), where).toContain(c.text);
              picked = res.picked;
            });
            continue;
          }
          const cells = view.kind === "grid" ? view.width * view.height : view.kind === "track" ? view.length + 2 : 0;
          for (const cell of [a.from, a.to]) if (cell !== undefined) expect(cell >= 0 && cell < cells, `${where}: cell ${cell} on the board`).toBe(true);
          if (a.from !== undefined) {
            expect(clickCell(choices, null, a.from), where).toEqual({ kind: "select", cell: a.from });
            if (a.to !== undefined && a.to !== a.from) {
              const r = clickCell(choices, a.from, a.to);
              expect(r.kind === "moves" && r.moves.map((x) => x.text), where).toContain(c.text);
            }
          } else if (a.to !== undefined) {
            const r = clickCell(choices, null, a.to);
            expect(r.kind === "moves" && r.moves.map((x) => x.text), where).toContain(c.text);
          }
        }
      }
    }
  });

  it("a player's view does not depend on cards they cannot see (no leak)", () => {
    for (const { family, game, states } of presetStates(1)) {
      if (!game.observe || !game.determinize) continue;
      for (const s of states.slice(0, 20)) {
        for (let p = 0; p < game.numPlayers; p++) {
          const obs = game.observe(s, p);
          const seen = JSON.stringify(viewOf(game, s, null, p));
          for (const seed of [1, 2]) {
            const other = game.determinize(obs, p, makeRng(seed));
            expect(JSON.stringify(viewOf(game, other, null, p)), `${family} player ${p}`).toBe(seen);
          }
        }
      }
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
