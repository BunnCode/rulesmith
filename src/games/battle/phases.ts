import type { Battle, PhaseDef } from "./compile.js";
import { joined } from "./blocks/words.js";
import { cardsText, effectsText } from "./english.js";
import type { BattleRules } from "./format.js";
import type { BState, Player } from "./state.js";

/**
 * Where the turn is, and what can be done there in general. It is made from the rules, and goes by
 * nothing but the turn and the phase: what a player can do right now would tell about their hand.
 */

export interface PhaseText { name: string; text: string }

export function phasesOf(b: Battle, rules: BattleRules): (s: BState) => PhaseText {
  const types = Object.entries(rules.types), many = (list: typeof types) => list.map(([name]) => `${name}s`);
  const played = many(types.filter(([name]) => b.cards.some((c) => c.type === name && !c.token)));
  const defending = many(types.filter(([, type]) => type.stats?.includes(b.combat.defence)));
  const uses = [...b.keywords, ...b.cards.flatMap((c) => c.abilities)].flatMap((a) => a.uses), abilities = uses.length > 0;
  const answers = !b.responses ? [] : [
    ...many(types.filter(([, type]) => type.play === "anytime")), ...(b.cards.some((c) => !c.anytime && c.playing.some((p) => p.anytime)) ? ["cards that say so"] : []),
    ...(uses.some((use) => !use.main) ? ["abilities"] : []),
  ];

  /** "attack P2 or P2's fighters with ready fighters that didn't come into play this turn". */
  function attacks(other: string): string {
    // The attackers are the player's own and the attacked the opponent's, whatever the filters say about it.
    const { here, of: _, ...who } = rules.combat.who;
    const targets = rules.combat.canAttack.map((c) => {
      if (c === "opponent") return other;
      const { of: _, ...filter } = c;
      return `${other}'s ${cardsText(rules, filter)}`;
    });
    return `attack ${joined(targets, "or")} with ${cardsText(rules, who)}${here ? " that didn't come into play this turn" : ""}`;
  }

  function textOf(phase: PhaseDef | undefined, active: Player): string {
    const you = `P${active + 1}`, other = `P${2 - active}`, out: string[] = [];
    const starts = phase ? b.scripts[phase.script].written : [];
    if (starts.length) {
      const text = effectsText(rules, starts);
      out.push(`As it starts${/\byour?\b/.test(text) ? ` ("you" is ${you})` : ""}: ${text}.`);
    }
    if (!phase?.act && !phase?.combat) return [...out, "Nobody can play cards or attack."].join(" ");
    const can = [
      ...(phase.act && played.length ? [`play ${joined(played)}`] : []),
      ...(phase.act && abilities ? ["use abilities"] : []),
      ...(phase.combat ? [attacks(other)] : []),
    ];
    if (can.length) out.push(`${you} can ${can.length > 1 ? `${can.slice(0, -1).join(", ")}, and ` : ""}${can.at(-1)}.`);
    if (phase.combat && defending.length) out.push(`${other} can defend with ${joined(defending)} from their hand.`);
    if (answers.length) out.push(`Both players can answer with ${joined(answers)}.`);
    return [...out, `When ${you} is done: "${phase.leave}".`].join(" ");
  }

  const before = { name: "Before turn 1", text: `Both players draw their opening hand.${b.redraw ? " Each may redraw it once." : ""}` };
  const texts = ([0, 1] as const).map((p) => [...b.phases, undefined].map((phase) => textOf(phase, p)));
  return (s) => {
    if (s.turn === 0) return before;
    const phase = b.phases[s.phase];
    return {
      name: `Turn ${s.turn} · P${s.active + 1} · ${phase ? `phase: ${phase.name}` : "end of turn"}`,
      text: texts[s.active][phase ? s.phase : b.phases.length],
    };
  };
}
