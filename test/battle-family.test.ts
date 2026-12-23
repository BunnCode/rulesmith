import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_BRIEF } from "../src/analysis/brief.js";
import { jsonSchemaOf } from "../src/app/lib/engine.js";
import { SchemaForm } from "../src/app/rulesets/SchemaForm.js";
import { analyzeInput } from "../src/experiments/driver.js";
import { expandVariants, parseExperiment } from "../src/experiments/experiment.js";
import { mergeFiles } from "../src/games/battle/files.js";
import { getFamily, parseRules } from "../src/games/registry.js";
import { loadRules, placesOf, readFolder } from "../src/node/rulesets.js";
import { Library } from "../src/node/server/library.js";
import { withRules } from "./battle-helpers.js";

const fam = getFamily("battle");
const EMBER = "rulesets/battle/ember-arena";
const temp = () => mkdtempSync(join(tmpdir(), "battle-"));
/** A command as a user runs it. */
const run = (cli: string, ...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", `src/cli/${cli}.ts`, ...args], { encoding: "utf8" });
/** A copy of Ember Arena with a mistake in each of two files. */
function broken(): string {
  const dir = join(temp(), "broken");
  cpSync(EMBER, dir, { recursive: true });
  writeFileSync(join(dir, "decks/quick-sparks.json"), "{");
  writeFileSync(join(dir, "decks/slow-burn.json"), '{ "name": "Slow Burn", "cards": { "No Such Card": 1 } }');
  return dir;
}

describe("battle family", () => {
  it("has the folders as its presets", () => {
    expect(Object.keys(fam.presets)).toEqual(["ember-arena", "lands-and-creatures"]);
    for (const [name, preset] of Object.entries(fam.presets)) expect(preset).toEqual(parseRules("battle", mergeFiles(readFolder(`rulesets/battle/${name}`)).rules));
  });

  it("keeps the folder's order of cards and decks, and leaves the files' $schema out", () => {
    for (const [name, preset] of Object.entries(fam.presets)) {
      const folder = mergeFiles(readFolder(`rulesets/battle/${name}`)).rules;
      expect(Object.keys(preset.cards)).toEqual(Object.keys(folder.cards));
      expect(Object.keys(preset.decks)).toEqual(Object.keys(folder.decks));
      expect(JSON.stringify([preset, folder])).not.toContain("$schema");
    }
  });

  it("loads a preset, a folder or a file", () => {
    const file = join(mkdtempSync(join(tmpdir(), "battle-")), "one.json");
    writeFileSync(file, JSON.stringify(fam.presets["ember-arena"]));
    for (const spec of ["ember-arena", "rulesets/battle/ember-arena", file]) expect(loadRules("battle", spec)).toEqual(fam.presets["ember-arena"]);
    expect(() => loadRules("battle", "ember-arna")).toThrow(/ember-arena/);
  });

  it("loads a name saved under rulesets/battle, and lists the near and known names otherwise", () => {
    const root = temp(), saved = join(root, "rulesets/battle");
    cpSync(EMBER, join(saved, "my-folder"), { recursive: true });
    writeFileSync(join(saved, "my-file.json"), JSON.stringify(fam.presets["ember-arena"]));
    for (const name of ["my-folder", "my-file"]) expect(loadRules("battle", name, root)).toEqual(fam.presets["ember-arena"]);
    expect(() => loadRules("battle", "my-fil", root)).toThrow('No battle ruleset "my-fil"; did you mean "my-file"? Known: ember-arena, lands-and-creatures, my-file, my-folder');
  });

  it("takes a name without a slash for a saved game first, and anything else for a path", () => {
    const root = temp(), here = temp(), saved = join(root, "rulesets/battle"), cwd = process.cwd();
    for (const [dir, name] of [[join(saved, "test"), "Saved Test"], [join(here, "test"), "Path Test"], [join(here, "only-here"), "Only Here"]]) {
      cpSync(EMBER, dir, { recursive: true });
      const rules = readFileSync(join(dir, "rules.json"), "utf8");
      writeFileSync(join(dir, "rules.json"), rules.replace('"Ember Arena"', JSON.stringify(name)));
    }
    const names = (specs: string[]) => specs.map((spec) => loadRules("battle", spec, root).name);
    try {
      process.chdir(here);
      expect(names(["test", "./test", "only-here"])).toEqual(["Saved Test", "Path Test", "Only Here"]);
      process.chdir(join(here, "test"));
      expect(names(["."])).toEqual(["Path Test"]);
    } finally { process.chdir(cwd); }
    expect(placesOf("test")[0]).toBe("rulesets/battle/test");                    // not the folder of this repository
  });

  it("stops with every problem of a game, one per line", () => {
    const dir = broken();
    let message = "";
    try { loadRules("battle", dir); } catch (e) { message = (e as Error).message; }
    expect(message.split("\n")).toEqual([
      `${dir} has problems:`,
      expect.stringMatching(/^decks\/quick-sparks\.json, line 1: /),
      expect.stringMatching(/^decks\/slow-burn\.json.*No Such Card/),
    ]);
  });

  it("drops a single file's $schema, as for a folder", () => {
    const file = join(temp(), "one.json");
    writeFileSync(file, JSON.stringify({ $schema: "x", ...fam.presets["ember-arena"] }));
    expect(JSON.stringify(loadRules("battle", file))).not.toContain("$schema");
  });

  it("lists a game saved as one file that starts with a byte-order mark", () => {
    const root = temp(), saved = join(root, "rulesets/battle"), text = JSON.stringify(fam.presets["ember-arena"]);
    mkdirSync(saved, { recursive: true });
    writeFileSync(join(saved, "one.json"), `\uFEFF${text}`);
    writeFileSync(join(saved, "torn.json"), text.slice(0, -1));
    const entry = (name: string) => new Library(root).listRulesets().find((e) => e.name === name)!;
    expect([entry("one").title, entry("one").error]).toEqual(["Ember Arena", undefined]);
    expect(entry("torn").error).toBe('line 1: the file ends too early: a "}" is missing');
  });

  it("refuses an empty name", () => {
    for (const family of ["battle", "chesslike"]) expect(() => loadRules(family, "")).toThrow(/^The ruleset's name is empty/);
  });

  it("loads other families as the commands always have", () => {
    expect(loadRules("chesslike", "mini6").name).toBe("mini-6x6");
    const file = join(temp(), "one.json");
    writeFileSync(file, JSON.stringify(loadRules("chesslike", "mini6")));
    expect(loadRules("chesslike", file)).toEqual(loadRules("chesslike", "mini6"));
    expect(() => loadRules("chesslike", "mini7")).toThrow(/Unknown chesslike preset "mini7"/);
  });

  it("says what is simplified", () => expect(fam.notes!(withRules({ cards: { "Ash Guard": { simplified: "It never sleeps." } } }))).toEqual([
    "Abilities that trigger together happen in a fixed order; real players may choose it.",
    "Bots know both decklists, but not which cards are hidden.",
    "Each deck is one fixed list: no sideboard, and no swapping of cards for an opponent.",
    "Ash Guard: It never sleeps.",
  ]));

  it("has a sweep list each note once, whatever the number of variants", () => {
    const base = withRules({ cards: { "Ash Guard": { simplified: "It never sleeps." } } });
    const exp = parseExperiment({
      name: "notes", description: "", family: "battle", base, selfPlay: { agents: ["random"], games: 2 },
      axes: [{ name: "life", values: [{ label: "20", set: {} }, { label: "10", set: { players: { life: 10 } } }] }],
    });
    expect(analyzeInput(exp, expandVariants(exp), DEFAULT_BRIEF, [], 1).notes).toEqual(fam.notes!(base));
  });

  it("gives the app a schema whose choices are the game's own words", () => {
    expect(JSON.stringify(jsonSchemaOf("battle", fam.presets["ember-arena"]))).toContain('"Fire Dart"');
    expect(JSON.stringify(jsonSchemaOf("battle"))).not.toContain('"Fire Dart"');
  });

  it("shows every card and deck in the app's form as part of the schema", () => {
    const value = fam.presets["ember-arena"];
    const html = renderToStaticMarkup(createElement(SchemaForm, { schema: jsonSchemaOf("battle", value), value, onChange: () => {}, errors: new Map() }));
    expect(html).toContain("Fire Dart");
    expect(html).not.toContain("not part of this family");
  });
});

describe("a game's folder that can't be read", () => {
  it("is a problem of the file or folder, not a crash", () => {
    const dir = join(temp(), "odd");
    cpSync(EMBER, dir, { recursive: true });
    mkdirSync(join(dir, "decks/odd.json"));
    rmSync(join(dir, "scenarios"), { recursive: true });
    writeFileSync(join(dir, "scenarios"), "not a folder");
    const { problems } = mergeFiles(readFolder(dir));
    expect(problems.map((p) => `${p.place}: ${p.message}`)).toEqual([
      "decks/odd.json: this can't be read (EISDIR)",
      "scenarios/: this can't be read (ENOTDIR)",
    ]);
  });
});

describe("commands", () => {
  it("print the message alone for a mistyped folder or a broken game", () => {
    const check = run("check", "--rules", "no-such-folder");
    expect([check.status, check.stderr.trim()]).toEqual([1, "No folder rulesets/battle/no-such-folder or no-such-folder"]);
    const sim = run("sim", "--family", "battle", "--rules", broken());
    expect(sim.status).toBe(1);
    expect(sim.stderr).toContain("decks/quick-sparks.json, line 1: ");
    expect(sim.stderr).not.toMatch(/^\s+at /m);
  }, 30_000);

  it.each([
    ["activation", "battle", "ember-arena", '{"players":{"life":0}}', "players.life"],
    ["profile", "race", "race24", '{"trackLength":0}', "trackLength"],
  ])("%s prints the message alone for a patch that breaks the ruleset", (cli, family, rules, patch, where) => {
    const { status, stderr } = run(cli, "--family", family, "--rules", rules, "--set", patch);
    expect(status).toBe(1);
    expect(stderr).toContain(where);
    expect(stderr).not.toMatch(/^\s+at /m);
  }, 30_000);
});
