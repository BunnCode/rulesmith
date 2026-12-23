import fighters from "../../../rulesets/battle/ember-arena/cards/fighters.json" with { type: "json" };
import tricks from "../../../rulesets/battle/ember-arena/cards/tricks.json" with { type: "json" };
import quickSparks from "../../../rulesets/battle/ember-arena/decks/quick-sparks.json" with { type: "json" };
import slowBurn from "../../../rulesets/battle/ember-arena/decks/slow-burn.json" with { type: "json" };
import emberRules from "../../../rulesets/battle/ember-arena/rules.json" with { type: "json" };
import creatures from "../../../rulesets/battle/lands-and-creatures/cards/creatures.json" with { type: "json" };
import lands from "../../../rulesets/battle/lands-and-creatures/cards/lands.json" with { type: "json" };
import spells from "../../../rulesets/battle/lands-and-creatures/cards/spells.json" with { type: "json" };
import dawnRiders from "../../../rulesets/battle/lands-and-creatures/decks/dawn-riders.json" with { type: "json" };
import nightCourt from "../../../rulesets/battle/lands-and-creatures/decks/night-court.json" with { type: "json" };
import landsRules from "../../../rulesets/battle/lands-and-creatures/rules.json" with { type: "json" };
import { mergeFiles } from "./files.js";
import { BattleSchema, type BattleRules } from "./format.js";

/** The built-in games: folders of rulesets/battle, bundled with the engine and merged as a folder on disk is. */

/** `files`: path in the folder → content, sorted by path, as the folder is read. */
function template(files: Record<string, unknown>): BattleRules {
  return BattleSchema.parse(mergeFiles(Object.entries(files).map(([path, value]) => ({ path, text: JSON.stringify(value) }))).rules);
}

export const TEMPLATES: Record<string, BattleRules> = {
  "ember-arena": template({
    "cards/fighters.json": fighters,
    "cards/tricks.json": tricks,
    "decks/quick-sparks.json": quickSparks,
    "decks/slow-burn.json": slowBurn,
    "rules.json": emberRules,
  }),
  "lands-and-creatures": template({
    "cards/creatures.json": creatures,
    "cards/lands.json": lands,
    "cards/spells.json": spells,
    "decks/dawn-riders.json": dawnRiders,
    "decks/night-court.json": nightCourt,
    "rules.json": landsRules,
  }),
};
