import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BRIEF, parseBrief } from "../../analysis/brief.js";
import { expandVariants, parseExperiment } from "../../experiments/experiment.js";
import { FAMILIES, getFamily, makeGame, parseRules } from "../../games/registry.js";
import { PlaytestSchema, type Playtest } from "../../sim/playtest.js";
import { replayMoves } from "../../sim/replay.js";
import { HttpError } from "./http.js";

/**
 * The designer's files: rulesets, experiments, briefs and playtests, as plain JSON in the
 * repo so they can be diffed and versioned. Everything is validated before it is written,
 * with the same schemas the CLI uses, and stored exactly as the author wrote it (defaults
 * left out stay out).
 *
 *   rulesets/<family>/<name>.json   experiments/<name>.json   briefs/<name>.json
 *   playtests/<family>.jsonl        (one game per line, appended)
 */

const NAME = /^[\w.-]+$/;

export function checkName(name: string, what = "name"): string {
  if (!NAME.test(name) || name.includes("..")) throw new HttpError(400, `invalid ${what} "${name}": use letters, digits, _ . - only`);
  return name;
}

function checkFamily(family: string): string {
  if (!FAMILIES[family]) throw new HttpError(404, `unknown family "${family}"; have ${Object.keys(FAMILIES).join(", ")}`);
  return family;
}

/** Turn a thrown validation error into a 422 with its message (which lists every problem). */
function validated<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    throw new HttpError(422, (e as Error).message);
  }
}

const readJsonFile = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const writeJsonFile = (path: string, body: unknown) => writeFileSync(path, JSON.stringify(body, null, 2) + "\n");

export interface RulesetEntry {
  family: string;
  name: string;
  /** The ruleset's own `name` field, when it has one. */
  title?: string;
  /** Built into the code (read-only). */
  preset: boolean;
  mtime?: number;
  /** Validation problem, for files that no longer validate (e.g. after a schema change). */
  error?: string;
}

export interface ExperimentEntry { name: string; description: string; family: string; variants: number; mtime: number; error?: string }
export interface BriefEntry { name: string; description: string; builtin: boolean; error?: string }

export class Library {
  constructor(readonly root = ".") {}

  private dir(...parts: string[]) { return join(this.root, ...parts); }

  // ---- rulesets ---------------------------------------------------------------------------

  listRulesets(): RulesetEntry[] {
    const out: RulesetEntry[] = [];
    for (const fam of Object.values(FAMILIES)) {
      for (const [name, rules] of Object.entries(fam.presets)) {
        out.push({ family: fam.id, name, title: (rules as { name?: string }).name, preset: true });
      }
      const d = this.dir("rulesets", fam.id);
      if (!existsSync(d)) continue;
      for (const f of readdirSync(d).filter((f) => f.endsWith(".json")).sort()) {
        const path = join(d, f);
        const e: RulesetEntry = { family: fam.id, name: f.slice(0, -5), preset: false, mtime: statSync(path).mtimeMs };
        try {
          const raw = readJsonFile(path) as { name?: string };
          e.title = typeof raw?.name === "string" ? raw.name : undefined;
          parseRules(fam.id, raw);
        } catch (err) { e.error = (err as Error).message; }
        out.push(e);
      }
    }
    return out;
  }

  /** A ruleset as written (library file) or a preset (complete). */
  getRuleset(family: string, name: string): { rules: unknown; preset: boolean } {
    checkFamily(family);
    checkName(name);
    const path = this.dir("rulesets", family, `${name}.json`);
    if (existsSync(path)) return { rules: readJsonFile(path), preset: false };
    const preset = getFamily(family).presets[name];
    if (preset) return { rules: preset, preset: true };
    throw new HttpError(404, `no ${family} ruleset "${name}"`);
  }

  saveRuleset(family: string, name: string, rules: unknown): { family: string; name: string } {
    checkFamily(family);
    checkName(name);
    if (getFamily(family).presets[name]) throw new HttpError(409, `"${name}" is a built-in preset; save under another name`);
    validated(() => makeGame({ family, rules }));
    mkdirSync(this.dir("rulesets", family), { recursive: true });
    writeJsonFile(this.dir("rulesets", family, `${name}.json`), rules);
    return { family, name };
  }

  deleteRuleset(family: string, name: string): { deleted: boolean } {
    checkFamily(family);
    const path = this.dir("rulesets", family, `${checkName(name)}.json`);
    if (!existsSync(path)) throw new HttpError(404, `no ${family} ruleset file "${name}"`);
    unlinkSync(path);
    return { deleted: true };
  }

  // ---- experiments ------------------------------------------------------------------------

  listExperiments(): ExperimentEntry[] {
    const d = this.dir("experiments");
    if (!existsSync(d)) return [];
    return readdirSync(d).filter((f) => f.endsWith(".json")).sort().map((f) => {
      const path = join(d, f);
      const e: ExperimentEntry = { name: f.slice(0, -5), description: "", family: "?", variants: 0, mtime: statSync(path).mtimeMs };
      try {
        const raw = readJsonFile(path) as { description?: string; family?: string };
        e.description = raw.description ?? "";
        e.family = raw.family ?? "chesslike";
        e.variants = expandVariants(parseExperiment(raw)).length;
      } catch (err) { e.error = (err as Error).message; }
      return e;
    });
  }

  getExperiment(name: string): unknown {
    const path = this.dir("experiments", `${checkName(name)}.json`);
    if (!existsSync(path)) throw new HttpError(404, `no experiment "${name}"`);
    return readJsonFile(path);
  }

  /** Validate an experiment completely: schema, every variant's rules, and the brief it names. */
  validateExperiment(def: unknown): { variants: number } {
    return validated(() => {
      const exp = parseExperiment(def);
      if (typeof exp.brief === "string") this.getBrief(exp.brief);
      return { variants: expandVariants(exp).length };
    });
  }

  saveExperiment(name: string, def: unknown): { name: string; variants: number } {
    checkName(name);
    const declared = (def as { name?: unknown })?.name;
    if (declared !== name) throw new HttpError(422, `the experiment's "name" field (${JSON.stringify(declared)}) must match its file name "${name}"`);
    const { variants } = this.validateExperiment(def);
    mkdirSync(this.dir("experiments"), { recursive: true });
    writeJsonFile(this.dir("experiments", `${name}.json`), def);
    return { name, variants };
  }

  deleteExperiment(name: string): { deleted: boolean } {
    const path = this.dir("experiments", `${checkName(name)}.json`);
    if (!existsSync(path)) throw new HttpError(404, `no experiment "${name}"`);
    unlinkSync(path);
    return { deleted: true };
  }

  // ---- briefs -----------------------------------------------------------------------------

  listBriefs(): BriefEntry[] {
    const out: BriefEntry[] = [{ name: "default", description: DEFAULT_BRIEF.description, builtin: true }];
    const d = this.dir("briefs");
    if (!existsSync(d)) return out;
    for (const f of readdirSync(d).filter((f) => f.endsWith(".json")).sort()) {
      const e: BriefEntry = { name: f.slice(0, -5), description: "", builtin: false };
      try {
        const b = parseBrief(readJsonFile(join(d, f)));
        e.description = b.description;
      } catch (err) { e.error = (err as Error).message; }
      out.push(e);
    }
    return out;
  }

  getBrief(name: string): unknown {
    if (name === "default") return DEFAULT_BRIEF;
    const path = this.dir("briefs", `${checkName(name, "brief name")}.json`);
    if (!existsSync(path)) throw new HttpError(404, `no brief "${name}"`);
    return readJsonFile(path);
  }

  saveBrief(name: string, brief: unknown): { name: string } {
    checkName(name);
    if (name === "default") throw new HttpError(409, `"default" is built in; save under another name`);
    const b = validated(() => parseBrief(brief));
    if (b.name !== name) throw new HttpError(422, `the brief's "name" field ("${b.name}") must match its file name "${name}"`);
    mkdirSync(this.dir("briefs"), { recursive: true });
    writeJsonFile(this.dir("briefs", `${name}.json`), brief);
    return { name };
  }

  // ---- playtests --------------------------------------------------------------------------

  /**
   * Append a played game. It must validate and replay exactly to its recorded ending, so
   * every saved playtest can be watched again and re-analysed later.
   */
  addPlaytest(body: unknown): { family: string; index: number } {
    const p = validated(() => {
      const t = PlaytestSchema.parse(body);
      const game = makeGame({ family: t.family, rules: t.rules });
      if (t.seats.length !== game.numPlayers) throw new Error(`${t.seats.length} seats for a ${game.numPlayers}-player game`);
      const { states } = replayMoves(game, t.record.moves);
      const end = states[states.length - 1];
      const o = game.outcome(end);
      if (!o) throw new Error("the recorded moves do not reach the end of the game");
      if (o.reason !== t.record.reason) throw new Error(`recorded ending "${t.record.reason}" but the moves end by "${o.reason}"`);
      return t;
    });
    checkFamily(p.family);
    mkdirSync(this.dir("playtests"), { recursive: true });
    const path = this.dir("playtests", `${p.family}.jsonl`);
    const before = existsSync(path) ? this.readPlaytests(p.family).length : 0;
    appendFileSync(path, JSON.stringify(p) + "\n");
    return { family: p.family, index: before };
  }

  readPlaytests(family: string): Playtest[] {
    checkFamily(family);
    const path = this.dir("playtests", `${family}.jsonl`);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Playtest);
  }

  listPlaytests(): (Playtest & { index: number })[] {
    return Object.keys(FAMILIES).flatMap((f) => this.readPlaytests(f).map((p, index) => ({ ...p, index })));
  }
}
