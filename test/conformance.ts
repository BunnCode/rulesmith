import { expect } from "vitest";
import type { AnyGame, CardRef } from "../src/core/game.js";
import { makeRng } from "../src/core/rng.js";
import { duplicateTexts, viewOf } from "../src/sim/replay.js";
import { cardPath, choicesAt, clickCell, clickOnCard } from "../src/app/play/session.js";

/** What every game must keep to, checked on states of played games. Every family preset and `battle` share these. */

const label = (game: AnyGame) => `${game.family}/${game.name}`;

/** No two moves (or chance outcomes) of a state share a text: saved games are replayed by these. */
export function checkTexts(game: AnyGame, states: unknown[]): void {
  states.forEach((s, i) => expect(duplicateTexts(game, s), `${label(game)} state ${i}: move texts`).toEqual([]));
}

/** A player's view does not depend on cards they cannot see. Games without hidden information pass. */
export function checkNoLeak(game: AnyGame, states: unknown[]): void {
  if (!game.observe || !game.determinize) return;
  states.forEach((s, i) => {
    for (let p = 0; p < game.numPlayers; p++) {
      const obs = game.observe!(s, p);
      const seen = JSON.stringify(viewOf(game, s, null, p));
      for (const seed of [1, 2]) {
        const other = game.determinize!(obs, p, makeRng(seed));
        expect(JSON.stringify(viewOf(game, other, null, p)), `${label(game)} state ${i}, player ${p}`).toBe(seen);
      }
    }
  });
}

/** Every move that says where it touches the view can be played by clicking there. */
export function checkClicks(game: AnyGame, states: unknown[]): void {
  expect(game.moveAnchors, `${game.family} has moveAnchors`).toBeTypeOf("function");
  for (const s of states) {
    const actor = game.actor(s);
    if (typeof actor !== "number") continue;
    const view = viewOf(game, s, null, actor);
    const choices = choicesAt(game, s);
    for (const c of choices) {
      const a = c.anchors, where = `${label(game)} "${c.text}"`;
      if (a.card) {
        expect(view.kind, where).toBe("zones");
        const path = cardPath(a);
        path.forEach((r, i) => {
          const zone = view.kind === "zones" ? view.zones[r.zone] : undefined;
          expect(zone && r.index >= 0 && r.index < zone.cards.length, `${where}: click ${i} is on the view`).toBe(true);
          // The card played must be visible; later clicks may be empty slots.
          if (i === 0 || !zone!.slots) expect(zone!.cards[r.index], `${where}: the player sees card ${i}`).toBeTruthy();
        });
        // Click the path card by card: every click but the last keeps the selection, the last offers the move.
        let picked: CardRef[] = [];
        path.forEach((r, i) => {
          const res = clickOnCard(choices, picked, r);
          if (i < path.length - 1) expect(res.picked, `${where}: click ${i}`).toEqual(path.slice(0, i + 1));
          else expect(res.complete.map((x) => x.text), where).toContain(c.text);
          picked = res.picked;
        });
        continue;
      }
      const cells = view.kind === "grid" ? view.width * view.height : view.kind === "track" ? view.length + 2 : 0;
      for (const cell of [a.from, a.to]) if (cell !== undefined) expect(cell >= 0 && cell < cells, `${where}: cell ${cell} on the board`).toBe(true);
      if (a.from !== undefined) {
        expect(clickCell(choices, null, a.from), where).toEqual({ kind: "select", cell: a.from });
        if (a.to !== undefined && a.to !== a.from) {
          const r = clickCell(choices, a.from, a.to);
          expect(r.kind === "moves" && r.moves.map((x) => x.text), where).toContain(c.text);
        }
      } else if (a.to !== undefined) {
        const r = clickCell(choices, null, a.to);
        expect(r.kind === "moves" && r.moves.map((x) => x.text), where).toContain(c.text);
      }
    }
  }
}
