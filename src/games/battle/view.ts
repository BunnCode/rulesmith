import type { CardFace, CardRef, GameView, MoveAnchors, PlayerId, ZonesView } from "../../core/game.js";
import { isSecret } from "./choices.js";
import type { Battle } from "./compile.js";
import { chosenNow, current, defends, isAttacked, lookedAt, num, othersLike } from "./values.js";
import { cardText, costText, effectsText, numbersText } from "./english.js";
import type { BattleRules } from "./format.js";
import { actorOf, refText } from "./moves.js";
import { phasesOf } from "./phases.js";
import { deckSize, playerOf, playerRef, UNKNOWN, type BMove, type BState, type Frame, type Player, type Ref, type StackItem, type Step } from "./state.js";
import { BUILT_IN, zoneOf } from "./zones.js";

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
  const keywordNames = Object.keys(rules.keywords ?? {}), kinds = Object.keys(b.noResources), phaseText = phasesOf(b, rules);
  const label = (zone: string): string => rules.zones?.[zone]?.label ?? BUILT_IN[zone].label;
  /** What never changes on a card's face, worked out when it is first drawn. */
  const printed: Pick<CardFace, "cost" | "text">[] = [];

  function printedFace(def: number): Pick<CardFace, "cost" | "text"> {
    const { name } = b.cards[def], { cost } = rules.cards[name], text = cardText(rules, name);
    return {
      ...(cost && { cost: costText(rules, cost) || "0" }),
      ...(text && { text }),
    };
  }

  function layout(s: BState, viewer?: PlayerId): Zone[] {
    const sees = (ref: Ref) => {
      const card = s.cards[ref]!;
      return card.def !== UNKNOWN && (viewer === undefined || card.owner === viewer || !!(card.known & (1 << viewer)));
    };
    const head = s.queue[0];
    /** From the outside of the table to its middle. */
    const side = (p: Player): Zone[] => {
      const { hand, discard, table, top, bottom, piles } = s.sides[p], zone = (name: string, refs: (Ref | null)[]): Zone => ({ name, owner: p, refs });
      const pile = (name: string, refs: (Ref | null)[]) => (refs.length ? [zone(`P${p + 1} · ${name}`, refs)] : []);
      // The unknown cards come first: where a known card stands among them would say something about them.
      const held = [...hand.filter((ref) => !sees(ref)).map(() => null), ...hand.filter(sees)];
      // Cards in a known place of the deck are drawn while somebody looks at them, and for those who know one.
      const lying = (refs: Ref[], always: boolean) => (always || refs.some(sees) ? refs.map((ref) => (sees(ref) ? ref : null)) : []);
      const looks = (head?.t === "look" || head?.t === "find") && head.p === p;
      return [
        zone(`P${p + 1} ${label("hand").toLowerCase()} (${hand.length})`, held),
        zone(`P${p + 1} · ${rules.seats[p]}`, [playerRef(p)]),
        ...pile(`${label("deck")}, bottom`, lying(bottom, false)),
        ...pile(`${label("deck")}, top`, lying(top, looks)),
        ...b.zones.flatMap((name) => pile(label(name), piles[name])),
        ...pile(label("discard"), discard),
        zone(`P${p + 1} ${label("table").toLowerCase()}`, table),
      ];
    };
    // The top is what happens next, or what is being paid for.
    const stack = [...(b.responses ? [...s.stack].reverse() : s.stack)], defenders = s.combat?.cards ?? [];
    for (const step of s.queue) if (step.t === "pay") stack.unshift(step.item);
    return [
      ...side(1),
      ...(stack.length ? [{ name: label("stack"), refs: stack.map(({ f }) => f.self), items: stack }] : []),
      ...(defenders.length ? [{ name: label("combat"), owner: 1 - s.active as Player, refs: defenders }] : []),
      ...side(0).reverse(),
    ];
  }

  function playerFace(s: BState, p: Player): CardFace {
    const { life, resources, hand, discard, top, bottom } = s.sides[p];
    // An observation counts the unknown cards of the hand, and those in a known place of the deck, among the others in the deck.
    const inDeck = deckSize(s.sides[p]) - [...hand, ...top, ...bottom].filter((ref) => s.cards[ref]!.def === UNKNOWN).length;
    const text = [...kinds.map((kind) => `${kind} ${resources[kind]}`), `${label("deck").toLowerCase()} ${inDeck}`, `${label("discard").toLowerCase()} ${discard.length}`].join(" · ");
    return { name: `P${p + 1}`, stats: `♥ ${life}`, text };
  }

  function cardFace(s: BState, ref: Ref): CardFace {
    const { def, owner } = s.cards[ref]!, { name, numbers } = b.cards[def];
    const now = Object.fromEntries([...numbers.keys()].map((n) => [n, num(b, s, ref, n)]));
    const stats = numbersText(rules, { ...rules.cards[name], ...now }), tags = [...(chosenNow(s).includes(ref) ? ["chosen"] : []), ...s.cards[ref]!.paid, ...(s.cards[ref]!.given.some(({ change }) => b.changes[change].playable) ? ["can be played"] : []), ...s.later.flatMap(({ phase, f }) => (f.it.includes(ref) ? [`marked for: ${b.phases[phase].name}`] : []))];
    // The name as moves write it, with "#2" for the second card of a name in play.
    return { name: refText(b, s, ref, owner), ...(printed[def] ??= printedFace(def)), ...(stats && { stats }), ...(tags.length && { tags }) };
  }

  /** A card in play: what has happened to it. */
  function inPlayFace(s: BState, ref: Ref, defending: boolean): CardFace {
    const card = s.cards[ref]!, face = cardFace(s, ref), attack = s.combat?.attacks.find(({ attacker }) => attacker === ref);
    const against = defending ? s.combat!.attacks.find(({ defenders }) => defenders.includes(ref))! : undefined;
    const tags = [
      defending ? "defending" : card.arrived === s.turn && "new",                 // it came into play this turn
      against && s.sides[card.owner].table.includes(ref) && `> ${refText(b, s, against.attacker, card.owner)}`,
      card.damage > 0 && `damage ${card.damage}`,
      attack && "attacking",
      attack?.defended && b.combat?.blockers && "defended",
      isAttacked(s, ref) && "attacked",
      ...(current(b, s).keywords[ref] ?? []).map((k) => keywordNames[k]),
      ...(face.tags ?? []),
    ].filter((t): t is string => !!t);
    return { ...face, ...(tags.length && { tags }), ...(!card.ready && { dim: true }) };
  }

  function stackFace(s: BState, { f, card }: StackItem): CardFace {
    const you = `P${f.you + 1}`, { copy = false, paid = [] } = (card && s.cards[f.self]) || {};
    const tags = [you, ...(card ? [] : ["ability"]), ...(copy ? ["copy"] : []), ...paid, ...f.targets.flat().map((ref) => `> ${refText(b, s, ref, f.you)}`)];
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
          return isAttacked(s, ref) ? { ...face, tags: ["attacked"] } : face;
        }
        const defending = defends(s, ref);
        return defending || s.sides[owner!].table.includes(ref) ? inPlayFace(s, ref, defending) : cardFace(s, ref);
      }),
    }));
    return { kind: "zones", zones, phase: phaseText(s), info: choiceInfo(s, viewer) };
  }

  /** What is being chosen, for whoever may know that it is. */
  function choiceInfo(s: BState, viewer?: PlayerId): string[] {
    const head = s.queue[0];
    if (head?.t === "attack") return [viewer !== undefined && viewer !== head.p ? `P${head.p + 1} chooses the cards that attack.` : "Choose the cards that attack."];
    if (head?.t === "defend" && b.combat!.blockers) {
      return [viewer !== undefined && viewer !== head.p ? `P${head.p + 1} chooses the cards that defend.` : "Choose the cards that defend, and what each defends against."];
    }
    // Only the player who defends from the hand is told: whether they are asked at all depends on it.
    if (head?.t === "defend" && (viewer === undefined || viewer === head.p)) return ["Choose from left to right."];
    if (head?.t === "putBack") {
      return [viewer !== undefined && viewer !== head.p ? `P${head.p + 1} puts cards at the bottom of their deck: ${head.n} more.` : `Choose the cards that go to the bottom of your deck, from left to right: ${head.n} more.`];
    }
    if (head?.t === "look") {
      if (viewer !== undefined && viewer !== head.p) return [`P${head.p + 1} looks at the top of their deck.`];
      return [head.placed === undefined && head.discards ? `Choose the cards that go to your ${label("discard").toLowerCase()}.` : head.placed === undefined ? "Choose the cards that go to the bottom of your deck, each under the one before." : "Choose the card that is next on top of your deck."];
    }
    if (head?.t === "choose") return chosenFor(s, head, viewer);
    if (head?.t === "search") {
      const next = s.queue[1], text = next.t === "do" ? `: ${effectsText(rules, [b.effects[next.effects[next.at]].written])}` : "";
      return [`${viewer === head.f.you ? "Look through your deck" : `P${head.f.you + 1} looks through their deck`} for ${sourceOf(s, head.f, viewer)}${text}.`];
    }
    if (head?.t === "option") return [`${viewer === head.f.you ? "Choose" : `P${head.f.you + 1} chooses`} one for ${sourceOf(s, head.f, viewer)}.`];
    if (head?.t === "offer") return isSecret(b, head) && viewer !== undefined && viewer !== head.f.you ? [] : [`${viewer === head.f.you ? "Choose" : `P${head.f.you + 1} chooses`} yes or no for ${sourceOf(s, head.f, viewer)}: ${effectsText(rules, [head.offer.written])}.`];
    if (head?.t !== "target") return [];
    const { script, f } = head.item, { targets, written } = b.scripts[script];
    const which = targets.length > 1 ? `target ${f.targets.length + 1} of ${targets.length}` : "a target";
    const source = sourceOf(s, f, viewer, "a rule of the game");
    return [`${viewer === f.you ? "Choose" : `P${f.you + 1} chooses`} ${which} for ${source}: ${effectsText(rules, written)}.`];
  }

  /** The card with the ability, as the viewer calls it. */
  const sourceOf = (s: BState, f: Frame, viewer?: PlayerId, none = "the turn or a rule of the game"): string =>
    (f.self < 0 ? none : refText(b, s, f.self, (viewer ?? f.you) as Player));

  /** What the cards are for that are being chosen for an effect or a cost. Everybody sees which ones, but not that somebody chooses none. */
  function chosenFor(s: BState, { ask, f, chosen, least, most, offered }: Extract<Step, { t: "choose" }>, viewer?: PlayerId): string[] {
    const { how, secret } = b.asks[ask], next = s.queue[1], source = sourceOf(s, f, viewer);
    if (secret && !chosen.length && (offered || !least) && viewer !== undefined && viewer !== f.you) return [];
    const text = offered ? effectsText(rules, [offered.offer.written]) : next.t === "do" ? effectsText(rules, [b.effects[next.effects[next.at]].written]) : "to pay for it";
    const many = most > 1 ? ` Card ${chosen.length + 1} of ${least < most ? "up to " : ""}${most}, from left to right.` : "";
    return [`${viewer === f.you ? "Choose" : `P${f.you + 1} chooses`} a card${how === "choose" ? "" : ` to ${how}`} for ${source}: ${text}.${many}`];
  }

  function moveAnchors(s: BState, m: BMove): MoveAnchors {
    if (!("ref" in m) || m.k === "hit") return {};
    const zones = layout(s, actorOf(s) as PlayerId);                               // where the player who moves sees the cards
    const place = (ref: Ref): CardRef | undefined => {
      for (const [zone, { refs, items }] of zones.entries()) {
        const index = items ? items.findIndex(({ card, f }) => card && f.self === ref) : refs.indexOf(ref);
        if (index >= 0) return { zone, index };
      }
    };
    const targets = m.k === "attack" || (m.k === "defend" && m.target !== undefined) ? [m.target!] : m.k === "play" || m.k === "use" ? m.targets : [];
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
