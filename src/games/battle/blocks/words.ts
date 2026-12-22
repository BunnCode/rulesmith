/** Small pieces of English that blocks and the Teller share. Imports nothing, so any of them can use it. */

/** An object's keys without its note, which is never read out. */
export const said = (v: object): string[] => Object.keys(v).filter((k) => k !== "note");

/** With the minus sign, not a hyphen. */
export const numeral = (n: number): string => (n < 0 ? `−${-n}` : String(n));

export const article = (noun: string): string => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/** "a", "a and b", "a, b and c". */
export function joined(list: string[], last = "and"): string {
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} ${last} ${list.at(-1)}`;
}

/**
 * How a number is compared: an amount or a number's name (exactly that), or bounds. `its` stands
 * before a name: "its " on a card.
 */
export function compared(value: any, noun: string, its = ""): string {
  const bound = (v: number | string, how?: "atLeast" | "atMost" | "exactly"): string => {
    if (typeof v === "string") return `${noun} of ${how === "atLeast" ? "at least" : how === "atMost" ? "at most" : "exactly"} ${its}${v}`;
    return how === "atLeast" ? `${v} or more ${noun}` : how === "atMost" ? `${v} or less ${noun}` : `exactly ${v} ${noun}`;
  };
  if (typeof value !== "object") return bound(value);
  return said(value).map((how) => bound(value[how], how as "atLeast")).join(" and ") || noun;
}
