import { soak } from "../../sim/soak.js";
import { checkBattle, checkScenario, issueText, type Issue, type Origin } from "./check.js";
import { createBattle, type BattleGame } from "./engine.js";
import { readCard } from "./english.js";
import { mergeFiles, type FileText } from "./files.js";
import { wordsOf, type BattleRules, type Scenario } from "./format.js";
import { runScenario } from "./scenario.js";

/** Everything that a check of a game's folder reports, for people who design games. */

/** Many random games may have the same problem. */
const MOST_SHOWN = 10;

/** What it means if random games ended at the step limit, and what to look for. */
export const stuckTurns = (n: number, games: number): string =>
  `${n} of ${games} random games got stuck, in a turn that never ended or with more than 100 cards and abilities waiting to happen, so they were stopped as draws (step-limit). `
    + 'Either an ability can be used again and again (a "pay" that costs nothing), or a rule or ability keeps setting itself off '
    + '(an "asSoonAs" that is still true after its effects, or a "when" whose effects make it happen again).';

const counted = (n: number, what: string) => `${n || "no"} ${what}${n === 1 ? "" : "s"}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const indented = (list: string[]) => list.map((s) => `  ${s}`);

/** What is wrong with a game's files, before anything is played. */
export interface Findings {
  /** The files as one ruleset, unchecked. */
  rules: any;
  /** The checked ruleset; null while a problem keeps it from being played. */
  battle: BattleRules | null;
  origin: Origin;
  /** Problems of the files and the rules. A file's own problem has the file as its path. */
  problems: Issue[];
  warnings: Issue[];
  scenarios: ReadScenario[];
}

/** A scenario, where it stands (its number counts within its file) and its mistakes: their paths start at the scenario. */
export interface ReadScenario { scenario: Scenario; file: string; number: number; place: string; mistakes: Issue[] }

export function examine(files: FileText[]): Findings {
  const { rules, scenarios: read, origin, problems: unreadable } = mergeFiles(files);
  const { battle, problems, warnings } = checkBattle(rules, origin);
  const scenarios = read.map((one) => {
    const { file, ...scenario } = one, inFile = read.filter((s) => s.file === file), number = inFile.indexOf(one);
    const which = [inFile.length > 1 && `scenario ${number + 1}`, typeof scenario.name === "string" && `"${scenario.name}"`].filter(Boolean);
    const place = [file, ...(which.length ? [which.join(" ")] : [])].join(" › ");
    const mistakes = checkScenario(rules, scenario, origin).map((m) => ({ ...m, place: m.path.length ? `${place} › ${m.place}` : place }));
    return { scenario, file, number, place, mistakes };
  });
  return { rules, battle, origin, problems: [...unreadable, ...problems], warnings, scenarios };
}

/** Plays the scenarios that have no mistakes. `failed`: what went wrong; [] if it passed. */
export const playScenarios = (game: BattleGame, scenarios: ReadScenario[]): (ReadScenario & { failed: string[] })[] =>
  scenarios.filter((s) => !s.mistakes.length).map((s) => ({ ...s, failed: runScenario(game, s.scenario) }));

/** `games`: how many random ones to play; `cards`: also read every card out. A game that only has warnings is `ok`. */
export function inspect(files: FileText[], o: { games: number; cards: boolean }): { ok: boolean; lines: string[] } {
  const { rules: raw, battle, problems, warnings, scenarios } = examine(files);
  const wrong = [...problems, ...scenarios.flatMap((s) => s.mistakes)].map(issueText);
  const { cards, decks } = wordsOf(raw);
  const lines = [
    `${typeof raw.name === "string" && raw.name ? raw.name : "A game without a name"}: ${counted(cards.length, "card")}, ${counted(decks.length, "deck")}`,
    capital(`${counted(wrong.length, "problem")}, ${counted(warnings.length, "warning")}${wrong.length + warnings.length ? ":" : "."}`),
    ...indented([...wrong, ...warnings.map(issueText)]),
  ];
  if (!battle) return { ok: false, lines: [...lines, "The scenarios and random games can't run before the problems are solved."] };

  const game = createBattle(battle);
  const results = playScenarios(game, scenarios);
  const failed = results.flatMap(({ place, failed }) => failed.map((text) => `${place}: ${text}`));
  const passed = results.filter((r) => !r.failed.length).length;
  lines.push(scenarios.length ? `Scenarios: ${passed} of ${scenarios.length} pass.` : "Scenarios: none.", ...indented(failed));

  let broken = 0;
  if (o.games > 0) {
    const { games, steps, ms, reasons, problems } = soak(game, { games: o.games, seed: 1 });
    broken = problems.length;
    const endings = Object.entries(reasons).sort(([, a], [, b]) => b - a).map(([reason, n]) => `${reason} ${n}`).join(", ");
    lines.push(
      `Random games: ${games - broken} of ${games} finished and replayed the same${endings && ` (${endings})`}; `
        + `${Math.round(steps / games)} steps a game, ${(ms * 1000 / Math.max(steps, 1)).toFixed(1)} µs a step.`,
      ...(reasons["step-limit"] ? [`Warning: ${stuckTurns(reasons["step-limit"], games)}`] : []),
      ...indented(problems.slice(0, MOST_SHOWN)), ...(broken > MOST_SHOWN ? [`  … and ${broken - MOST_SHOWN} more`] : []),
    );
  }
  if (o.cards) lines.push(...Object.keys(battle.cards).map((name) => readCard(battle, name)));
  return { ok: !wrong.length && !failed.length && !broken, lines };
}
