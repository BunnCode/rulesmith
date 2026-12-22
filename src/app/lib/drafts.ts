/**
 * Draft experiments the app makes from a run, for the user to review in the experiment
 * editor (nothing runs until they save and start it). Pure: tested in test/app.test.ts.
 */

type Json = Record<string, any>;

/** A name the experiment schema accepts (letters, digits, _ . -). */
const slug = (x: string) => x.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/**
 * A ban test: the run's experiment restricted to one variant (each axis keeps the value that
 * variant has), plus an axis "ban" with "none" (the baseline) and the card taken out of the
 * deck by the family's `banCard` transform (default replacement: a vanilla card of the same
 * cost). Adds a meta stage if the run had none: a deck's field score is what the test reads.
 */
export function banDraft(definition: Json, labels: Record<string, string>, card: string, deck: string): Json {
  const def = structuredClone(definition);
  const axes = ((def.axes ?? []) as { name: string; values: { label: string }[] }[])
    .map((a) => ({ ...a, values: a.values.filter((x) => x.label === labels[a.name]) }))
    .filter((a) => a.values.length);
  let axis = "ban";
  while (axes.some((a) => a.name === axis)) axis += "_";
  return {
    ...def,
    name: `${def.name ?? "meta"}-ban-${slug(card)}`,
    description: `Ban test: ${card} out of ${deck} (replaced by a vanilla card of the same cost). Does ${deck}'s score change, and does the meta?`,
    axes: [...axes, { name: axis, values: [{ label: "none" }, { label: `${card} (${deck})`, transform: "banCard", args: { card, deck } }] }],
    baseline: { ...Object.fromEntries(axes.map((a) => [a.name, a.values[0].label])), [axis]: "none" },
    ...(def.meta ? {} : { meta: { games: 200 } }),
  };
}
