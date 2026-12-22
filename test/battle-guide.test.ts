import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { checkBattle, issueText } from "../src/games/battle/check.js";
import { createBattle } from "../src/games/battle/engine.js";
import { readCard } from "../src/games/battle/english.js";
import { runScenario } from "../src/games/battle/scenario.js";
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
      const { battle, problems } = checkBattle({ ...rules, cards, decks });
      expect(problems.map(issueText), text).toEqual([]);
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

it("the guide's commands work in PowerShell, which drops two dashes without quotes", () => {
  const commands = guide.match(/npm run \w+ .*?(?=[`\n])/g)!;
  expect(commands.length).toBeGreaterThan(2);
  expect(commands.filter((c) => !/^npm run \w+ "--" --/.test(c))).toEqual([]);
  // What a command without the quotes comes to there:
  expect(() => parseArgs(["my-game"], { rules: "" })).toThrow('Unexpected argument my-game. In PowerShell, the two dashes need quotes: npm run <command> "--" --rules …');
});
