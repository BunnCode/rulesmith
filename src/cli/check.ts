/**
 * Check a card battle: its files, its scenarios, and random games. Exits with 1 if anything is wrong.
 *
 *   npm run check -- --rules ember-arena                   (a folder in rulesets/battle)
 *   npm run check -- --rules path/to/my-game --games 1000
 *   npm run check -- --rules ember-arena --cards 1         (also every card as a sentence)
 */
import { inspect } from "../games/battle/inspect.js";
import { isFolder, placesOf, readFolder } from "../node/rulesets.js";
import { orStop, parseArgs } from "./args.js";

const args = orStop(() => parseArgs(process.argv.slice(2), { rules: "", games: "200", cards: "0" }));
if (!args.rules) throw new Error("Pass --rules <a game's folder, or its name in rulesets/battle>");
const games = Number(args.games);
if (!Number.isInteger(games) || games < 0) throw new Error(`--games needs a number, not "${args.games}"`);
const dir = orStop(() => {
  const places = placesOf(args.rules), found = places.find(isFolder);
  if (!found) throw new Error(`No folder ${places.filter((p) => !p.endsWith(`/${args.rules}.json`)).join(" or ")}`);
  return found;
});

const { ok, lines } = inspect(readFolder(dir), { games, cards: args.cards === "1" });
console.log(lines.join("\n"));
if (!ok) process.exitCode = 1;
