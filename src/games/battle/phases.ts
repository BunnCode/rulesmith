import type { Battle, PhaseDef } from "./compile.js";
import { article, joined, plural } from "./blocks/words.js";
import { canDraw, withoutDraws } from "./defined.js";
import { cardsText, effectsText } from "./english.js";
import type { BattleRules } from "./format.js";
import type { BState, Player } from "./state.js";

/**
 * Where the turn is, and what can be done there in general. It is made from the rules, and goes by
 * nothing but the turn and the phase: what a player can do right now would tell about their hand.
 */

export interface PhaseText { name: string; text: string }

export function phasesOf(b: Battle, rules: BattleRules): (s: BState) => PhaseText {
  const types = Object.entries(rules.types), many = (list: typeof types) => list.map(([name]) => plural(name));
  const inUse = types.filter(([name]) => b.cards.some((c) => c.type === name && !c.token)), { combat } = rules;
  const played = inUse.map(([name, { perTurn }]) => `${plural(name)}${perTurn === undefined ? "" : ` (${perTurn === 1 ? "one" : perTurn} a turn)`}`);
  const thrown = b.combat?.defence, defending = many(types.filter(([, type]) => thrown !== undefined && type.stats?.includes(thrown)));
  const uses = [...b.keywords, ...b.cards.flatMap((c) => c.abilities)].flatMap((a) => a.uses), abilities = uses.length > 0;
  const quick = [...many(types.filter(([, type]) => type.play === "anytime")), ...(b.cards.some((c) => !c.anytime && c.playing.some((p) => p.anytime)) ? ["cards that say so"] : [])];
  const quickAbilities = uses.some((use) => !use.main), answers = !b.responses ? [] : [...quick, ...(quickAbilities ? ["abilities"] : [])];
  const atOnce = inUse.filter(([, { respond }]) => respond === false).map(([name]) => article(name));

  /** "attack P2 or P2's fighters with ready fighters that didn't come into play this turn". */
  function attacks(other: string, { attackers: how, who: attackers, canAttack }: NonNullable<BattleRules["combat"]>): string {
    // The attackers are the player's own and the attacked the opponent's, whatever the filters say about it.
    const { of: _, ...who } = attackers, with_ = cardsText(rules, who).replace(/have been in play since your turn began/, "didn't come into play this turn");
    const targets = canAttack.map((c) => {
      if (c === "opponent") return other;
      const { of: _, ...filter } = c;
      return `${other}'s ${cardsText(rules, filter)}`;
    });
    return `attack ${joined(targets, "or")} with ${with_}${how === "together" ? ", all of them together and once" : ""}`;
  }

  /** "P2 can defend with ready creatures: each against one attacker, …". */
  function defends(other: string): string[] {
    const defence = combat?.defence;
    if (defence?.style !== "block") return defending.length ? [`${other} can defend with ${joined(defending)} from their hand.`] : [];
    const { of: _, ...who } = defence.who;
    return [`${other} can defend with ${cardsText(rules, who)}: each against one attacker, and several can defend against the same.`];
  }

  function textOf(phase: PhaseDef | undefined, active: Player, turn: number): string {
    const you = `P${active + 1}`, other = `P${2 - active}`, out: string[] = [];
    const written = phase ? b.scripts[phase.script].written : [], undrawn = turn === 1 && phase?.first !== undefined;
    const starts = undrawn ? withoutDraws(rules.verbs, written) : written;
    if (starts.length) {
      const text = effectsText(rules, starts);
      out.push(`As it starts${/\byour?\b/.test(text) ? ` ("you" is ${you})` : ""}: ${text}.`);
      if (undrawn && canDraw(rules.verbs, starts)) out.push(`${you} draws no cards in the first turn.`);
    }
    // When nothing waits, both can do what they could answer with.
    const both = `Both players can ${joined([...(quick.length ? [`play ${joined(quick)}`] : []), ...(quickAbilities ? ["use abilities"] : [])])}, ${you} first.`;
    if (!phase?.act && !phase?.combat) return [...out, phase?.respond && answers.length ? both : "Nobody can play cards or attack."].join(" ");
    const can = [
      ...(phase.act && played.length ? [`play ${joined(played)}`] : []),
      ...(phase.act && abilities ? ["use abilities"] : []),
      ...(phase.combat && combat ? [attacks(other, combat)] : []),
    ];
    if (can.length) out.push(`${you} can ${can.length > 1 ? `${can.slice(0, -1).join(", ")}, and ` : ""}${can.at(-1)}.`);
    if (phase.combat) out.push(...defends(other));
    if (answers.length) out.push(phase.respond && !phase.act ? both : `Both players can answer with ${joined(answers)}${phase.act && atOnce.length ? `, but not ${joined(atOnce, "or")}` : ""}.`);
    return [...out, `When ${you} is done: "${phase.leave}"${phase.respond && answers.length ? `; ${other} can answer that, too` : ""}.`].join(" ");
  }

  const redraws = { once: " Each may redraw it once.", putBack: " Each may redraw it as often as they like, and then puts one card back for each time." };
  const before = { name: "Before turn 1", text: `Both players draw their opening hand.${b.redraw ? redraws[b.redraw] : ""}` };
  const inTurn = (turn: number) => [...b.phases, undefined].map((phase) => textOf(phase, (turn + 1) % 2 as Player, turn));
  const first = inTurn(1), texts = [inTurn(3), inTurn(2)];
  return (s) => {
    if (s.turn === 0) return before;
    const phase = b.phases[s.phase];
    return {
      name: `Turn ${s.turn} · P${s.active + 1} · ${phase ? `phase: ${phase.name}` : "end of turn"}`,
      text: (s.turn === 1 ? first : texts[s.active])[phase ? s.phase : b.phases.length],
    };
  };
}
