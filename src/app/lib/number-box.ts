/** What a number box does with what is typed, kept free of React so that it can be tested. */

/**
 * What a box passes on for its text. `keep`: an empty box is one that somebody is about to type into,
 * so nothing changes; else emptying it unsets the value.
 */
export function typed(text: string, keep: boolean): { send: true; value: number | undefined } | { send: false } {
  if (text.trim() === "") return keep ? { send: false } : { send: true, value: undefined };
  const n = Number(text);
  return Number.isFinite(n) ? { send: true, value: n } : { send: false };
}

/** Whether the box shows no number, whatever the value still is. */
export const unfinished = (text: string, value: number | undefined): boolean => text.trim() === "" || value === undefined;

/** The text for a value that was changed elsewhere, or when the box is left. The value's own text stays as it was typed ("1.50"). */
export function syncText(text: string, value: number | undefined, keep: boolean): string {
  if (Number(text) === value && !(keep && text.trim() === "")) return text;
  return value === undefined ? "" : String(value);
}
