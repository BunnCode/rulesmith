/** Small pieces of English that blocks and the Teller share. Imports nothing, so any of them can use it. */

/** An object's keys without its note, which is never read out. */
export const said = (v: object): string[] => Object.keys(v).filter((k) => k !== "note");

/** With the minus sign, not a hyphen. */
export const numeral = (n: number): string => (n < 0 ? `−${-n}` : String(n));

export const article = (noun: string): string => (noun.startsWith("other ") ? `an${noun}` : `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`);

/** "allies", "torches", "fighters". */
export const plural = (noun: string): string =>
  /[^aeiou]y$/i.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}${/(s|x|z|ch|sh)$/i.test(noun) ? "es" : "s"}`;

/** With one space between those that there are. */
export const spaced = (...parts: string[]): string => parts.filter(Boolean).join(" ");

/** "a", "a and b", "a, b and c". */
export function joined(list: string[], last = "and"): string {
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} ${last} ${list.at(-1)}`;
}

/**
 * How a number is compared: an amount or a number's name (exactly that), or bounds. `its` stands
 * before a name: "its " on a card. `cards` says which cards are counted, if that is the amount.
 */
export function compared(value: any, noun: string, cards: (filter: any) => string, its = ""): string {
  const bound = (v: any, how?: "atLeast" | "atMost" | "exactly"): string => {
    if (typeof v !== "number") {
      const than = typeof v === "string" ? `${its}${v}` : `the number of ${cards(v.count)}`;
      return `${noun} of ${how === "atLeast" ? "at least" : how === "atMost" ? "at most" : "exactly"} ${than}`;
    }
    return how === "atLeast" ? `${v} or more ${noun}` : how === "atMost" ? `${v} or less ${noun}` : `exactly ${v} ${noun}`;
  };
  if (typeof value !== "object" || Object.hasOwn(value, "count")) return bound(value);
  return said(value).map((how) => bound(value[how], how as "atLeast")).join(" and ") || noun;
}
