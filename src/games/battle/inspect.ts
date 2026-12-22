import { soak } from "../../sim/soak.js";
import { checkBattle, checkScenario, issueText } from "./check.js";
import { createBattle } from "./engine.js";
import { readCard } from "./english.js";
import { mergeFiles, type FileText } from "./files.js";
import { wordsOf } from "./format.js";
import { runScenario } from "./scenario.js";

/** Everything that a check of a game's folder reports, for people who design games. */

/** Many random games may have the same problem. */
const MOST_SHOWN = 10;

const counted = (n: number, what: string) => `${n || "no"} ${what}${n === 1 ? "" : "s"}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const indented = (list: string[]) => list.map((s) => `  ${s}`);

/** `games`: how many random ones to play; `cards`: also read every card out. A game that only has warnings is `ok`. */
export function inspect(files: FileText[], o: { games: number; cards: boolean }): { ok: boolean; lines: string[] } {
  const { rules: raw, scenarios: read, origin, problems: unreadable } = mergeFiles(files);
  const { battle, problems, warnings } = checkBattle(raw, origin);
  const scenarios = read.map((one) => {
    const { file, ...scenario } = one, inFile = read.filter((s) => s.file === file);
    const which = [inFile.length > 1 && `scenario ${inFile.indexOf(one) + 1}`, typeof scenario.name === "string" && `"${scenario.name}"`].filter(Boolean);
    return { scenario, place: [file, ...(which.length ? [which.join(" ")] : [])].join(" › "), mistakes: checkScenario(raw, scenario, origin) };
  });
  const wrong = [
    ...[...unreadable, ...problems].map(issueText),
    ...scenarios.flatMap(({ place, mistakes }) => mistakes.map((m) => (m.path.length ? `${place} › ${issueText(m)}` : `${place}: ${m.message}`))),
  ];
  const { cards, decks } = wordsOf(raw);
  const lines = [
    `${typeof raw.name === "string" && raw.name ? raw.name : "A game without a name"}: ${counted(cards.length, "card")}, ${counted(decks.length, "deck")}`,
    capital(`${counted(wrong.length, "problem")}, ${counted(warnings.length, "warning")}${wrong.length + warnings.length ? ":" : "."}`),
    ...indented([...wrong, ...warnings.map(issueText)]),
  ];
  if (!battle) return { ok: false, lines: [...lines, "The scenarios and random games can't run before the problems are solved."] };

  const game = createBattle(battle);
  const results = scenarios.filter((s) => !s.mistakes.length).map(({ scenario, place }) => ({ place, failed: runScenario(game, scenario) }));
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
      ...indented(problems.slice(0, MOST_SHOWN)), ...(broken > MOST_SHOWN ? [`  … and ${broken - MOST_SHOWN} more`] : []),
    );
  }
  if (o.cards) lines.push(...Object.keys(battle.cards).map((name) => readCard(battle, name)));
  return { ok: !wrong.length && !failed.length && !broken, lines };
}
