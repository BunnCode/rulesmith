import type { CardFace, CardRef, GameView, MoveAnchors, PlayerId, ZonesView } from "../../core/game.js";
import type { Battle } from "./compile.js";
import { cardText, costText, effectsText, numbersText } from "./english.js";
import type { BattleRules } from "./format.js";
import { refText } from "./moves.js";
import { playerOf, playerRef, UNKNOWN, type BMove, type BState, type Player, type Ref, type StackItem } from "./state.js";
import { current, num, othersLike } from "./values.js";

/**
 * What is drawn for a state, and where its moves are clicked. Both go by `layout`, the cards and
 * players of each zone, so a click always lands where the card was drawn. Nothing here may depend
 * on a card that the viewer can't see, or on what its owner could do with it.
 */

interface Zone {
  name: string;
  owner?: Player;
  /** Cards and players; null is a card that the viewer doesn't know. */
  refs: (Ref | null)[];
  /** The abilities and cards behind `refs`, for the stack. */
  items?: StackItem[];
}

export function viewsOf(b: Battle, rules: BattleRules) {
  const keywordNames = Object.keys(rules.keywords ?? {}), kinds = Object.keys(b.noResources);
  /** What never changes on a card's face, worked out when it is first drawn. */
  const printed: Pick<CardFace, "cost" | "text">[] = [];

  function printedFace(def: number): Pick<CardFace, "cost" | "text"> {
    const { name } = b.cards[def], { cost } = rules.cards[name], text = cardText(rules, name);
    return {
      ...(cost && { cost: kinds.length === 1 ? String(cost[kinds[0]] ?? 0) : costText(rules, cost) }),
      ...(text && { text }),
    };
  }

  function layout(s: BState, viewer?: PlayerId): Zone[] {
    const sees = (ref: Ref) => {
      const card = s.cards[ref]!;
      return card.def !== UNKNOWN && (viewer === undefined || card.owner === viewer || !!(card.known & (1 << viewer)));
    };
    /** From the outside of the table to its middle. */
    const side = (p: Player): Zone[] => {
      const { hand, discard, table } = s.sides[p], zone = (name: string, refs: (Ref | null)[]): Zone => ({ name, owner: p, refs });
      // The unknown cards come first: where a known card stands among them would say something about them.
      const held = [...hand.filter((ref) => !sees(ref)).map(() => null), ...hand.filter(sees)];
      return [
        zone(`P${p + 1} hand (${hand.length})`, held),
        zone(`P${p + 1} · ${rules.seats[p]}`, [playerRef(p)]),
        ...(discard.length ? [zone(`P${p + 1} · Discard`, discard)] : []),
        zone(`P${p + 1} table`, table),
      ];
    };
    // The top is what happens next.
    const stack = b.responses ? [...s.stack].reverse() : s.stack, defenders = s.attack?.defenders ?? [];
    return [
      ...side(1),
      ...(stack.length ? [{ name: "Stack", refs: stack.map(({ f }) => f.self), items: stack }] : []),
      ...(defenders.length ? [{ name: "Attack", owner: 1 - s.active as Player, refs: defenders }] : []),
      ...side(0).reverse(),
    ];
  }

  function playerFace(s: BState, p: Player): CardFace {
    const { life, resources, deck, hand, discard } = s.sides[p];
    // An observation counts the unknown cards of the hand in the deck.
    const inDeck = deck.reduce((sum, n) => sum + n, 0) - hand.filter((ref) => s.cards[ref]!.def === UNKNOWN).length;
    const text = [...kinds.map((kind) => `${kind} ${resources[kind]}`), `deck ${inDeck}`, `discard ${discard.length}`].join(" · ");
    return { name: `P${p + 1}`, stats: `♥ ${life}`, text };
  }

  function cardFace(s: BState, ref: Ref): CardFace {
    const { def, owner } = s.cards[ref]!, { name, numbers } = b.cards[def];
    const now = Object.fromEntries([...numbers.keys()].map((n) => [n, num(b, s, ref, n)]));
    const stats = numbersText(rules, { ...rules.cards[name], ...now });
    // The name as moves write it, with "#2" for the second card of a name in play.
    return { name: refText(b, s, ref, owner), ...(printed[def] ??= printedFace(def)), ...(stats && { stats }) };
  }

  /** A card in play: what has happened to it. */
  function inPlayFace(s: BState, ref: Ref, defending: boolean): CardFace {
    const card = s.cards[ref]!, face = cardFace(s, ref);
    const tags = [
      defending ? "defending" : card.arrived === s.turn && "new",                 // it came into play this turn
      card.damage > 0 && `damage ${card.damage}`,
      s.attack?.attacker === ref && "attacking",
      s.attack?.target === ref && "attacked",
      ...(current(b, s).keywords[ref] ?? []).map((k) => keywordNames[k]),
    ].filter((t): t is string => !!t);
    return { ...face, ...(tags.length && { tags }), ...(!card.ready && { dim: true }) };
  }

  function stackFace(s: BState, { f, card }: StackItem): CardFace {
    const you = `P${f.you + 1}`;
    const tags = [you, ...(card ? [] : ["ability"]), ...f.targets.flat().map((ref) => `> ${refText(b, s, ref, f.you)}`)];
    // A rule of the game stands on no card.
    return { ...(f.self < 0 ? { name: you } : cardFace(s, f.self)), tags };
  }

  function view(s: BState, _last?: BMove, viewer?: PlayerId): GameView {
    const zones: ZonesView["zones"] = layout(s, viewer).map(({ name, owner, refs, items }) => ({
      name, ...(owner !== undefined && { owner }),
      cards: refs.map((ref, i) => {
        if (items) return stackFace(s, items[i]);
        if (ref === null) return null;
        if (ref < 0) {
          const face = playerFace(s, playerOf(ref));
          return s.attack?.target === ref ? { ...face, tags: ["attacked"] } : face;
        }
        const defending = !!s.attack?.defenders.includes(ref);
        return defending || s.sides[owner!].table.includes(ref) ? inPlayFace(s, ref, defending) : cardFace(s, ref);
      }),
    }));
    const phase = s.turn === 0 ? "Before turn 1" : `Turn ${s.turn} · P${s.active + 1} · ${b.phases[s.phase]?.name ?? "end of turn"}`;
    return { kind: "zones", zones, info: [phase, ...choiceInfo(s, viewer)] };
  }

  /** What is being chosen, for whoever may know that it is. */
  function choiceInfo(s: BState, viewer?: PlayerId): string[] {
    const head = s.queue[0];
    // Only the player who defends is told: whether they are asked at all depends on their hand.
    if (head?.t === "defend" && (viewer === undefined || viewer === head.p)) return ["Choose from left to right."];
    if (head?.t !== "target") return [];
    const { script, f } = head.item, { targets, written } = b.scripts[script];
    const which = targets.length > 1 ? `target ${f.targets.length + 1} of ${targets.length}` : "a target";
    const source = f.self < 0 ? "a rule of the game" : refText(b, s, f.self, (viewer ?? f.you) as Player);
    return [`${viewer === f.you ? "Choose" : `P${f.you + 1} chooses`} ${which} for ${source}: ${effectsText(rules, written)}.`];
  }

  function moveAnchors(s: BState, m: BMove): MoveAnchors {
    if (!("ref" in m)) return {};
    const zones = layout(s);
    const place = (ref: Ref): CardRef | undefined => {
      for (const [zone, { refs, items }] of zones.entries()) {
        const index = items ? -1 : refs.indexOf(ref);
        if (index >= 0) return { zone, index };
      }
    };
    const targets = m.k === "attack" ? [m.target] : m.k === "play" || m.k === "use" ? m.targets : [];
    const path = [m.ref, ...targets];
    // A second click on the same card puts it back, so such a move stays in the move list.
    if (path.some((ref, i) => ref === path[i - 1])) return {};
    const [card, ...rest] = path.map(place);
    if (!card || rest.includes(undefined)) return {};
    const alike = path.map((ref) => othersLike(b, s, ref).flatMap((r) => place(r) ?? []));
    return { card, ...(rest.length && { targets: rest as CardRef[] }), ...(alike.some((refs) => refs.length) && { alike }) };
  }

  return { view, moveAnchors };
}
