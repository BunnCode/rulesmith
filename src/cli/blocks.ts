/**
 * Write the help page with every building block of the `battle` format, made from the blocks
 * themselves. A test checks that the committed page is current.
 *
 *   npm run blocks
 */
import { writeFileSync } from "node:fs";
import { blocksPage } from "../games/battle/english.js";

writeFileSync("docs/battle-blocks.md", blocksPage());
console.log("wrote docs/battle-blocks.md");
