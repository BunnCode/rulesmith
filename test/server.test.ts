import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { results, winnerOf } from "../src/core/game.js";
import type { FileText } from "../src/games/battle/files.js";
import { makeGame } from "../src/games/registry.js";
import { current, playMove, startLine } from "../src/app/play/session.js";
import { HUMAN, type Playtest } from "../src/sim/playtest.js";
import { startAppServer, type AppServer } from "../src/node/server/app-server.js";
import { readFolder } from "../src/node/rulesets.js";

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

describe("app server: game folders", () => {
  const files = readFolder("rulesets/battle/ember-arena");
  const change = (path: string, from: string, to: string, of: FileText[] = files) =>
    of.map((f) => (f.path === path ? { path, text: f.text.replace(from, to) } : f));
  const edited = change("cards/fighters.json", '"power": 2, "health": 1', '"power": 3, "health": 1');
  const disk = (p: string) => readFileSync(join(root, "rulesets/battle/mine", p), "utf8");
  const game = (name: string) => join(root, "rulesets/battle", name);
  const at = "/api/rulesets/battle/mine/files";

  it("saves a folder, keeps changes made on disk, and deletes only what is a game's", async () => {
    expect((await call("PUT", at, { files, base: null })).status).toBe(200);
    expect((await call("GET", "/api/rulesets/battle/mine")).body.files).toEqual(files);
    expect((await call("PUT", at, { files, base: null })).status).toBe(409);                       // the name is taken
    const mtime = statSync(join(root, "rulesets/battle/mine/rules.json")).mtimeMs;
    expect((await call("PUT", at, { files: edited, base: files })).status).toBe(200);
    expect(disk("cards/fighters.json")).toContain('"power": 3, "health": 1');
    expect(statSync(join(root, "rulesets/battle/mine/rules.json")).mtimeMs).toBe(mtime);           // untouched
    const late = await call("PUT", at, { files, base: files });                                    // the disk has moved on since
    expect([late.status, late.body.error]).toEqual([409, "cards/fighters.json has changed on disk since you opened it. Reload it, or save your version under another name."]);
    expect((await call("PUT", at, { files: [{ path: "../x.json", text: "{}" }], base: edited })).status).toBe(400);
    mkdirSync(join(root, "rulesets/battle/mine/.git"));
    expect((await call("DELETE", "/api/rulesets/battle/mine")).status).toBe(409);                  // it holds more than the game
    expect(existsSync(join(game("mine"), "rules.json"))).toBe(true);
    rmSync(join(game("mine"), ".git"), { recursive: true });
    expect((await call("DELETE", "/api/rulesets/battle/mine")).status).toBe(200);
    expect(existsSync(game("mine"))).toBe(false);
  });

  it("writes a changed file in the one layout, deletes a removed one, and nothing when the game has a problem", async () => {
    const url = "/api/rulesets/battle/tidy/files", folder = game("tidy");
    expect((await call("PUT", url, { files, base: null })).status).toBe(200);
    const broken = change("cards/tricks.json", "{", "", edited);
    const refused = await call("PUT", url, { files: broken, base: files });
    expect([refused.status, refused.body.error]).toEqual([422, expect.stringContaining("cards/tricks.json, line")]);
    expect(readFolder(folder)).toEqual(files);                                                     // not even the good file

    const squeezed = files.map((f) => (f.path === "decks/slow-burn.json" ? { path: f.path, text: JSON.stringify(JSON.parse(f.text)) } : f))
      .filter((f) => f.path !== "scenarios/swift.json");
    const saved = await call("PUT", url, { files: squeezed, base: files });
    expect(saved.body).toEqual({ name: "tidy", files: files.filter((f) => f.path !== "scenarios/swift.json") });
    expect(existsSync(join(folder, "scenarios/swift.json"))).toBe(false);

    // A new file on disk is a change, too.
    writeFileSync(join(folder, "cards/extra.json"), "{}\n");
    expect((await call("PUT", url, { files: squeezed, base: saved.body.files })).body.error).toMatch(/^cards\/extra\.json has changed on disk/);
    rmSync(folder, { recursive: true });
  });

  it("lists folders with their first problem, and leaves built-in games alone", async () => {
    mkdirSync(game("half"), { recursive: true });
    mkdirSync(game("ember-arena"), { recursive: true });                                           // the preset's own folder
    const list: any[] = (await call("GET", "/api/library")).body.rulesets.filter((r: any) => r.family === "battle");
    expect(list.filter((r) => r.name === "ember-arena")).toEqual([expect.objectContaining({ preset: true, folder: true })]);
    expect(list).toContainEqual(expect.objectContaining({ name: "half", preset: false, folder: true, error: "rules.json: this file is missing" }));
    expect((await call("GET", "/api/rulesets/battle/half")).body.problems[0].message).toBe("this file is missing");

    const preset = (await call("GET", "/api/rulesets/battle/ember-arena")).body;
    expect(preset).toMatchObject({ preset: true, files });                                         // scenarios included
    // Windows takes these for the preset's own folder.
    for (const name of ["ember-arena", "Ember-Arena", "ember-arena."]) {
      expect((await call("PUT", `/api/rulesets/battle/${name}/files`, { files: edited, base: files })).status, name).toBeGreaterThanOrEqual(400);
      expect((await call("DELETE", `/api/rulesets/battle/${name}`)).status, name).toBeGreaterThanOrEqual(400);
    }
    expect(existsSync(game("ember-arena"))).toBe(true);
    rmSync(game("half"), { recursive: true });
    rmSync(game("ember-arena"), { recursive: true });
  });

  it("keeps cards of local- folders out of everything that git sees", async () => {
    const cart = { path: "cards/coal.json", text: '{\n  "Coal Cart": {\n    "type": "fighter", "cost": { "energy": 1 }, "power": 1, "health": 2\n  }\n}\n' };
    const local = [...files, cart].sort((a, b) => (a.path < b.path ? -1 : 1));
    const save = (name: string, body: FileText[]) => call("PUT", `/api/rulesets/battle/${name}/files`, { files: body, base: null });
    expect((await save("local-x", local)).status).toBe(200);
    const why = '"Coal Cart" comes from local-x, which must stay out of git.';
    const under = `${why} Start the copy's name with "local-".`;

    const copy = await save("mine-2", local);
    expect([copy.status, copy.body.error]).toEqual([422, under]);
    expect(existsSync(game("mine-2"))).toBe(false);
    const rules = (await call("GET", "/api/rulesets/battle/local-x")).body.rules;
    const single = await call("PUT", "/api/rulesets/battle/mine-2", rules);
    expect([single.status, single.body.error]).toEqual([422, under]);
    expect((await save("local-mine", local)).status).toBe(200);
    expect((await call("PUT", "/api/rulesets/battle/local-mine", rules)).status).toBe(409);        // a folder has the name
    expect((await save("mine-3", files)).status).toBe(200);                                        // a built-in game's cards are no secret

    const run = { name: "cart", description: "", family: "battle", base: rules, axes: [], selfPlay: { agents: ["random"], games: 1 } };
    const experiment = await call("PUT", "/api/experiments/cart", run);
    expect([experiment.status, experiment.body.error]).toEqual([422, `${why} Run it without saving: the run file keeps the rules.`]);
    const patched = { ...run, base: "ember-arena", axes: [{ name: "with", values: [{ label: "cart", set: { cards: { "Coal Cart": JSON.parse(cart.text)["Coal Cart"] } } }] }] };
    expect((await call("PUT", "/api/experiments/cart", patched)).status).toBe(422);
    expect(existsSync(join(root, "experiments/cart.json"))).toBe(false);

    const g = makeGame({ family: "battle", rules });
    let line = startLine(g, 1);
    while (g.actor(current(line)) !== null) line = playMove(line, g, g.legalMoves(current(line))[0], 1);
    const o = g.outcome(current(line))!;
    const played: Playtest = {
      format: 1, family: "battle", ruleset: "local-x", rules, seats: [HUMAN, "random"], seed: 1,
      playedAt: new Date().toISOString(), durationSec: 1, undos: 0,
      record: { moves: line.texts, actors: line.actors, plies: line.texts.length, scores: o.scores, results: results(o, g.teams), winner: winnerOf(o, g.teams), reason: o.reason },
      rating: null,
    };
    expect((await call("POST", "/api/playtests", played)).body).toEqual({ family: "battle", index: 0 });
    expect((await call("POST", "/api/playtests", { ...played, ruleset: "renamed" })).body).toEqual({ family: "battle", index: 1 });
    expect(existsSync(join(root, "playtests", "battle.jsonl"))).toBe(false);
    expect(readFileSync(join(root, "results/local-playtests/battle.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
    expect((await call("GET", "/api/playtests")).body.playtests.filter((p: any) => p.family === "battle")).toHaveLength(2);

    // While a local file can't be read, a card that no built-in game has may be one of its own.
    writeFileSync(join(game("local-x"), "cards/coal.json"), "{");
    rmSync(game("local-mine"), { recursive: true });
    const unsure = await save("mine-4", local);
    expect([unsure.status, unsure.body.error]).toEqual([422, expect.stringContaining("local-x/cards/coal.json can't be read")]);
    expect((await save("mine-4", files)).status).toBe(200);
  });
});

describe("app server: game folders, what could go wrong", () => {
  const files = readFolder("rulesets/battle/ember-arena");
  const dir = (...p: string[]) => join(root, "rulesets/battle", ...p);
  const card = (name: string) => `{\n  "${name}": {\n    "type": "fighter", "cost": { "energy": 1 }, "power": 1, "health": 2\n  }\n}\n`;
  const save = (name: string, body: FileText[], base: FileText[] | null = null) => call("PUT", `/api/rulesets/battle/${name}/files`, { files: body, base });
  const sorted = (body: FileText[]) => [...body].sort((a, b) => (a.path < b.path ? -1 : 1));
  const rulesetAt = (p: string) => readFileSync(dir(p), "utf8");
  const put = (path: string, text: string) => (files.some((f) => f.path === path)
    ? files.map((f) => (f.path === path ? { path, text } : f)) : sorted([...files, { path, text }]));
  const local = (folder: string, name: string) => {
    mkdirSync(join(folder, "cards"), { recursive: true });
    writeFileSync(join(folder, "cards/own.json"), card(name));
  };

  it("guards the cards of a local folder that is a link, and refuses what it can't classify", async () => {
    rmSync(dir("local-x"), { recursive: true, force: true });                                      // left by the tests above
    const elsewhere = join(root, "elsewhere");
    local(elsewhere, "Coal Cart");
    mkdirSync(dir(), { recursive: true });
    symlinkSync(elsewhere, dir("local-link"), "junction");
    const refused = await save("linked", put("cards/own.json", card("Coal Cart")));
    expect([refused.status, refused.body.error]).toEqual([422, expect.stringContaining('"Coal Cart" comes from local-link')]);
    rmSync(elsewhere, { recursive: true });                                                        // the link now leads nowhere
    const unsure = await save("linked", put("cards/own.json", card("Coal Cart")));
    expect([unsure.status, unsure.body.error]).toEqual([422, expect.stringContaining("local-link can't be read")]);
    expect(existsSync(dir("linked"))).toBe(false);
    rmSync(dir("local-link"), { recursive: true });
  });

  it("finds a local card's name in any text and in any name that is written", async () => {
    local(dir("local-z"), "Zorp");
    local(dir("local-c"), "Coal Cart");
    local(dir("local-d"), "Guard");                                                                // a word of the built-in "Ash Guard"
    const refused = async (what: string, r: Promise<{ status: number; body: any }>, name: string) => {
      const { status, body } = await r;
      expect([status, body.error], what).toEqual([422, expect.stringContaining(`"${name}" comes from`)]);
    };
    const scenario = (s: object) => put("scenarios/more.json", `${JSON.stringify({ name: "x", moves: [], ...s })}\n`);
    await refused("a scenario's name", save("leak", scenario({ name: "Zorp hits" })), "Zorp");
    await refused("a move", save("leak", scenario({ moves: ["play Zorp > P2"] })), "Zorp");
    await refused("a note", save("leak", scenario({ note: "about Zorp." })), "Zorp");
    await refused("other capitals and spaces", save("leak", scenario({ note: "a COAL   cart here" })), "Coal Cart");
    await refused("a file's name", save("leak", sorted([...files, { path: "decks/Coal-Cart.json", text: '{ "name": "d", "cards": { "Ember": 1 } }' }])), "Coal Cart");
    await refused("a game's name", save("coal_cart", files), "Coal Cart");
    expect((await save("fine", files)).status).toBe(200);                                          // "Guard" only within "Ash Guard"
    expect((await save("fine-zorpish", scenario({ note: "zorpish, a zorp in lower case" }))).status).toBe(200);

    const lines = { name: "l", width: 3, height: 3, k: 3 };
    await refused("another family's ruleset", call("PUT", "/api/rulesets/lines/l", { ...lines, name: "Coal Cart" }), "Coal Cart");
    await refused("its file's name", call("PUT", "/api/rulesets/lines/Coal.Cart", lines), "Coal Cart");
    expect((await call("PUT", "/api/rulesets/lines/local-l", { ...lines, name: "Coal Cart" })).status).toBe(200);
    await refused("an experiment", call("PUT", "/api/experiments/z", { ...tiny, name: "z", description: "does Zorp win" }), "Zorp");
    await refused("an experiment's name", call("PUT", "/api/experiments/zorp", { ...tiny, name: "zorp" }), "Zorp");
    const brief = { ...(await call("GET", "/api/briefs/default")).body, name: "b" };
    await refused("a brief", call("PUT", "/api/briefs/b", { ...brief, description: "for Zorp" }), "Zorp");
    expect((await call("PUT", "/api/briefs/b", brief)).status).toBe(200);
    for (const name of ["local-z", "local-c", "local-d", "fine", "fine-zorpish"]) rmSync(dir(name), { recursive: true });
  });

  it("takes a word of the format for no card, though a local card is called the same", async () => {
    local(dir("local-w"), "Draw");                                                                 // an effect
    local(dir("local-v"), "Fighter");                                                              // a type of the built-in game
    local(dir("local-u"), "Luck");                                                                 // a field of experiments
    const note = (text: string) => put("scenarios/more.json", `${JSON.stringify({ name: "x", moves: [], note: text })}\n`);
    expect((await save("fine", files)).status).toBe(200);
    expect((await call("PUT", "/api/experiments/z", { ...tiny, name: "z", luck: { seeds: 3, replicates: 2 } })).status).toBe(200);
    // The card itself is found as before, under any capitals.
    for (const body of [put("cards/own.json", card("Draw")), put("cards/own.json", card("draw")), note("play Draw > P2"), note("Draw")]) {
      const { status, body: { error } } = await save("leak", body);
      expect([status, error]).toEqual([422, expect.stringContaining('"Draw" comes from local-w')]);
    }
    for (const name of ["local-w", "local-v", "local-u", "fine"]) rmSync(dir(name), { recursive: true });
  });

  it("opens and saves a game that is one file, and keeps it one file", async () => {
    const rules = (await call("GET", "/api/rulesets/battle/ember-arena")).body.rules;
    mkdirSync(dir(), { recursive: true });
    writeFileSync(dir("single.json"), JSON.stringify(rules));
    const opened = (await call("GET", "/api/rulesets/battle/single")).body;
    expect(opened).toMatchObject({ preset: false, problems: [], files: [{ path: "rules.json", text: JSON.stringify(rules) }] });

    const changed = [{ path: "rules.json", text: JSON.stringify({ ...rules, name: "One file" }) }];
    const more = await save("single", sorted([...changed, files[0]]), opened.files);
    expect([more.status, more.body.error]).toEqual([422, expect.stringMatching(/is one file.*another name makes a folder/)]);
    expect((await save("single", [], opened.files)).status).toBe(422);
    expect(rulesetAt("single.json")).toBe(JSON.stringify(rules));

    const saved = await save("single", changed, opened.files);
    expect(saved.status).toBe(200);
    expect(rulesetAt("single.json")).toContain('\n  "name": "One file",\n');
    expect(saved.body.files).toEqual([{ path: "rules.json", text: rulesetAt("single.json") }]);
    expect(existsSync(dir("single"))).toBe(false);
    const late = await save("single", changed, opened.files);
    expect([late.status, late.body.error]).toEqual([409, "rules.json has changed on disk since you opened it. Reload it, or save your version under another name."]);
    expect((await save("single", changed)).status).toBe(409);                                      // the name is taken
    rmSync(dir("single.json"));
  });

  it("changes nothing when a file can't be written, and renames a file in its capitals only", async () => {
    expect((await save("stuck", files)).status).toBe(200);
    const next = files.filter((f) => f.path !== "scenarios/swift.json").map((f) => (
      f.path === "cards/fighters.json" ? { path: f.path, text: f.text.replace('"power": 2, "health": 1', '"power": 3, "health": 1') }
        : f.path === "rules.json" ? { path: f.path, text: f.text.replace('"life": 20', '"life": 21') } : f));
    chmodSync(dir("stuck/rules.json"), 0o444);
    const failed = await save("stuck", next, files);
    chmodSync(dir("stuck/rules.json"), 0o644);
    expect([failed.status, failed.body.error]).toEqual([500, expect.stringMatching(/rules\.json.*nothing was changed/)]);
    expect(readFolder(dir("stuck"))).toEqual(files);
    expect(readdirSync(dir("stuck"), { recursive: true }).filter((f) => String(f).endsWith(".saving"))).toEqual([]);
    expect((await save("stuck", next, files)).body.files).toEqual(next);

    const renamed = sorted(next.map((f) => (f.path === "cards/tricks.json" ? { path: "cards/Tricks.json", text: f.text } : f)));
    expect((await save("stuck", renamed, next)).body.files).toEqual(renamed);
    rmSync(dir("stuck"), { recursive: true });
  });

  it("reports a file name that can't be saved, and takes no game named like a file", async () => {
    expect((await save("odd", files)).status).toBe(200);
    writeFileSync(dir("odd/cards/my cards.json"), "{}\n");
    expect((await call("GET", "/api/rulesets/battle/odd")).body.problems).toEqual([
      expect.objectContaining({ place: "cards/my cards.json", message: expect.stringContaining("can't be saved") })]);
    expect((await save("mine.json", files)).status).toBe(400);
    const { rules } = (await call("GET", "/api/rulesets/battle/ember-arena")).body;
    expect((await call("PUT", "/api/rulesets/battle/mine.json", rules)).status).toBe(400);
    expect(existsSync(dir("mine.json.json"))).toBe(false);
    mkdirSync(dir("hand.json"));
    const list: any[] = (await call("GET", "/api/library")).body.rulesets.filter((r: any) => r.family === "battle");
    expect(list.filter((r) => r.name === "hand")).toEqual([]);
    expect((await call("GET", "/api/rulesets/battle/hand")).status).toBe(404);
    rmSync(dir("odd"), { recursive: true });
    // A folder that was made by hand under such a name is listed, so it can be deleted, too.
    writeFileSync(dir("hand.json/rules.json"), "{}\n");
    expect((await call("DELETE", "/api/rulesets/battle/hand.json")).status).toBe(200);
    expect(existsSync(dir("hand.json"))).toBe(false);
  });

  it("leaves nothing behind when a new game can't be saved, so that the next try can work", async () => {
    // Windows and Linux allow no file name as long as this one, so writing it fails.
    const long = sorted([...files, { path: `scenarios/${"x".repeat(300)}.json`, text: '{ "name": "x", "moves": [] }' }]);
    const failed = await save("fresh", long);
    expect([failed.status, failed.body.error]).toEqual([500, expect.stringContaining("nothing was changed")]);
    expect(existsSync(dir("fresh"))).toBe(false);
    expect((await save("fresh", files)).status).toBe(200);
    rmSync(dir("fresh"), { recursive: true });
  });
});
