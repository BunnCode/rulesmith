import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { unfinished, syncText, typed } from "../src/app/lib/number-box.js";
import { setAt, type Path } from "../src/app/lib/paths.js";
import { insteadOf, type Schema } from "../src/app/lib/schema.js";
import { DecksTab, RulesTab } from "../src/app/rulesets/battle/FormTabs.js";
import { look, openDraft, serverOnly, setValue, textOf } from "../src/app/rulesets/battle/draft.js";
import { FileView, FormGuard, viewOf } from "../src/app/rulesets/battle/FormOrText.js";
import { SchemaForm } from "../src/app/rulesets/SchemaForm.js";
import type { FileText } from "../src/games/battle/files.js";
import { mergeFiles } from "../src/games/battle/files.js";
import { readFolder } from "../src/node/rulesets.js";

const files = readFolder("rulesets/battle/ember-arena");
const parsed = (path: string) => JSON.parse(textOf(files, path)!);
const WRONG: unknown[] = ["wrong", 7, null, ["x", 1, null], { x: 1, toString: 2 }];

/** The place of every value inside a file's content, its own included. */
const placesIn = (v: unknown, at: Path = []): Path[] =>
  [at, ...(v !== null && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => placesIn(x, [...at, Array.isArray(v) ? Number(k) : k])) : [])];
const never = () => { throw new Error("changed by looking"); };
const open = (label: string) => () => createElement("textarea", { "aria-label": label });

/** As HTML, without the marks that React leaves between texts. */
const html = (of: ReactElement) => renderToString(of).replaceAll("<!-- -->", "");
const rulesTab = (all: FileText[]) => html(createElement(RulesTab, {
  text: textOf(all, "rules.json")!, rules: mergeFiles(all).rules, errors: new Map(), goal: null, onChange: never, children: open("rules.json"),
}));
const decksTab = (all: FileText[]) => html(createElement(DecksTab, {
  files: all, rules: mergeFiles(all).rules, warnings: [], errorsIn: () => new Map(), goal: null, onChange: never, textFile: (path: string) => open(path)(),
}));

/** What goes wrong when any one value of a file is of another kind. */
function failures(path: string, render: (all: FileText[]) => string): string[] {
  const whole = parsed(path);
  return placesIn(whole).flatMap((at) => WRONG.flatMap((v) => {
    try {
      render(setValue(openDraft(files), path, setAt(whole, at, v)).files);
      return [];
    } catch (e) { return [`${at.join(".")} = ${JSON.stringify(v)}: ${(e as Error).message}`]; }
  }));
}

describe("the forms of a battle game", () => {
  it("can show any kind of value at any place, without changing it", () => {
    expect(failures("rules.json", rulesTab)).toEqual([]);
    expect(failures("decks/slow-burn.json", decksTab)).toEqual([]);
  }, 60_000);

  it("name a choice by the first sentence of its description, so that no menu is wider than the page", () => {
    const options = [...rulesTab(files).matchAll(/<option[^>]*>([^<]*)</g)].map(([, text]) => text);
    expect(options).toContain("target: One that the player chooses");
    expect(options.filter((text) => text.length > 140)).toEqual([]);
  });

  it("say what is there and what is expected, and offer something in its place", () => {
    const shown = rulesTab(setValue(openDraft(files), "rules.json", setAt(parsed("rules.json"), ["resources", "kinds"], "energy")).files);
    expect(shown).toContain("<code>&quot;energy&quot;</code>");
    expect(shown).toContain("This should be a list.");
    expect(shown).toContain("use [&quot;energy&quot;]");
    const list: Schema = { type: "array", items: { type: "string" } };
    expect(insteadOf(list, "energy", list)).toEqual(["energy"]);
    expect(insteadOf(list, 5, list)).toEqual([]);
    expect(insteadOf({ type: "integer", minimum: 1 }, "12", {})).toBe(12);
    expect(insteadOf({ type: "integer", minimum: 1 }, "many", {})).toBe(1);
    expect(insteadOf({ type: "string" }, 12, {})).toBe("12");
  });

  it("show decks that stand in the rules file, whatever they are", () => {
    const { name: _, ...deck } = parsed("decks/slow-burn.json"), rules = parsed("rules.json");
    for (const decks of [{ A: deck }, { A: "wrong" }, { A: [1] }, { A: null }, "wrong", 7, [deck]]) {
      const shown = decksTab([{ path: "rules.json", text: JSON.stringify({ ...rules, decks }) }]);
      expect(shown).toContain(typeof decks === "object" && !Array.isArray(decks) && decks.A === deck ? "Burn to Ash" : "This should be");
    }
  });

  it("give way to the text when they fail", () => {
    expect(FormGuard.getDerivedStateFromError()).toEqual({ failed: true });
    let failed = 0;
    new FormGuard({ onFail: () => { failed++; }, children: null }).componentDidCatch();
    expect(failed).toBe(1);
    const shown = html(createElement(FileView, { path: "rules.json", view: "text", canForm: true, failed: true, onView: never, form: never, children: open("the text") }));
    expect(shown).toContain("aria-label=\"the text\"");
    expect(shown).not.toContain("hidden");
    expect(shown).toContain("The form can&#x27;t show this file");
  });

  it("stay away after the file couldn't be read, until they are asked for", () => {
    let view = viewOf("form", true);
    expect(view).toBe("form");
    view = viewOf(view, false);                                                  // a brace is missing
    expect(view).toBe("text");
    view = viewOf(view, true);                                                   // and now it is there
    expect(view).toBe("text");
    const start = (text: string) => html(createElement(RulesTab, { text, rules: {}, errors: new Map(), goal: null, onChange: never, children: open("rules.json") }));
    expect(start("{")).toMatch(/<div class="file-text"><textarea/);
    expect(start("{}")).toMatch(/<div class="file-text" hidden=""><textarea/);
  });

  it("leave a draft with a wrong kind of value readable, with its problems", () => {
    for (const at of [["resources", "kinds"], ["turn"], ["turn", 0, "do"], ["gameRules"], ["loses"], ["types", "fighter", "stats"]] as Path[]) {
      const seen = look(setValue(openDraft(files), "rules.json", setAt(parsed("rules.json"), at, "wrong")));
      expect(seen.battle).toBeNull();
      expect(seen.problems.length).toBeGreaterThan(0);
    }
  });

  it("keep an empty number box and null as they were in the other families' forms", () => {
    const schema: Schema = { type: "object", properties: { list: { type: "array", items: { type: "string" } }, n: { type: "integer" } } };
    const shown = html(createElement(SchemaForm, { schema, value: { list: null }, errors: new Map(), onChange: never }));
    expect(shown).not.toContain("This should be");
    expect(shown).not.toContain("number?");
  });
});

describe("a number box", () => {
  it("sends numbers, and nothing while it is empty", () => {
    expect(typed("12", true)).toEqual({ send: true, value: 12 });
    expect(typed("", true)).toEqual({ send: false });
    expect(typed(" ", true)).toEqual({ send: false });
    expect(typed("", false)).toEqual({ send: true, value: undefined });         // the other families: back to the default
  });
  it("is marked while it is empty, and gets its last value back when it is left", () => {
    expect([unfinished("", 3), unfinished("4", 4), unfinished("", undefined)]).toEqual([true, false, true]);
    expect(syncText("", 3, true)).toBe("3");
    expect(syncText("", 0, true)).toBe("0");
    expect(syncText("", undefined, true)).toBe("");
    expect(syncText("1.50", 1.5, true)).toBe("1.50");                           // as it was typed
  });
});

it("only calls a file unsavable for what the server alone can say about the files as they are now", () => {
  const broken = setValue(openDraft(files), "rules.json", { ...parsed("rules.json"), players: 5 }).files, own = look(openDraft(broken)).problems;
  const name = { path: ["cards/My Cards.json"], place: "cards/My Cards.json", message: "rename it" };
  expect(serverOnly(broken, [...own, name])).toEqual([name]);
  expect(serverOnly(files, [])).toEqual([]);
});
