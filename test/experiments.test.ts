import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { expandVariants, mergePatch, parseExperiment } from "../src/experiments/experiment.js";
import { schemaFiles } from "../src/experiments/json-schemas.js";
import { makeGame, parseRules, resolveRules } from "../src/games/registry.js";
import { MINI6, withRules } from "../src/games/chesslike/rules.js";
import { replacePiece } from "../src/games/chesslike/family.js";

const loadJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));

describe("ruleset schema", () => {
  it("accepts the presets and fills defaults", () => {
    expect(resolveRules("chesslike", "chess").maxPlies).toBe(300);
    const { checkRule, stalemate, maxPlies, mirror, ...minimal } = MINI6;
    const r = parseRules("chesslike", minimal);
    expect([r.checkRule, r.stalemate, r.mirror]).toEqual([true, "draw", "flip"]);
  });

  it("reports every problem with its path", () => {
    const bad = withRules(MINI6, {
      width: 5,
      pieces: { ...MINI6.pieces, X: { name: "Bad", betza: "Xq" }, P: { ...MINI6.pieces.P, promotesTo: ["Z"] } },
    });
    expect(() => parseRules("chesslike", bad)).toThrow(/setup\.0: row "RNBKQR" is not 5 wide/);
    expect(() => parseRules("chesslike", bad)).toThrow(/pieces\.X\.betza/);
    expect(() => parseRules("chesslike", bad)).toThrow(/P promotes to unknown piece Z/);
    expect(() => parseRules("chesslike", { ...MINI6, height: 3 })).toThrow(/allows 1/);
    expect(() => parseRules("chesslike", { ...MINI6, width: 40 })).toThrow(/width/);
  });

  it("builds games from plain data", () => {
    const g = makeGame({ family: "chesslike", rules: MINI6 });
    expect(g.family).toBe("chesslike");
    expect(g.legalMoves(g.initialState()).length).toBeGreaterThan(0);
    expect(() => makeGame({ family: "nope", rules: {} })).toThrow(/Unknown game family/);
  });
});

describe("declarative experiments", () => {
  it("merge patch merges objects, replaces arrays, deletes on null", () => {
    expect(mergePatch({ a: { b: 1, c: 2 }, d: [1, 2] }, { a: { b: 3, c: null }, d: [9] }))
      .toEqual({ a: { b: 3 }, d: [9] });
  });

  it("every experiment file is valid and expands to valid variants", () => {
    for (const f of readdirSync("experiments").filter((f) => f.endsWith(".json"))) {
      const exp = parseExperiment(loadJson(`experiments/${f}`));
      const variants = expandVariants(exp);
      expect(variants.length).toBe(exp.axes.reduce((n, a) => n * a.values.length, 1));
    }
  });

  it("JSON experiments reproduce the M0 code-defined variants exactly", () => {
    const rules = expandVariants(parseExperiment(loadJson("experiments/mini6-rules.json")));
    const dbl = rules.find((v) => v.name === "king=capture | stalemate=loses | pawn=double")!.rules;
    expect(dbl).toEqual({
      ...withRules(MINI6, {
        checkRule: false, stalemate: "loss",
        pieces: { P: { ...MINI6.pieces.P, betza: "mfWcfFifmW2" } },
      }),
      name: "mini-6x6 [king=capture | stalemate=loses | pawn=double]",
    });
    const swap = expandVariants(parseExperiment(loadJson("experiments/mini6-knight-swap.json")));
    const nn = swap.find((v) => v.labels.N === "nightrider NN")!.rules;
    expect(nn.pieces).toEqual(replacePiece(MINI6, "N", "Nightrider", "NN").pieces);
    // Baselines were produced from the same rulesets.
    const base = loadJson("baselines/m0/mini6-knight-swap.json");
    for (const v of swap) {
      const { name: _a, ...mine } = v.rules;
      const { name: _b, ...theirs } = base.variants.find((b: any) => b.variant === v.name).rules;
      expect(mine).toEqual(theirs);
    }
  });

  it("rejects bad experiments with readable errors", () => {
    const exp = loadJson("experiments/mini6-rules.json");
    expect(() => parseExperiment({ ...exp, selfPlay: { agent: "ab", games: 10 } })).toThrow(/selfPlay\.agent/);
    const badSet = { ...exp, axes: [{ name: "w", values: [{ label: "huge", set: { width: 99 } }] }] };
    expect(() => expandVariants(parseExperiment(badSet))).toThrow(/Variant "w=huge"[\s\S]*width/);
    const badT = { ...exp, axes: [{ name: "t", values: [{ label: "x", transform: "nope" }] }] };
    expect(() => expandVariants(parseExperiment(badT))).toThrow(/Unknown chesslike transform/);
  });

  it("committed JSON Schemas are up to date (run `npm run schemas`)", () => {
    for (const [file, content] of Object.entries(schemaFiles())) {
      expect(readFileSync(`schemas/${file}`, "utf8").replace(/\r\n/g, "\n")).toBe(content);
    }
  });
});
