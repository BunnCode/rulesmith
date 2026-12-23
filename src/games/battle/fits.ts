import { said } from "./blocks/words.js";
import type { BattleRules } from "./format.js";

/** What filters say of the cards of a ruleset, before anybody plays. */

/**
 * Whether a card can be like this, by its type, name and tags; or `surely`, whatever happens. `can` says
 * it for each other field: in doubt, it can.
 */
export function fits(cards: BattleRules["cards"], name: string, filter: any, surely = false, can: (field: string, value: any) => boolean = () => true): boolean {
  return said(filter).every((field) => {
    const value = filter[field], any = [value].flat();
    switch (field) {
      case "type": return any.includes(cards[name].type);
      case "name": return any.includes(name);
      case "tag": return any.some((tag) => cards[name].tag?.includes(tag));
      case "not": return !fits(cards, name, value, !surely, can);
      case "anyOf": return any.some((one) => fits(cards, name, one, surely, can));
      default: return !surely && can(field, value);
    }
  });
}

/** What a filter compares the damage on this card with: numbers, and names of numbers. Empty if the filter isn't about this card, or not about damage. */
export function damageBounds(cards: BattleRules["cards"], name: string, filter: any): any[] {
  if (!fits(cards, name, filter)) return [];
  const { damage, anyOf = [] } = filter, own = damage === undefined ? [] : [damage.atLeast ?? damage.exactly ?? damage];
  return [...own, ...anyOf.flatMap((one: any) => damageBounds(cards, name, one))];
}

/** The same for all rules of the game that act as soon as a card is damaged. */
export const damageRules = ({ cards, gameRules = [] }: BattleRules, name: string): any[] =>
  gameRules.flatMap(({ asSoonAs }) => (asSoonAs ? damageBounds(cards, name, asSoonAs.each) : []));
