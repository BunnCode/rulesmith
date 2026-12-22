import { sampleChance, type AnyGame, type CardRef, type MoveAnchors } from "../../core/game.js";
import { deriveSeed, makeRng } from "../../core/rng.js";

/**
 * The game logic of the Play page, kept free of React so it can be tested: the line of
 * play, seeded chance, undo, and turning clicks on the board into moves via `moveAnchors`.
 */

/** Chance outcome at `ply` comes from its own stream, so undo and replay never reroll. */
export const chanceStream = (ply: number) => 0x100000 + ply;
/** The bot deciding at `ply` (bot.worker.ts). */
export const botStream = (ply: number) => 0x200000 + ply;

/** The game so far: states[0] is the start, states[i + 1] follows texts[i]. */
export interface Line {
  states: unknown[];
  played: unknown[];
  texts: string[];
  /** Who made each move: a seat, or -1 for chance. */
  actors: number[];
}

export const current = (l: Line) => l.states[l.states.length - 1];

function push(l: Line, game: AnyGame, m: unknown): void {
  const s = current(l);
  const a = game.actor(s);
  l.texts.push(game.moveToString(s, m));
  l.actors.push(a === "chance" || a === null ? -1 : a);
  l.played.push(m);
  l.states.push(game.applyMove(s, m));
}

const copy = (l: Line): Line => ({ states: [...l.states], played: [...l.played], texts: [...l.texts], actors: [...l.actors] });

/** Play out chance nodes (deals, dice) from the seed until a player is to act or the game ends. */
export function resolveChance(l: Line, game: AnyGame, seed: number): Line {
  if (game.actor(current(l)) !== "chance") return l;
  const out = copy(l);
  for (let guard = 0; game.actor(current(out)) === "chance" && guard < 10000; guard++) {
    push(out, game, sampleChance(game, current(out), makeRng(deriveSeed(seed, chanceStream(out.texts.length)))));
  }
  return out;
}

export function startLine(game: AnyGame, seed: number): Line {
  return resolveChance({ states: [game.initialState()], played: [], texts: [], actors: [] }, game, seed);
}

/** Play a player's move, then any chance that follows. */
export function playMove(l: Line, game: AnyGame, m: unknown, seed: number): Line {
  const out = copy(l);
  push(out, game, m);
  return resolveChance(out, game, seed);
}

export function moveByText(game: AnyGame, s: unknown, text: string): unknown {
  const found = game.legalMoves(s).filter((m) => game.moveToString(s, m) === text);
  if (found.length !== 1) throw new Error(`"${text}" is ${found.length ? "ambiguous" : "not a legal move"} here`);
  return found[0];
}

/**
 * Undo back to before the last move a person made (bot replies and chance after it go
 * too). Null when no person has moved yet.
 */
export function undoLine(l: Line, humans: ReadonlySet<number>): Line | null {
  for (let i = l.texts.length - 1; i >= 0; i--) {
    if (humans.has(l.actors[i])) {
      return { states: l.states.slice(0, i + 1), played: l.played.slice(0, i), texts: l.texts.slice(0, i), actors: l.actors.slice(0, i) };
    }
  }
  return null;
}

/**
 * The moves so far as `viewer` may read them (undefined = everything). Moves they mustn't notice are left
 * out. In games without a `logText` of their own, deals and draws are hidden.
 */
export function logOf(l: Line, game: AnyGame, viewer: number | undefined): { texts: string[]; actors: number[] } {
  if (viewer === undefined) return l;
  const lines = l.texts.map((text, i) => ({
    actor: l.actors[i],
    text: game.logText ? game.logText(l.states[i], l.played[i], viewer) : l.actors[i] < 0 ? "(hidden)" : text,
  })).filter((x) => x.text !== "");
  return { texts: lines.map((x) => x.text), actors: lines.map((x) => x.actor) };
}

/** Whether somebody else is deciding something that `viewer` mustn't notice they were asked. */
export function askedInSecret(game: AnyGame, s: unknown, viewer: number | undefined): boolean {
  const actor = game.actor(s);
  return viewer !== undefined && !!game.logText && typeof actor === "number" && actor !== viewer
    && game.legalMoves(s).some((m) => game.logText!(s, m, viewer) === "");
}

/** Each legal move with its text and where it touches the board. */
export interface Choice { move: unknown; text: string; anchors: MoveAnchors }

export function choicesAt(game: AnyGame, s: unknown): Choice[] {
  return game.legalMoves(s).map((move) => ({ move, text: game.moveToString(s, move), anchors: game.moveAnchors?.(s, move) ?? {} }));
}

/** What is clickable on the board, given the cell picked so far (if any). */
export interface ClickModel {
  clickable: Set<number>;
  targets: Set<number>;
  cardTargets: Set<string>;
  /** Moves that have no anchors at all (pass, swap, roll): only playable from the list. */
  unanchored: Choice[];
}

export function clickModel(choices: Choice[], selected: number | null, picked: CardRef[] = []): ClickModel {
  const clickable = new Set<number>(), targets = new Set<number>(), cardTargets = new Set<string>();
  const unanchored: Choice[] = [];
  if (picked.length) for (const k of clickCards(choices, picked).next) cardTargets.add(k);
  for (const c of choices) {
    const a = c.anchors;
    if (a.card) for (const ref of cardsFor(a, 0)) cardTargets.add(cardKey(ref));
    else if (a.from !== undefined) clickable.add(a.from);
    else if (a.to !== undefined) clickable.add(a.to);
    else unanchored.push(c);
    if (selected !== null && a.from === selected && a.to !== undefined) targets.add(a.to);
  }
  for (const t of targets) clickable.add(t);
  return { clickable, targets, cardTargets, unanchored };
}

/**
 * A click on a cell: either complete moves (one = play it; several = let the person
 * choose, e.g. promotions), or pick up a piece (select), or clear the selection.
 */
export type ClickResult = { kind: "moves"; moves: Choice[] } | { kind: "select"; cell: number } | { kind: "clear" };

export function clickCell(choices: Choice[], selected: number | null, cell: number): ClickResult {
  if (selected !== null && cell !== selected) {
    const done = choices.filter((c) => c.anchors.from === selected && c.anchors.to === cell && !c.anchors.card);
    if (done.length) return { kind: "moves", moves: done };
  }
  if (cell === selected) {
    // Moves that start and end on the same cell (or have no target) are played by a second click.
    const stay = choices.filter((c) => c.anchors.from === cell && (c.anchors.to === undefined || c.anchors.to === cell) && !c.anchors.card);
    return stay.length ? { kind: "moves", moves: stay } : { kind: "clear" };
  }
  if (choices.some((c) => c.anchors.from === cell && !c.anchors.card)) return { kind: "select", cell };
  const direct = choices.filter((c) => c.anchors.from === undefined && c.anchors.to === cell && !c.anchors.card);
  if (direct.length) return { kind: "moves", moves: direct };
  return { kind: "clear" };
}

export const cardKey = (r: CardRef) => `${r.zone}:${r.index}`;
const sameCard = (x: CardRef, y: CardRef) => x.zone === y.zone && x.index === y.index;
/** The cards a move is played by clicking, in order: its card, then its targets. */
export const cardPath = (a: MoveAnchors): CardRef[] => (a.card ? [a.card, ...(a.targets ?? [])] : []);

/** The cards that may be clicked for step `i` of a move's path: its own, and those that are alike. */
const cardsFor = (a: MoveAnchors, i: number): CardRef[] => [cardPath(a)[i], ...(a.alike?.[i] ?? [])];

/** Whether these clicks start the move's path, or that of the same move with cards that are alike: then different cards must stand for different ones. */
function startsPath(a: MoveAnchors, picked: CardRef[]): boolean {
  const path = cardPath(a);
  return path.length >= picked.length && picked.every((p, i) =>
    cardsFor(a, i).some((ref) => sameCard(ref, p)) && picked.slice(0, i).every((q, j) => sameCard(p, q) === sameCard(path[i], path[j])));
}

/** Moves whose card path starts with `picked`: the ones it completes, and the cards ("zone:index") that continue it. */
export function clickCards(choices: Choice[], picked: CardRef[]): { complete: Choice[]; next: Set<string> } {
  const complete: Choice[] = [], next = new Set<string>();
  for (const c of choices) {
    if (!startsPath(c.anchors, picked)) continue;
    if (cardPath(c.anchors).length === picked.length) complete.push(c);
    else for (const ref of cardsFor(c.anchors, picked.length)) if (startsPath(c.anchors, [...picked, ref])) next.add(cardKey(ref));
  }
  return { complete, next };
}

/**
 * A click on a card (or empty slot), given the cards picked so far. It extends the picked
 * path if some move continues that way, else starts a new path at this card; clicking the
 * last picked card again drops the selection. Returns the new path and the moves it
 * completes: one and nothing left to click = play it; several, or more clicks possible =
 * offer them as a choice while the targets stay clickable.
 */
export function clickOnCard(choices: Choice[], picked: CardRef[], ref: CardRef): { picked: CardRef[]; complete: Choice[] } {
  if (picked.length && sameCard(picked[picked.length - 1], ref)) return { picked: [], complete: [] };
  let path = [...picked, ref];
  let r = clickCards(choices, path);
  if (!r.complete.length && !r.next.size) { path = [ref]; r = clickCards(choices, path); }
  if (!r.next.size) return { picked: [], complete: r.complete };
  return { picked: path, complete: r.complete };
}
