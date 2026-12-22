import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentFromSpec } from "../src/agents/agents.js";
import { FAMILIES, makeGame, resolveRules } from "../src/games/registry.js";
import { playGame, type GameRecord } from "../src/sim/runner.js";
import { replayMoves, replayViews, ReplayError } from "../src/sim/replay.js";
import { calibrate, decidedPly, dramaEvents, probLeadChanges, winnerLowPoint } from "../src/analysis/calibration.js";
import { analyzeGame, calibrationCache, calibrationGroup, listGames } from "../src/analysis/games.js";
import type { TaggedRecord } from "../src/analysis/report.js";
import { GameInfo } from "../src/app/runs/GameViewer.js";
import { expandVariants, parseExperiment } from "../src/experiments/experiment.js";
import { gameDetail } from "../src/node/games.js";
import { liveReporter, type LiveGame } from "../src/node/live.js";
import { lineRanges, loadRun, readRecordAt } from "../src/node/runs.js";
import { statesOf } from "./battle-helpers.js";
import { checkTexts } from "./conformance.js";

const mini6 = () => makeGame({ family: "chesslike", rules: resolveRules("chesslike", "mini6") });
const play = (agents: string[], seed: number, onPly?: Parameters<typeof playGame>[3] extends infer O ? O extends { onPly?: infer F } ? F : never : never) =>
  playGame(mini6(), agents.map(agentFromSpec), seed, { recordMoves: true, onPly });

describe("replay", () => {
  it("rebuilds recorded games exactly (same length, ending and scores)", () => {
    const game = mini6();
    for (let seed = 1; seed <= 6; seed++) {
      const r = play(seed % 2 ? ["ab1", "random"] : ["random", "ab1"], seed);
      const { states } = replayMoves(game, r.moves!);
      expect(states.length).toBe(r.plies + 1);
      const end = states[states.length - 1];
      if (r.reason === "safety-cap") continue;
      expect(game.actor(end)).toBeNull();
      expect(game.outcome(end)).toEqual({ scores: r.scores, reason: r.reason });
    }
  });

  it("reports which ply a bad record breaks at", () => {
    const r = play(["random", "random"], 3);
    const moves = [...r.moves!];
    moves[4] = "Za1-a9";
    expect(() => replayMoves(mini6(), moves)).toThrow(ReplayError);
    expect(() => replayMoves(mini6(), moves)).toThrow(/ply 5/);
  });

  it("every family preset has unique move texts per state (conformance)", () => {
    for (const fam of Object.values(FAMILIES)) {
      for (const preset of Object.keys(fam.presets)) {
        const game = fam.create(resolveRules(fam.id, preset));
        checkTexts(game, statesOf(game, 4, 200));
      }
    }
  });

  it("gives a grid view per position with the last move marked", () => {
    const r = play(["random", "random"], 5);
    const views = replayViews(mini6(), r.moves!);
    expect(views.length).toBe(r.plies + 1);
    const [start, first] = views;
    if (start.kind !== "grid" || first.kind !== "grid") throw new Error("expected grid views");
    expect(start.cells.length).toBe(36);
    expect(start.marks).toBeUndefined();
    expect(first.marks?.map((m) => m.kind)).toEqual(["from", "to"]);
    expect(start.cells.filter(Boolean).length).toBe(start.cells.filter((c) => c?.owner === 0).length * 2);
    expect(start.cells.some((c) => c?.royal)).toBe(true);
  });
});

describe("live reporting", () => {
  it("only observes: records are identical with and without it", () => {
    const posts: LiveGame[] = [];
    for (const seed of [11, 12]) {
      const plain = play(["ab1", "ab1"], seed);
      const watched = play(["ab1", "ab1"], seed, liveReporter((g) => posts.push(g), 0)(mini6()));
      expect(watched).toEqual(plain);
    }
    expect(posts[0].ply).toBe(0);
    expect(posts[1].moves.length).toBe(1);
    expect(posts.at(-1)!.actor).toBeNull();
  });

  it("throttles updates across all of a worker's games", () => {
    const posts: LiveGame[] = [];
    const report = liveReporter((g) => posts.push(g), 60_000);
    const r = play(["random", "random"], 2, report(mini6()));
    play(["random", "random"], 3, report(mini6()));
    expect(r.plies).toBeGreaterThan(1);
    expect(posts.length).toBe(1);
    expect(posts[0].ply).toBe(0);
  });
});

/** A synthetic record with a player-0 value trace. */
function rec(variant: number, agents: string[], winner: 0 | 1 | null, trace: number[], kind: TaggedRecord["kind"] = "self", reason = "win"): TaggedRecord {
  const results = winner === null ? [0.5, 0.5] : winner === 0 ? [1, 0] : [0, 1];
  const actors = trace.map((_, i) => i % 2);
  return {
    variant, kind, seed: 0, agents, scores: results, results, winner, reason, plies: trace.length, actors,
    branching: trace.map(() => 5), evalTrace: trace.map((v) => [v, 1 - v]),
    searchTrace: trace.map((v, i) => (actors[i] === 0 ? v : 1 - v)),
  };
}

describe("game analysis", () => {
  it("drama events agree with the drama metrics", () => {
    const wp = [0.5, 0.65, 0.7, 0.45, 0.3, 0.2, 0.55, 0.75, 0.95, 0.97, 0.99];
    const r = rec(0, ["a", "a"], 0, wp);
    const ev = dramaEvents(r, wp);
    expect(ev.leadChanges.length).toBe(probLeadChanges(wp));
    expect(ev.leadChanges).toEqual([5, 8]);
    expect(ev.lowPoint).toEqual({ ply: 6, p: 0.2, comeback: true });
    expect(ev.lowPoint!.p).toBe(winnerLowPoint(r, wp));
    expect(ev.decidedPly).toBe(decidedPly(r, wp));
    expect(ev.biggestSwing!.ply).toBe(7); // 0.2 -> 0.55
    expect(ev.biggestSwing!.delta).toBeCloseTo(0.35);
    expect(dramaEvents(rec(0, ["a", "a"], null, wp), wp).lowPoint).toBeNull();
  });

  it("groups calibrations like the sweep report and lists games by filter and order", () => {
    const up = Array.from({ length: 20 }, (_, i) => 0.5 + i * 0.02);
    const down = up.map((v) => 1 - v);
    const swing = [0.5, 0.7, 0.75, 0.4, 0.2, 0.15, 0.3, 0.6, 0.8, 0.9, 0.95, 0.97];
    const recs: TaggedRecord[] = [
      rec(0, ["ab2", "ab2"], 0, up), rec(0, ["ab2", "ab2"], 1, down), rec(0, ["ab2", "ab2"], 0, swing),
      rec(0, ["ab2", "ab2"], null, up.slice(0, 8), "self", "no-progress"),
      rec(1, ["ab3", "ab3"], 0, up), rec(1, ["ab2", "ab1"], 0, up, "skill"), rec(1, ["ab1", "ab2"], 1, down, "skill"),
    ];
    expect(calibrationGroup(recs[5])).toBe(calibrationGroup(recs[6]));
    expect(calibrationGroup(recs[0])).not.toBe(calibrationGroup(recs[4]));
    const calOf = calibrationCache(recs);
    expect(calOf(recs[0])).toEqual(calibrate(recs.slice(0, 4)));

    const draws = listGames(recs, { reason: "no-progress" }, "newest", 10);
    expect(draws.games.map((g) => g.i)).toEqual([3]);
    expect(listGames(recs, { variant: 0 }, "newest", 2)).toMatchObject({ total: 4, games: [{ i: 3 }, { i: 2 }] });
    expect(listGames(recs, { variant: 0, result: "decisive" }, "comeback", 1).games[0].i).toBe(2);
    expect(listGames(recs, {}, "longest", 1).games[0].plies).toBe(20);
    expect(listGames(recs, { agent: "ab1" }, "newest", 10).total).toBe(2);
  });

  it("can show a game while all games like it have the same winner, so that nothing can be calibrated", () => {
    const recs = [1, 2].map(() => rec(0, ["ab2", "ab2"], 0, Array.from({ length: 20 }, (_, i) => 0.5 + i * 0.02)));
    // As the page gets it: through JSON, which knows no NaN.
    const game = JSON.parse(JSON.stringify({ ...recs[0], ...analyzeGame(recs[0], calibrate(recs)), i: 0, variant: { name: "x" } }));
    const shown = renderToString(createElement(GameInfo, { game, followed: undefined, follow: null, error: null, run: "r" })).replaceAll("<!-- -->", "");
    expect(shown).toContain("Not calibrated yet: every self-play game like this one so far (2) has the same winner.");
    expect(shown).not.toContain("Brier");
  });
});

describe("game endpoint data", () => {
  it("finds a record by byte range and replays it with win probability and events", () => {
    const dir = mkdtempSync(join(tmpdir(), "rx-watch-"));
    const definition = JSON.parse(readFileSync("experiments/mini6-rules.json", "utf8"));
    const variants = expandVariants(parseExperiment(definition));
    const records: TaggedRecord[] = [];
    for (let g = 0; g < 8; g++) {
      const r: GameRecord = playGame(makeGame({ family: "chesslike", rules: variants[0].rules }), [agentFromSpec("ab1"), agentFromSpec("ab1")], 100 + g, { recordMoves: true });
      records.push({ variant: 0, kind: "self", ...r });
    }
    const jsonPath = join(dir, "tiny.json");
    writeFileSync(jsonPath, JSON.stringify({ definition, seed: 1, status: "done" }));
    const recordsPath = join(dir, "tiny.records.jsonl");
    writeFileSync(recordsPath, records.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const buf = readFileSync(recordsPath);
    const { starts, ends, consumed } = lineRanges(buf.subarray(0, buf.length - 5), 0);
    expect(starts.length).toBe(7); // the cut-off last line is not complete
    expect(consumed).toBe(ends[6] + 1);
    const all = lineRanges(buf, 0);
    const back = readRecordAt(recordsPath, all.starts[5], all.ends[5]);
    expect(back).toEqual(records[5]);

    const run = loadRun(jsonPath);
    const d = gameDetail(run, 5, back, calibrate(records));
    expect(d.variant.name).toBe(variants[0].name);
    expect(d.views.length).toBe(back.plies + 1);
    expect(d.branching.length).toBe(back.plies);
    expect(d.winProb.length).toBe(back.plies);
    expect(d.events.leadChanges.length).toBe(probLeadChanges(d.winProb));
    const { moves: _m, ...noMoves } = back;
    expect(() => gameDetail(run, 5, noMoves as TaggedRecord, calibrate(records))).toThrow(/without its moves/);
  });
});
