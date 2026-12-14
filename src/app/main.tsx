import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { href, useRoute } from "./lib/router.js";
import { TipLayer } from "./ui/Tip.js";
import { RunsPage } from "./runs/RunsPage.js";
import { ComparePage } from "./runs/ComparePage.js";
import { RulesetsPage } from "./rulesets/RulesetsPage.js";
import { PlayPage } from "./play/PlayPage.js";
import { ExperimentsPage } from "./experiments/ExperimentsPage.js";
import { PlaytestsPage } from "./playtests/PlaytestsPage.js";

/**
 * Ruleset Explorer app. Pages:
 *   Runs        sweep results, live and finished (the M1b/M1c dashboard), and run comparison
 *   Rulesets    the ruleset library and editor (schema-generated forms), with quick checks
 *   Play        play any ruleset against bots or hot-seat; rate the game afterwards
 *   Experiments build, validate, save and run sweeps
 *   Playtests   games people played, with their ratings
 */

const PAGES = [
  { id: "runs", label: "Runs" },
  { id: "rulesets", label: "Rulesets" },
  { id: "play", label: "Play" },
  { id: "experiments", label: "Experiments" },
  { id: "playtests", label: "Playtests" },
] as const;

function App() {
  const route = useRoute();
  const page = route.path[0] ?? "runs";
  const active = page === "compare" ? "runs" : page;
  return (
    <div className="viz-root">
      <header className="topbar">
        <div className="brand">Ruleset Explorer</div>
        <nav className="nav">
          {PAGES.map((p) => <a key={p.id} href={href(p.id)} className={active === p.id ? "on" : ""}>{p.label}</a>)}
        </nav>
      </header>
      <main>
        {page === "runs" && <RunsPage route={route} />}
        {page === "compare" && <ComparePage route={route} />}
        {page === "rulesets" && <RulesetsPage route={route} />}
        {page === "play" && <PlayPage route={route} />}
        {page === "experiments" && <ExperimentsPage route={route} />}
        {page === "playtests" && <PlaytestsPage route={route} />}
        {!PAGES.some((p) => p.id === active) && <section className="card"><h1>Not found</h1><p><a href={href("runs")}>Go to runs</a></p></section>}
      </main>
      <TipLayer />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
