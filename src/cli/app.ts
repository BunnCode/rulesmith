/**
 * The Ruleset Explorer app: a local server for the browser UI (React, served by Vite) and
 * its JSON API over this repo's files. One process, one port.
 *
 *   npm run app                         then open http://localhost:5178
 *   npm run app -- --port 8080 --brief example
 *   npm run app -- --watch 0            statistics only: no game viewer, replays or live boards
 *
 * `npm run dashboard` is the same command (the M1b dashboard became the app's Runs page).
 */
import { startAppServer } from "../node/server/app-server.js";
import { parseArgs } from "./args.js";

const args = parseArgs(process.argv.slice(2), { port: "5178", brief: "", watch: "1" });
const app = await startAppServer({
  port: Number(args.port),
  brief: args.brief || undefined,
  watch: args.watch !== "0" && args.watch !== "false",
});
console.log(`Ruleset Explorer: ${app.url}`);
console.log("Rulesets, experiments, briefs and playtests are read from and saved to this folder; sweeps write to results/.");

let closing = false;
const shutdown = async () => {
  if (closing) process.exit(1);
  closing = true;
  console.log("\nstopping (sweeps started from the app are asked to stop; their games so far are kept)…");
  await app.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
