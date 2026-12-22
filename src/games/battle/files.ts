import type { Issue, Origin } from "./check.js";
import type { Scenario } from "./format.js";

/**
 * A game's folder as texts: reading them, merging them into one ruleset, and writing them in the
 * one layout. Text in, text out, so that the app can do the same as the command line.
 */

/** A file of a game's folder. `path`: inside the folder, with "/"; `problem`: why its text couldn't be read. */
export interface FileText { path: string; text: string; problem?: string }

// ---------------------------------------------------------------------------------------------
// Reading. Our own reader, because JSON.parse drops a repeated name silently and often can't say where it failed.

class Unreadable extends Error {
  constructor(readonly line: number, message: string) { super(message); }
}

interface Token { text: string; line: number }

/** Words, numbers and punctuation; any other character stands for itself. */
const TOKEN = /[A-Za-z_$][\w$]*|-?\d[\w.+-]*|[^]/y;
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const WORDS: Record<string, unknown> = { true: true, false: false, null: null };
const NOT_JSON = "this isn't valid JSON";
/** Far deeper than any game nests; reading further would overflow the stack. */
const DEEPEST = 200;
const QUOTES = 'use double quotes (") around names and text';

/** Where the string that opens at `from` ends, else 0. No pattern: one overflows the stack on a very long string. */
function stringEnd(text: string, from: number): number {
  for (let at = from + 1; at < text.length && text[at] !== "\n"; at++) {
    if (text[at] === '"') return at + 1;
    if (text[at] === "\\") at++;
  }
  return 0;
}

const startsValue = (text: string) => /^(["{[]|-?\d|(true|false|null)$)/.test(text);

/** The tokens of a text. The last one is "", on the line where the text ends. */
function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  let line = 1;
  for (let at = 0, end = 0; at < text.length; at = end) {
    end = text[at] === '"' ? stringEnd(text, at) : 0;
    if (!end) {
      TOKEN.lastIndex = at;
      TOKEN.exec(text);
      end = TOKEN.lastIndex;
    }
    const found = text.slice(at, end);
    if (found === "\n") line++;
    if (" \t\r\n".includes(found)) continue;
    if (found === "/" && (text[at + 1] === "/" || text[at + 1] === "*")) {
      throw new Unreadable(line, 'JSON has no comments; put it in a "note" field');
    }
    if (found === "'" || found === "“" || found === "”") throw new Unreadable(line, QUOTES);
    out.push({ text: found, line });
  }
  out.push({ text: "", line: out.at(-1)?.line ?? 1 });
  return out;
}

export function parseText(text: string): { value: unknown } | { line: number; problem: string } {
  try {
    return { value: read(tokensOf(text.replace(/^\uFEFF/, ""))) };
  } catch (e) {
    if (e instanceof Unreadable) return { line: e.line, problem: e.message };
    throw e;
  }
}

function read(tokens: Token[]): unknown {
  let at = 0;
  const open: string[] = [];                                                   // the closers still to come
  const fail = (token: Token, problem = NOT_JSON): never => {
    if (token.text === "" && open.length) throw new Unreadable(token.line, `the file ends too early: a "${open.at(-1)}" is missing`);
    throw new Unreadable(token.line, problem);
  };
  const string = (token: Token): string => {
    try { return JSON.parse(token.text); } catch { return fail(token); }
  };

  /** The items between brackets, up to and with the closer. `starts`: what could be the next item. */
  function items(closer: string, starts: (text: string) => boolean, item: () => void): void {
    if (open.push(closer) > DEEPEST) throw new Unreadable(tokens[at - 1].line, NOT_JSON);
    while (tokens[at].text !== closer) {
      item();
      const next = tokens[at];
      if (next.text === ",") {
        at++;
        if (tokens[at].text === closer) fail(next, `a comma too many before "${closer}"`);
      } else if (next.text !== closer) {
        fail(next, starts(next.text) ? `a comma is missing before ${/^[{[]$/.test(next.text) ? `"${next.text}"` : next.text}` : NOT_JSON);
      }
    }
    at++;
    open.pop();
  }

  function value(): unknown {
    const token = tokens[at++];
    if (token.text === "{") {
      const fields = new Map<string, unknown>();
      items("}", (t) => t.startsWith('"'), () => {
        const name = tokens[at++];
        if (!name.text.startsWith('"')) fail(name, /^[A-Za-z_$]/.test(name.text) ? QUOTES : NOT_JSON);
        const key = string(name);
        if (fields.has(key)) fail(name, `${name.text} is here twice`);
        if (tokens[at].text !== ":") fail(tokens[at]);
        at++;
        fields.set(key, value());
      });
      return Object.fromEntries(fields);
    }
    if (token.text === "[") {
      const list: unknown[] = [];
      items("]", startsValue, () => list.push(value()));
      return list;
    }
    if (token.text.startsWith('"') && token.text.length > 1) return string(token);
    if (NUMBER.test(token.text)) return Number(token.text);
    if (Object.hasOwn(WORDS, token.text)) return WORDS[token.text];
    return fail(token, /^[A-Za-z_$]/.test(token.text) ? QUOTES : NOT_JSON);
  }

  const result = value();
  if (tokens[at].text !== "") fail(tokens[at]);
  return result;
}

/**
 * Finds lines in a text: that of the value at a path, or of the nearest thing around it that is there.
 * In a text that can't be read, always 1.
 */
export function lineFinder(text: string): (path: (string | number)[]) => number {
  if (!("value" in parseText(text))) return () => 1;
  const tokens = tokensOf(text.replace(/^\uFEFF/, ""));
  /** The place after the value that starts here. */
  const after = (at: number): number => {
    let depth = 0;
    do {
      if (/^[{[]$/.test(tokens[at].text)) depth++;
      else if (/^[}\]]$/.test(tokens[at].text)) depth--;
      at++;
    } while (depth);
    return at;
  };
  return (path) => {
    let at = 0, { line } = tokens[0];
    for (const key of path) {
      const list = tokens[at].text === "[";
      if (!list && tokens[at].text !== "{") return line;
      let found = 0, next = at + 1;
      for (let i = 0; !found && !/^[}\]]$/.test(tokens[next].text); i++) {
        const value = list ? next : next + 2;                                    // after the name and ":"
        if (list ? i === key : JSON.parse(tokens[next].text) === key) found = value;
        else {
          next = after(value);
          if (tokens[next].text === ",") next++;
        }
      }
      if (!found) return line;
      line = tokens[next].line;
      at = found;
    }
    return line;
  };
}

// ---------------------------------------------------------------------------------------------
// Merging

const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
/** What may stand at the top of every file beside its content. */
const ASIDE = ["$schema", "note"];

/**
 * A folder's files as one ruleset, unchecked, with its scenarios beside it. `origin` says where
 * each card and deck came from; `problems` are those of the files themselves.
 */
export function mergeFiles(files: FileText[]): { rules: any; scenarios: (Scenario & { file: string })[]; origin: Origin; problems: Issue[] } {
  const problems: Issue[] = [], unread: string[] = [], scenarios: (Scenario & { file: string })[] = [];
  const problem = (path: string, message: string, place = path) => problems.push({ path: [path], place, message });
  /** A file that the ruleset goes without. Words it may define are then not called unknown. */
  const lose = (path: string, message: string, place = path) => { problem(path, message, place); unread.push(path); };
  const contentOf = ({ path, text, problem: unreadable }: FileText): { value: unknown } | null => {
    // A scenario isn't part of the ruleset, so the game can do without it.
    const without = path.startsWith("scenarios/") ? problem : lose;
    if (unreadable !== undefined) without(path, unreadable);
    else {
      const parsed = parseText(text);
      if ("value" in parsed) return parsed;
      without(path, parsed.problem, `${path}, line ${parsed.line}`);
    }
    return null;
  };

  let rules: Record<string, any> = {};
  const rulesFile = files.find((f) => f.path === "rules.json");
  if (!rulesFile) lose("rules.json", "this file is missing");
  else {
    const read = contentOf(rulesFile);
    // "$schema" is about the file, not the game.
    if (read && isObject(read.value)) rules = Object.fromEntries(Object.entries(read.value).filter(([key]) => key !== "$schema"));
    else if (read) lose("rules.json", "this file must hold { … }");
  }

  // Cards and decks may also stand in rules.json itself; those have no file of their own.
  const lost: string[] = [];
  for (const section of ["cards", "decks"]) {
    if (!(section in rules) || isObject(rules[section])) continue;
    problems.push({ path: [section], place: `rules.json › ${section}`, message: "this must hold { … }" });
    lost.push(section);
  }
  const cards = new Map<string, unknown>(Object.entries(isObject(rules.cards) ? rules.cards : {}));
  const decks = new Map<string, unknown>(Object.entries(isObject(rules.decks) ? rules.decks : {}));
  const origin = { cards: new Map<string, string>(), decks: new Map<string, string>() };
  const add = (section: "cards" | "decks", into: Map<string, unknown>, name: string, value: unknown, path: string) => {
    if (into.has(name)) problem(path, `"${name}" is already in ${origin[section].get(name) ?? "rules.json"}`);
    else {
      into.set(name, value);
      origin[section].set(name, path);
    }
  };

  for (const file of files) {
    const { path } = file, [folder] = path.split("/");
    if (folder !== "cards" && folder !== "decks" && folder !== "scenarios") continue;
    const read = contentOf(file);
    if (!read) continue;
    const { value } = read;
    if (folder === "scenarios") {
      const list = Array.isArray(value) ? value : [value];
      if (!list.every(isObject)) problem(path, "this file must hold { … } or a list of them");
      for (const { $schema, ...scenario } of list.filter(isObject)) scenarios.push({ ...scenario, file: path } as Scenario & { file: string });
    } else if (!isObject(value)) {
      lose(path, "this file must hold { … }");
    } else if (folder === "cards") {
      for (const [name, card] of Object.entries(value)) {
        if (!ASIDE.includes(name)) add("cards", cards, name, card, path);
        else if (typeof card !== "string") problem(path, `"${name}" is for text, so it can't name a card`);
      }
    } else {
      const { $schema, name, ...deck } = value;
      if (typeof name !== "string" || name === "") lose(path, 'this deck needs a "name"');
      else add("decks", decks, name, deck, path);
    }
  }

  return {
    rules: { ...rules, cards: Object.fromEntries(cards), decks: Object.fromEntries(decks) },
    scenarios,
    origin: { cards: Object.fromEntries(origin.cards), decks: Object.fromEntries(origin.decks), unread, lost },
    problems,
  };
}

// ---------------------------------------------------------------------------------------------
// The one layout

const WIDTH = 120;
/** A column is kept for a comma even where none follows, so a line doesn't change when a field is added after it. */
const ROOM = WIDTH - 1;

/** How a value is broken into lines, where that isn't the usual way. */
interface Form {
  /** Even if it would fit on one line. */
  always?: true;
  /** One field per line; else as many as fit. */
  each?: true;
  /** A list with one object doesn't hug it. */
  apart?: true;
  /** Fields that start a line of their own. */
  starts?: string[];
  child?(key: string): Form | undefined;
}

const CARD: Form = {
  always: true,
  starts: ["keywords", "abilities", "do", "alsoPay", "ways", "playOnlyIf", "versions", "slots", "simplified", "note"],
};
const ENTRIES: Form = { always: true, each: true, apart: true };
const SCENARIO: Form = { always: true, each: true };
/** The sections of rules.json that have one entry per line even if they would fit. */
const LISTED = ["types", "zones", "keywords", "verbs", "turn", "gameRules"];

function formOf(path: string, value: unknown): Form {
  if (path.startsWith("cards/")) return { always: true, each: true, child: () => CARD };
  if (path.startsWith("decks/")) return { always: true, each: true, child: (key) => (key === "cards" ? ENTRIES : undefined) };
  if (path.startsWith("scenarios/")) return Array.isArray(value) ? { always: true, child: () => SCENARIO } : SCENARIO;
  return { always: true, each: true, child: (key) => (LISTED.includes(key) ? ENTRIES : { each: true }) };
}

const fieldsOf = (v: object) => Object.entries(v).filter(([, value]) => value !== undefined);

/** A value as the one layout writes it where it fits on one line. */
export function oneLine(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(oneLine).join(", ")}]`;
  if (!isObject(v)) return JSON.stringify(v);
  const fields = fieldsOf(v).map(([key, value]) => `${JSON.stringify(key)}: ${oneLine(value)}`);
  return fields.length ? `{ ${fields.join(", ")} }` : "{}";
}

/** `used`: what already stands on the line. */
function write(v: unknown, indent: number, used: number, form?: Form): string {
  const line = oneLine(v);
  const empty = line === "{}" || line === "[]" || v === null || typeof v !== "object";
  if (empty || (!form?.always && used + line.length <= ROOM)) return line;
  if (Array.isArray(v) && v.length === 1 && isObject(v[0]) && !form?.apart) {
    return `[${write(v[0], indent, used + 1, { ...form?.child?.("0"), always: true })}]`;
  }
  return broken(v as object, indent, form);
}

function broken(v: object, indent: number, form: Form = {}): string {
  const list = Array.isArray(v), pad = " ".repeat(indent + 2);
  const entries: [string, unknown][] = list ? v.map((item, i) => [String(i), item]) : fieldsOf(v);
  const lines: string[] = [];
  let open = false;                                                            // whether the last line can take more
  entries.forEach(([key, value], i) => {
    const prefix = list ? "" : `${JSON.stringify(key)}: `, comma = i < entries.length - 1 ? "," : "";
    if (open && !form.starts?.includes(key)) {
      const joined = `${lines.at(-1)} ${prefix}${oneLine(value)}`;
      if (joined.length <= ROOM) {
        lines[lines.length - 1] = joined + comma;
        return;
      }
    }
    const text = write(value, indent + 2, pad.length + prefix.length, form.child?.(key));
    lines.push(`${pad}${prefix}${text}${comma}`);
    open = !list && !form.each && !text.includes("\n");
  });
  return `${list ? "[" : "{"}\n${lines.join("\n")}\n${" ".repeat(indent)}${list ? "]" : "}"}`;
}

/** The one layout of every file that the tool writes, with a final newline. */
export function layOut(path: string, value: unknown): string {
  return `${write(value, 0, 0, formOf(path, value))}\n`;
}
