/** The forms of the example game as HTML, for battle-form.test.ts and its slowest test, which battle-form-values-*.test.ts share. */
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { setAt, type Path } from "../src/app/lib/paths.js";
import { DecksTab, RulesTab } from "../src/app/rulesets/battle/FormTabs.js";
import { openDraft, setValue, textOf } from "../src/app/rulesets/battle/draft.js";
import type { FileText } from "../src/games/battle/files.js";
import { mergeFiles } from "../src/games/battle/files.js";
import { readFolder } from "../src/node/rulesets.js";

export const files = readFolder("rulesets/battle/ember-arena");
export const parsed = (path: string) => JSON.parse(textOf(files, path)!);
const WRONG: unknown[] = ["wrong", 7, null, ["x", 1, null], { x: 1, toString: 2 }];

/** The place of every value inside a file's content, its own included. */
const placesIn = (v: unknown, at: Path = []): Path[] =>
  [at, ...(v !== null && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => placesIn(x, [...at, Array.isArray(v) ? Number(k) : k])) : [])];
export const never = () => { throw new Error("changed by looking"); };
export const open = (label: string) => () => createElement("textarea", { "aria-label": label });

/** As HTML, without the marks that React leaves between texts. */
export const html = (of: ReactElement) => renderToString(of).replaceAll("<!-- -->", "");
export const rulesTab = (all: FileText[]) => html(createElement(RulesTab, {
  text: textOf(all, "rules.json")!, rules: mergeFiles(all).rules, errors: new Map(), goal: null, onChange: never, children: open("rules.json"),
}));
export const decksTab = (all: FileText[]) => html(createElement(DecksTab, {
  files: all, rules: mergeFiles(all).rules, warnings: [], errorsIn: () => new Map(), goal: null, onChange: never, textFile: (path: string) => open(path)(),
}));

/** In how many files the test below is split, so that it runs on several cores. */
export const PARTS = 6;

/** Puts a value of another kind at every place of a file, one at a time; part n takes every PARTS-th place from n on. */
function failures(path: string, render: (all: FileText[]) => string, part: number): string[] {
  const whole = parsed(path);
  return placesIn(whole).filter((_, i) => i % PARTS === part).flatMap((at) => WRONG.flatMap((v) => {
    try {
      render(setValue(openDraft(files), path, setAt(whole, at, v)).files);
      return [];
    } catch (e) { return [`${at.join(".")} = ${JSON.stringify(v)}: ${(e as Error).message}`]; }
  }));
}

export const testPart = (part: number) =>
  it(`the forms of a battle game can show any kind of value at any place, without changing it (part ${part + 1} of ${PARTS})`, () => {
    expect(failures("rules.json", rulesTab, part)).toEqual([]);
    expect(failures("decks/slow-burn.json", decksTab, part)).toEqual([]);
  }, 60_000);
