import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { results, winnerOf } from "../src/core/game.js";
import { makeGame } from "../src/games/registry.js";
import { current, playMove, startLine } from "../src/app/play/session.js";
import { HUMAN, type Playtest } from "../src/sim/playtest.js";
import { startAppServer, type AppServer } from "../src/node/server/app-server.js";

/**
 * The app's API over a temporary library folder: rulesets, experiments and playtests are
 * validated before they are written, and sweeps started from the app run (and stop) as
 * child processes writing the usual results files.
 */

let app: AppServer;
let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "rx-app-"));
  app = await startAppServer({ port: 0, root, ui: false });
});
afterAll(async () => {
  await app?.close();
  rmSync(root, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(app.url + path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}

async function until<T>(f: () => Promise<T | undefined>, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** The first analysis snapshot of a run (the /api/stream SSE endpoint). */
async function snapshot(run: string): Promise<any> {
  const ctl = new AbortController();
  const r = await fetch(`${app.url}/api/stream?run=${encodeURIComponent(run)}`, { signal: ctl.signal });
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("stream ended without a snapshot");
      text += dec.decode(value, { stream: true });
      // Complete events end with a blank line; snapshots are the unnamed ones.
      for (let k = text.indexOf("\n\n"); k >= 0; k = text.indexOf("\n\n")) {
        const block = text.slice(0, k).split("\n");
        text = text.slice(k + 2);
        const data = block.find((l) => l.startsWith("data: "));
        if (data && !block.some((l) => l.startsWith("event:"))) return JSON.parse(data.slice(6));
      }
    }
  } finally {
    ctl.abort();
  }
}

const tiny = {
  name: "tiny", description: "two board sizes", family: "lines", base: "line3",
  axes: [{ name: "size", values: [{ label: "3", set: {} }, { label: "4", set: { width: 4, height: 4 } }] }],
  selfPlay: { agents: ["ab1"], games: 4 },
};

describe("app server: library", () => {
  it("lists presets and saves, reads and deletes rulesets after validating them", async () => {
    const lib = await call("GET", "/api/library");
    expect(lib.body.rulesets).toContainEqual(expect.objectContaining({ family: "chesslike", name: "mini6", preset: true }));

    expect((await call("PUT", "/api/rulesets/lines/my4", { name: "my4", width: 4, height: 4, k: 3 })).status).toBe(200);
    expect(existsSync(join(root, "rulesets", "lines", "my4.json"))).toBe(true);
    expect((await call("GET", "/api/rulesets/lines/my4")).body.rules).toEqual({ name: "my4", width: 4, height: 4, k: 3 });

    const bad = await call("PUT", "/api/rulesets/lines/bad", { width: "wide" });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/width/);
    expect((await call("PUT", "/api/rulesets/lines/line3", { name: "x", width: 3, height: 3, k: 3 })).status).toBe(409);
    expect((await call("PUT", "/api/rulesets/lines/bad%20name", { name: "x", width: 3, height: 3, k: 3 })).status).toBe(400);

    expect((await call("DELETE", "/api/rulesets/lines/my4")).status).toBe(200);
    expect((await call("GET", "/api/rulesets/lines/my4")).status).toBe(404);
  });

  it("validates experiments (every variant) and saves them under their own name", async () => {
    expect((await call("POST", "/api/experiments-validate", tiny)).body).toMatchObject({ variants: 2 });
    const broken = { ...tiny, axes: [{ name: "k", values: [{ label: "zero", set: { k: 0 } }] }] };
    expect((await call("POST", "/api/experiments-validate", broken)).status).toBe(422);
    expect((await call("PUT", "/api/experiments/other-name", tiny)).status).toBeGreaterThanOrEqual(400);
    expect((await call("PUT", "/api/experiments/tiny", tiny)).status).toBe(200);
    expect((await call("GET", "/api/library")).body.experiments).toContainEqual(expect.objectContaining({ name: "tiny", variants: 2 }));
  });

  it("accepts a playtest only if its moves replay to the recorded ending", async () => {
    const rules = { name: "my3", width: 3, height: 3, k: 3 };
    const game = makeGame({ family: "lines", rules });
    let line = startLine(game, 1);
    while (game.actor(current(line)) !== null) line = playMove(line, game, game.legalMoves(current(line))[0], 1);
    const o = game.outcome(current(line))!;
    const p: Playtest = {
      format: 1, family: "lines", ruleset: "line3", rules, seats: [HUMAN, "ab1"], seed: 1,
      playedAt: new Date().toISOString(), durationSec: 12, undos: 0,
      record: { moves: line.texts, actors: line.actors, plies: line.texts.length, scores: o.scores, results: results(o, game.teams), winner: winnerOf(o, game.teams), reason: o.reason },
      rating: { fun: 3, tension: 2, agency: 4 },
    };
    expect((await call("POST", "/api/playtests", p)).status).toBe(200);
    expect((await call("POST", "/api/playtests", { ...p, record: { ...p.record, reason: "made-up" } })).status).toBe(422);
    expect((await call("POST", "/api/playtests", { ...p, record: { ...p.record, moves: p.record.moves.slice(0, -1) } })).status).toBe(422);
    const list = (await call("GET", "/api/playtests")).body;
    expect(list.playtests).toHaveLength(1);
    expect(list.summary[0]).toMatchObject({ family: "lines", ruleset: "line3", games: 1, rated: 1 });
    expect(readFileSync(join(root, "playtests", "lines.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
  });
});

describe("app server: sweeps", () => {
  it("runs a saved experiment to the end, one sweep at a time", async () => {
    const started = await call("POST", "/api/sweeps", { experiment: "tiny", confirm: false });
    expect(started.status).toBe(200);
    const run: string = started.body.run;
    expect((await call("POST", "/api/sweeps", { experiment: "tiny" })).status).toBe(409);
    const done = await until(async () => {
      const s = (await call("GET", "/api/sweeps")).body.find((x: any) => x.run === run);
      return s.state === "running" ? undefined : s;
    }, 60_000);
    expect(done.state, done.log.join("\n")).toBe("done");
    const saved = JSON.parse(readFileSync(join(root, "results", `${run}.json`), "utf8"));
    expect(saved.status).toBe("done");
    expect(saved.report.variants).toHaveLength(2);
  }, 70_000);

  it("runs a meta stage: matchup matrix, the deck filter and replays of seated decks", async () => {
    const meta = {
      name: "tiny-meta", description: "three decks", family: "duel", base: "skirmish", axes: [],
      selfPlay: { agents: ["random"], games: 0 }, meta: { entries: ["aggro", "control", "swarm"], games: 4 },
    };
    expect((await call("PUT", "/api/experiments/tiny-meta", meta)).status).toBe(200);
    const started = await call("POST", "/api/sweeps", { experiment: "tiny-meta", confirm: false });
    expect(started.status).toBe(200);
    const run: string = started.body.run;
    const done = await until(async () => {
      const s = (await call("GET", "/api/sweeps")).body.find((x: any) => x.run === run);
      return s.state === "running" ? undefined : s;
    }, 60_000);
    expect(done.state, done.log.join("\n")).toBe("done");

    const snap = await snapshot(run);
    expect(snap.run.definition.name).toBe("tiny-meta");
    expect(snap.watch.entries).toEqual(["aggro", "control", "swarm"]);
    const c = snap.report.meta.variants[0].conditions[0];
    expect(c.games).toBe(12);
    expect(c.pairs).toHaveLength(3);
    expect(c.matrix[0][0]).toBe(0.5);
    expect(snap.report.cards.conditions[0].decks.map((d: any) => d.entry)).toEqual(["aggro", "control", "swarm"]);

    const pair = await call("GET", `/api/games?run=${run}&entry=${encodeURIComponent("aggro|control")}`);
    expect(pair.body.total).toBe(4);
    for (const g of pair.body.games) expect([...g.lineup].sort()).toEqual(["aggro", "control"]);
    expect((await call("GET", `/api/games?run=${run}&entry=swarm`)).body.total).toBe(8);

    const g = (await call("GET", `/api/game?run=${run}&i=${pair.body.games[0].i}`)).body;
    expect(g.lineup).toEqual(pair.body.games[0].lineup);
    expect(g.views).toHaveLength(g.plies + 1);
  }, 70_000);

  it("stops a running sweep and keeps what it played", async () => {
    const started = await call("POST", "/api/sweeps", { experiment: "tiny", games: 20000, confirm: false });
    const run: string = started.body.run;
    await until(async () => ((await call("GET", "/api/runs")).body.some((r: any) => r.name === run) ? true : undefined), 30_000);
    expect((await call("POST", `/api/sweeps/${run}/stop`)).status).toBe(200);
    const end = await until(async () => {
      const s = (await call("GET", "/api/sweeps")).body.find((x: any) => x.run === run);
      return s.state === "running" ? undefined : s;
    }, 30_000);
    expect(end.state, end.log.join("\n")).toBe("stopped");
    expect(JSON.parse(readFileSync(join(root, "results", `${run}.json`), "utf8")).status).toBe("stopped");
  }, 70_000);
});
