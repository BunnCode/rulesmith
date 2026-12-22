import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { readCard } from "../src/games/battle/english.js";
import { runScenario, startPosition } from "../src/games/battle/scenario.js";
import { parseArgs } from "../src/cli/args.js";
import { ember } from "./battle-helpers.js";

/** Follows the examples of docs/designing-a-card-battle.md in their order, as its reader does. */

const guide = readFileSync("docs/designing-a-card-battle.md", "utf8").replaceAll("\r\n", "\n");
/** Each example, and the sentence after it if there is one. */
const examples = [...guide.matchAll(/```json\n([^]*?),?\n```\n(?:\n> (.+)\n)?/g)].map(([, text, reads]) => ({ text, reads }));

/** Puts a line of `rules.json` where that field stands now, at any depth. */
function putField(at: any, key: string, value: unknown): boolean {
  if (at === null || typeof at !== "object") return false;
  if (!Array.isArray(at) && Object.hasOwn(at, key)) { at[key] = value; return true; }
  return Object.values(at).some((inner) => putField(inner, key, value));
}

it("the guide's examples work, one after another, and read as it says", () => {
  const { cards, decks, ...rules } = ember();
  let sentences = 0, scenarios = 0;
  for (const { text, reads } of examples) {
    const checked = () => {
      const { battle, problems, warnings } = checkBattle({ ...rules, cards, decks });
      expect(problems.map(issueText), text).toEqual([]);
      expect(warnings.map(issueText).filter((w) => !w.startsWith("decks")), text).toEqual([]);
      return battle!;
    };
    if (text.startsWith("{")) {
      expect(runScenario(createBattle(checked()), JSON.parse(text)), text).toEqual([]);
      scenarios++;
      continue;
    }
    for (const [name, value] of Object.entries<any>(JSON.parse(`{${text}}`))) {
      const isCard = /^[A-Z]/.test(name) && typeof value === "object";
      if (isCard) cards[name] = value;
      else if (/^[A-Z]/.test(name)) decks["Quick Sparks"].cards[name] = value;
      else expect(putField(rules, name, value), name).toBe(true);
      const battle = checked();
      if (!isCard) continue;
      expect(readCard(battle, name)).toBe(reads);
      sentences++;
    }
  }
  expect([sentences, scenarios]).toEqual([(guide.match(/^> /gm) ?? []).length, 1]);
});

it("the guide shows the example's own lines, and tells the truth about scenarios", () => {
  const game = ember();
  const { battle } = checkBattle(game);
  const lines = [...guide.matchAll(/^- (.+): `(.+)` is read as "(.+)"$/gm)];
  expect(lines.map((l) => l[1])).toEqual(["Torch Bearer", "Flare Up"]);
  for (const [, name, text, reads] of lines) {
    expect(JSON.stringify(game.cards[name])).toContain(JSON.stringify(JSON.parse(`{${text}}`)).slice(1, -1));
    expect(readCard(battle!, name)).toContain(reads);
  }
  expect(game.cards[JSON.parse(guide.match(/"create": (".+?")/)![1])].token).toBe(true);

  expect(guide).toContain("Life is then as in `rules.json`, energy is 0");
  const { sides: [you] } = startPosition(createBattle(battle!));
  expect([you.life, you.resources.energy, you.hand.length, you.table.length, you.discard.length]).toEqual([20, 0, 0, 0, 0]);
  expect(you.deck.reduce((a, b) => a + b)).toBe(30);

  // The numbers of a card: the guide's Last Coal, at 10 life.
  const coal = JSON.parse(`{${examples.find((e) => e.text.startsWith('"Last Coal"'))!.text}}`);
  const cards = JSON.parse(`{${guide.match(/`("cards": \{.+?\})`/)![1]}}`);
  const withCoal = createBattle(checkBattle({ ...game, cards: { ...game.cards, ...coal } }).battle!);
  const at = (life: number) => runScenario(withCoal, { name: "x", start: { you: { life, table: ["Last Coal"] } }, moves: [], expect: cards });
  expect(at(10)).toEqual([]);
  expect(at(11)).toHaveLength(1);
});

it("the guide's commands work in PowerShell, which drops two dashes without quotes", () => {
  const commands = guide.match(/npm run \w+ .*?(?=[`\n])/g)!;
  expect(commands.length).toBeGreaterThan(2);
  expect(commands.filter((c) => !/^npm run \w+ "--" --/.test(c))).toEqual([]);
  // What a command without the quotes comes to there:
  expect(() => parseArgs(["my-game"], { rules: "" })).toThrow('Unexpected argument my-game. In PowerShell, the two dashes need quotes: npm run <command> "--" --rules …');
});
