import { issueText, type Issue, type Origin } from "../../../games/battle/check.js";
import { createBattle } from "../../../games/battle/engine.js";
import { readCard } from "../../../games/battle/english.js";
import { layOut, lineFinder, parseText, type FileText } from "../../../games/battle/files.js";
import type { BattleRules } from "../../../games/battle/format.js";
import { examine, playScenarios, type ReadScenario } from "../../../games/battle/inspect.js";
import type { Path } from "../../lib/paths.js";

/**
 * A battle game's files while they are edited, kept free of React so that it can be tested. The
 * texts are what the person typed, broken or not; everything else is worked out from them.
 */

/** `base`: the files as they were opened or last saved, which a save compares with the disk. */
export interface Draft { files: FileText[]; base: FileText[] }

export const openDraft = (files: FileText[]): Draft => ({ files, base: files });

export const textOf = (files: FileText[], path: string): string | undefined => files.find((f) => f.path === path)?.text;

const sameFiles = (a: FileText[], b: FileText[]): boolean => a.length === b.length && a.every((f) => textOf(b, f.path) === f.text);

export const isChanged = (d: Draft): boolean => !sameFiles(d.files, d.base);

/** Whether the files on disk are still those that the draft began with. */
export const isUpToDate = (d: Draft, disk: FileText[]): boolean => sameFiles(d.base, disk);

/** A file that isn't there yet is added. */
export function setText(d: Draft, path: string, text: string): Draft {
  const files = textOf(d.files, path) === undefined ? [...d.files, { path, text }] : d.files.map((f) => (f.path === path ? { path, text } : f));
  return { ...d, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

/** A file's content from a form, in the one layout. */
export const setValue = (d: Draft, path: string, value: unknown): Draft => setText(d, path, layOut(path, value));

/** The rules from their form. It doesn't show `format`, so a file that had none gets it here. */
export function setRules(d: Draft, rules: object): Draft {
  const { $schema, ...rest } = rules as Record<string, unknown>;
  return setValue(d, "rules.json", "format" in rest ? rules : { $schema, format: 1, ...rest });
}

/** After a save: `saved` is what the server wrote for the draft that was `sent`. What was typed in the meantime stays. */
export function afterSave(now: Draft, sent: Draft, saved: FileText[]): Draft {
  const typed = now.files.filter((f) => f.text !== textOf(sent.files, f.path));
  return typed.reduce((d, f) => setText(d, f.path, f.text), openDraft(saved));
}

/** A problem or warning, the file it is in, its place inside that file, and the line. */
export interface Found extends Issue { file: string; at: Path; line: number }

export interface Look {
  /** The files as one ruleset, unchecked. */
  rules: object;
  /** The checked ruleset; null while a problem keeps it from being played. */
  battle: BattleRules | null;
  /** Everything wrong with the files, the rules and the scenarios. */
  problems: Found[];
  warnings: Found[];
  /** Each card's sentence, with the line at which the card starts. */
  cards: { name: string; file: string; line: number; reads: string }[];
  /** How many scenarios there are, and those that were played and didn't end as they should. */
  scenarios: number;
  failing: { scenario: string; why: string[]; file: string; line: number }[];
  /** Whether nothing but scenarios has problems, and whether the server would take the files. */
  playable: boolean;
  savable: boolean;
}

export function look(d: Draft): Look {
  const { rules, battle, origin, problems, warnings, scenarios } = examine(d.files);
  const finders = new Map<string, (at: Path) => number>();
  const lineIn = (file: string, at: Path): number => {
    if (!finders.has(file)) finders.set(file, lineFinder(textOf(d.files, file) ?? ""));
    return finders.get(file)!(at);
  };
  const found = (issue: Issue): Found => {
    const { file, at } = placeOf(issue.path, d.files, origin), parsed = at.length ? undefined : parseText(textOf(d.files, file) ?? "");
    return { ...issue, file, at, line: parsed && "problem" in parsed ? parsed.line : lineIn(file, at) };
  };
  /** Where something stands in a scenario; its file may hold one without a list around it. */
  const inScenario = ({ file, number }: ReadScenario, path: Path) => {
    const at = textOf(d.files, file)!.trimStart().startsWith("[") ? [number, ...path] : path;
    return { file, at, line: lineIn(file, at) };
  };
  const own = problems.map(found);
  const mistaken = scenarios.flatMap((s) => s.mistakes.map((m) => ({ ...m, ...inScenario(s, m.path) })));
  return {
    rules, battle, problems: [...own, ...mistaken], warnings: warnings.map(found),
    cards: battle ? Object.keys(battle.cards).map((name) => {
      const { file, at } = placeOf(["cards", name], d.files, origin);
      return { name, file, line: lineIn(file, at), reads: readCard(battle, name) };
    }) : [],
    scenarios: scenarios.length,
    failing: !battle ? [] : playScenarios(createBattle(battle), scenarios).filter((s) => s.failed.length)
      .map((s) => ({ scenario: s.scenario.name, why: s.failed, file: s.file, line: inScenario(s, []).line })),
    playable: battle !== null && own.every((p) => p.file.startsWith("scenarios/")),
    savable: !own.length,
  };
}

/** What only the server can say about the files on disk (a name that it wouldn't save), of all the problems it gave. */
export function serverOnly(disk: FileText[], problems: Issue[]): Issue[] {
  if (!problems.length) return [];
  const own = new Set(look(openDraft(disk)).problems.map(issueText));
  return problems.filter((p) => !own.has(issueText(p)));
}

/** The file that a place of the ruleset is in, and the place inside it. A problem of a file itself has the file as its path. */
function placeOf(path: Path, files: FileText[], origin: Origin): { file: string; at: Path } {
  const [section, name, ...rest] = path;
  if (files.some((f) => f.path === section)) return { file: section as string, at: [] };
  if ((section === "cards" || section === "decks") && name !== undefined && Object.hasOwn(origin[section], name)) {
    return { file: origin[section][name], at: section === "cards" ? [name, ...rest] : rest };
  }
  return { file: "rules.json", at: path };
}
