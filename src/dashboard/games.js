// Game viewer (M1c): replays of finished games, watch mode, and games in progress.
// It only draws what the server sends: positions come from /api/game (the server replays the
// saved moves with the engine), win probability and drama events from src/analysis, and
// "now playing" boards from the sweep's live file via /api/live.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x, d = 0) => (typeof x === "number" && Number.isFinite(x) ? (x * 100).toFixed(d) + "%" : "–");
const KIND = { self: "self-play", skill: "skill", ladder: "ladder", confirm: "confirm", "confirm-skill": "confirm skill" };
const SEAT_2 = ["first player", "second player"];
/** Players in the game on screen (set when a replay or live game is shown). */
let seatCount = 2;
/** "first/second player" in two-player games, P1…Pn otherwise; undefined for chance (-1). */
const seatName = (p, n = seatCount) => (p < 0 ? undefined : n > 2 ? `P${p + 1}` : SEAT_2[p] ?? `player ${p + 1}`);
const LIST_REFRESH_MS = 2000, LIVE_POLL_MS = 500, AUTO_PAUSE_MS = 1500;

const v = {
  run: null,
  options: null,          // snap.watch: filter choices, or null when the server has the viewer off
  running: false,
  enabled: localStorage.getItem("rx.watch") !== "0",
  filters: { variant: "", kind: "", agent: "", reason: "", result: "", order: "newest" },
  list: [], listTotal: 0, listAt: 0, listBusy: false, listAgain: null,
  watched: new Set(),
  auto: true,
  game: null,             // replay detail from /api/game
  ply: 0,
  playing: false,
  speed: 8,
  timer: null,
  live: { enabled: true, games: [] },
  follow: null,           // worker slot followed live, or null
  liveTimer: null,
  loading: null,
};

// ---------------------------------------------------------------------------------------
// Public hooks (called from app.js)

export function gamesOnRun(name) {
  v.run = name;
  v.game = null; v.ply = 0; v.follow = null; v.list = []; v.listTotal = 0; v.listAt = 0;
  v.watched.clear();
  stop();
  drawAll();
}

export function gamesOnSnapshot(snap) {
  v.options = snap.watch;
  v.running = snap.run.status === "running";
  syncCard();
  if (!v.options || !v.enabled) return;
  fillFilters();
  if (Date.now() - v.listAt > (v.running ? LIST_REFRESH_MS : 60_000) || !v.list.length) refreshList();
  syncLivePolling();
}

/** Open game i (e.g. from the feed): stops auto-play so the game stays on screen. */
export function gamesOpen(i) {
  if (!v.options || !v.enabled) return;
  setAuto(false);
  v.follow = null;
  loadGame(i, false);
  $("gamesCard").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------------------------------------------------------------------------------------
// Card state, toggle, filters

function syncCard() {
  const off = !v.options;
  $("watchToggle").disabled = off;
  $("watchToggle").checked = v.enabled && !off;
  $("gamesBody").hidden = off || !v.enabled;
  $("gamesNote").textContent = off ? "· viewer off (dashboard started with --watch 0)"
    : v.enabled ? "· watch the sweep's games, or pick any game to replay" : "· hidden: no replay or live requests are made";
}

$("watchToggle").addEventListener("change", (e) => {
  v.enabled = e.target.checked;
  localStorage.setItem("rx.watch", v.enabled ? "1" : "0");
  if (!v.enabled) stop();
  syncCard();
  if (v.enabled && v.options) { fillFilters(); refreshList(); syncLivePolling(); }
  else syncLivePolling();
});

function setAuto(on) {
  v.auto = on;
  $("autoPlay").checked = on;
}
$("autoPlay").addEventListener("change", (e) => {
  v.auto = e.target.checked;
  if (v.auto) { v.follow = null; autoNext(true); }
});

function fillFilters() {
  const o = v.options;
  const opts = {
    variant: [["", "all variants"], ...o.variants.map((name, i) => [String(i), name])],
    kind: [["", "all stages"], ...o.kinds.map((k) => [k, KIND[k] ?? k])],
    agent: [["", "any agent"], ...o.agents.map((a) => [a, a])],
    reason: [["", "any ending"], ...o.reasons.map((r) => [r, r])],
    order: Object.entries(o.orders),
  };
  for (const [f, list] of Object.entries(opts)) {
    const sel = document.querySelector(`[data-f="${f}"]`);
    const sig = JSON.stringify(list);
    if (sel.dataset.sig === sig) continue;
    sel.dataset.sig = sig;
    sel.innerHTML = list.map(([val, label]) => `<option value="${esc(val)}">${esc(label.length > 60 ? label.slice(0, 59) + "…" : label)}</option>`).join("");
    sel.value = v.filters[f];
    if (sel.value !== v.filters[f]) v.filters[f] = sel.value;
  }
}

document.querySelectorAll("[data-f]").forEach((sel) => sel.addEventListener("change", () => {
  v.filters[sel.dataset.f] = sel.value;
  v.watched.clear();
  refreshList(true);
}));

// ---------------------------------------------------------------------------------------
// Game list and auto-play

async function refreshList(thenAuto = false) {
  if (!v.run) return;
  // One request at a time; a change made meanwhile (e.g. a second filter) runs right after.
  if (v.listBusy) { v.listAgain = { thenAuto: thenAuto || !!v.listAgain?.thenAuto }; return; }
  v.listBusy = true;
  const q = new URLSearchParams({ run: v.run, limit: "60" });
  for (const [k, val] of Object.entries(v.filters)) if (val !== "") q.set(k, val);
  try {
    const res = await fetch(`/api/games?${q}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    v.list = body.games; v.listTotal = body.total; v.listAt = Date.now();
    drawList();
    if (thenAuto || (v.auto && !v.game && !v.loading)) autoNext(thenAuto);
  } catch (e) {
    $("listNote").textContent = "Could not list games: " + e.message;
  } finally {
    v.listBusy = false;
    const again = v.listAgain;
    v.listAgain = null;
    if (again) refreshList(again.thenAuto);
  }
}

/** Auto-play: the first game in the list not yet watched (newest first follows the sweep). */
function autoNext(force = false) {
  if (!v.auto || v.follow !== null || (!force && (v.playing || v.loading))) return;
  const g = v.list.find((x) => !v.watched.has(x.i)) ?? (force ? v.list[0] : null);
  if (g) loadGame(g.i, true);
}

function drawList() {
  const o = v.filters.order;
  const extra = { comeback: ["Winner's low", (g) => pct(g.lowPoint)], swings: ["Lead changes", (g) => g.leadChanges ?? "–"], mopup: ["Mop-up plies", (g) => g.mopUp ?? "–"] }[o];
  const names = v.options?.variants ?? [];
  $("listNote").textContent = `${v.listTotal.toLocaleString()} matching game${v.listTotal === 1 ? "" : "s"}` +
    (v.listTotal > v.list.length ? ` · showing ${v.list.length}` : "") + (v.auto ? " · auto-play on" : "");
  $("gameList").innerHTML = `<thead><tr><th class="num">#</th><th>Variant</th><th>Stage</th><th>Players</th><th>Result</th><th class="num">Plies</th><th>Ending</th>${extra ? `<th class="num">${extra[0]}</th>` : ""}</tr></thead><tbody>` +
    v.list.map((g) => `<tr class="pick${v.game?.i === g.i ? " sel" : ""}${v.watched.has(g.i) && v.game?.i !== g.i ? " watched" : ""}" data-i="${g.i}">` +
      `<td class="num">${g.i}</td><td title="${esc(names[g.variant] ?? "")}">${esc(short(names[g.variant] ?? String(g.variant), 34))}</td>` +
      `<td>${esc(KIND[g.kind] ?? g.kind)}</td><td>${esc(g.agents.join(" vs "))}</td><td>${resultText(g.winner, g.agents.length)}</td>` +
      `<td class="num">${g.plies}</td><td>${esc(g.reason)}</td>${extra ? `<td class="num">${extra[1](g)}</td>` : ""}</tr>`).join("") + "</tbody>";
}
$("gameList").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-i]");
  if (!tr) return;
  setAuto(false);
  v.follow = null;
  loadGame(Number(tr.dataset.i), false);
});

const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const resultText = (w, n) => (w === null ? "draw" : `${seatName(w, n)} wins`);

// ---------------------------------------------------------------------------------------
// Replay

async function loadGame(i, autoplay) {
  stop();
  v.loading = i;
  try {
    const res = await fetch(`/api/game?run=${encodeURIComponent(v.run)}&i=${i}`);
    const body = await res.json();
    if (v.loading !== i) return; // superseded
    if (!res.ok) throw new Error(body.error);
    v.game = body;
    seatCount = body.agents.length;
    v.watched.add(i);
    v.ply = autoplay ? 0 : body.plies;
    v.follow = null;
    drawAll();
    drawList();
    if (autoplay) play();
  } catch (e) {
    $("gameInfo").innerHTML = `<p class="muted">Could not load game ${i}: ${esc(e.message)}</p>`;
  } finally {
    if (v.loading === i) v.loading = null;
  }
}

function play() {
  if (!v.game || v.follow !== null) return;
  if (v.ply >= v.game.plies) v.ply = 0;
  v.playing = true;
  tick();
}
function tick() {
  clearTimeout(v.timer);
  v.timer = setTimeout(() => {
    if (!v.playing || !v.game) return;
    if (v.ply < v.game.plies) { v.ply++; drawPosition(); tick(); return; }
    v.playing = false;
    drawControls();
    if (v.auto) v.timer = setTimeout(() => autoNext(), AUTO_PAUSE_MS);
  }, 1000 / v.speed);
  drawControls();
}
function stop() {
  v.playing = false;
  clearTimeout(v.timer);
  if ($("playBtn")) drawControls();
}
function goto(ply) {
  if (!v.game) return;
  v.ply = Math.max(0, Math.min(v.game.plies, ply));
  drawPosition();
}

$("controls").addEventListener("click", (e) => {
  const act = e.target.closest("button")?.dataset.act;
  if (!act || !v.game) return;
  if (act === "play") { v.playing ? stop() : play(); return; }
  stop();
  if (v.auto && act !== "play") setAuto(false);
  goto({ first: 0, prev: v.ply - 1, next: v.ply + 1, last: v.game.plies }[act]);
});
$("speed").addEventListener("change", (e) => { v.speed = Number(e.target.value); if (v.playing) tick(); });
document.addEventListener("keydown", (e) => {
  if (!v.game || v.follow !== null || !v.enabled || e.target.closest("input, select, textarea")) return;
  const map = { ArrowLeft: v.ply - 1, ArrowRight: v.ply + 1, Home: 0, End: v.game.plies };
  if (e.key === " ") { e.preventDefault(); v.playing ? stop() : play(); return; }
  if (!(e.key in map)) return;
  e.preventDefault();
  stop();
  setAuto(false);
  goto(map[e.key]);
});

// ---------------------------------------------------------------------------------------
// Drawing

function drawAll() {
  drawInfo();
  drawPosition();
  drawLive();
}

function drawInfo() {
  const g = v.game;
  if (v.follow !== null) {
    const lg = v.live.games.find((x) => x.worker === v.follow);
    $("gameInfo").innerHTML = lg
      ? `<h3>${esc(lg.job.variant)}</h3><div class="muted">Live · worker ${lg.worker + 1} · ${esc(KIND[lg.job.kind] ?? lg.job.kind)} · seed ${lg.job.seed}</div>` +
        lg.job.agents.map((a, p) => `<div class="row">${seatDot(p)} ${seatName(p, lg.job.agents.length)}: <b>${esc(a)}</b></div>`).join("")
      : `<p class="muted">Waiting for worker ${v.follow + 1}'s next game…</p>`;
    return;
  }
  if (!g) {
    $("gameInfo").innerHTML = `<p class="muted">${v.run ? "No game yet. Games appear here as the sweep finishes them." : ""}</p>`;
    return;
  }
  const cal = g.calibration;
  const weak = cal.signal !== "none" && !(cal.brier < 0.95 * cal.brierBase);
  $("gameInfo").innerHTML = `<h3>${esc(g.variant.name)}</h3>` +
    `<div class="muted">Game #${g.i} · ${esc(KIND[g.kind] ?? g.kind)} · seed ${g.seed}</div>` +
    g.agents.map((a, p) => `<div class="row">${seatDot(p)} ${seatName(p)}: <b>${esc(a)}</b>${g.winner === p ? " · <b>won</b>" : ""}</div>`).join("") +
    `<div>${g.winner === null ? "Draw" : "Decided"} by <b>${esc(g.reason)}</b> after ${g.plies} plies</div>` +
    (cal.signal === "none" ? `<div class="muted small">No win-probability signal for this game.</div>`
      : `<div class="muted small">Win probability calibrated on ${cal.games} ${esc(KIND[g.kind] ?? g.kind)} games like this one (Brier ${fixed(cal.brier)} vs ${fixed(cal.brierBase)} constant)` +
        (weak ? ` · <b>barely informative here: don't read much into the drama marks</b>` : "") + `</div>`);
}
const fixed = (x) => (Number.isFinite(x) ? x.toFixed(3) : "–");
const seatDot = (p) => `<span class="dot p${p}" style="display:inline-block;width:10px;height:10px;border-radius:50%;border:1px solid var(--disc-edge)"></span>`;

function drawPosition() {
  if (v.follow !== null) { drawLiveFollow(); return; }
  const g = v.game;
  if (!g) {
    $("board").innerHTML = `<div class="empty">${v.run ? "Waiting for a game…" : "No run selected."}</div>`;
    $("wpStrip").innerHTML = ""; $("moveList").innerHTML = ""; $("plyInfo").innerHTML = ""; $("plyLabel").textContent = "";
    drawControls();
    return;
  }
  $("board").innerHTML = boardSvg(g.views[v.ply], 56, true);
  $("plyLabel").textContent = `ply ${v.ply} / ${g.plies}`;
  drawPlyInfo();
  drawMoves(g.moves, g.actors, v.ply);
  drawStrip();
  drawControls();
}

function drawPlyInfo() {
  const g = v.game, k = v.ply;
  if (k === 0) { $("plyInfo").innerHTML = `Start position. ${g.actors.length ? `${seatName(g.actors[0]) ?? "chance"} to move.` : ""}`; return; }
  const a = g.actors[k - 1];
  const who = a < 0 ? "Chance" : `${cap(seatName(a))} (${esc(g.agents[a])})`;
  const sv = g.searchTrace[k - 1], br = g.branching[k - 1], wp = g.winProb[k - 1];
  const ev = g.events;
  const notes = [];
  if (ev.leadChanges.includes(k)) notes.push("▲ lead change");
  if (ev.lowPoint && ev.lowPoint.ply === k) notes.push(`● winner's low point (${pct(ev.lowPoint.p)}${ev.lowPoint.comeback ? ": a comeback" : ""})`);
  if (ev.decidedPly === k) notes.push("┆ decided from here");
  $("plyInfo").innerHTML = `Ply ${k}: ${who} played <b>${esc(g.moves[k - 1])}</b>` +
    (br !== null && br !== undefined ? ` · ${br} legal moves` : "") +
    (sv !== null && sv !== undefined ? ` · its own estimate ${pct(sv)}` : "") +
    (wp !== undefined ? `<br>P(first player wins) ${pct(wp)}` : "") +
    (notes.length ? ` · <b>${notes.join(" · ")}</b>` : "") +
    (k === g.plies ? `<br>Game over: ${g.winner === null ? "draw" : resultText(g.winner)} (${esc(g.reason)})` : "");
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function drawMoves(moves, actors, cur) {
  const ol = $("moveList");
  ol.innerHTML = moves.map((m, i) => {
    const a = actors?.[i];
    const cls = a === undefined ? "" : a < 0 ? "chance" : `p${a}`;
    return `<li data-ply="${i + 1}" class="${i + 1 === cur ? "cur" : ""}"><span class="n">${i + 1}.</span>${cls ? `<span class="dot ${cls}"></span>` : ""}${esc(m)}</li>`;
  }).join("");
  const li = ol.querySelector("li.cur");
  if (li) {
    // Keep the current move visible inside the list without scrolling the page.
    const top = li.offsetTop - ol.offsetTop;
    if (top < ol.scrollTop || top > ol.scrollTop + ol.clientHeight - li.offsetHeight) ol.scrollTop = top - ol.clientHeight / 2;
  } else if (v.follow !== null) ol.scrollTop = ol.scrollHeight;
}
$("moveList").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-ply]");
  if (!li || !v.game || v.follow !== null) return;
  stop(); setAuto(false);
  goto(Number(li.dataset.ply));
});

function drawControls() {
  const live = v.follow !== null, has = !!v.game && !live;
  document.querySelectorAll("#controls button").forEach((b) => { b.disabled = !has; });
  $("speed").disabled = live;
  $("playBtn").textContent = v.playing ? "❚❚" : "▶";
  if (live) $("plyLabel").textContent = "following a live game · click a list row to go back to replays";
}

/** A board as SVG. `cell` = pixels per square; labels add coordinates around it. */
function boardSvg(view, cell, labels) {
  if (!view) return `<div class="empty">No position.</div>`;
  if (view.kind === "text") return `<pre>${esc(view.text)}</pre>`;
  if (view.kind === "track") return trackSvg(view, cell, labels);
  if (view.kind === "zones") return zonesHtml(view, labels);
  if (view.kind !== "grid") return `<div class="empty">This board kind (${esc(view.kind)}) has no drawing yet.</div>`;
  const { width: w, height: h } = view;
  const m = labels ? Math.round(cell * 0.4) : 0;
  const W = w * cell + m, H = h * cell + m;
  const marks = new Map((view.marks ?? []).map((k) => [k.cell, k.kind]));
  const files = view.files ?? Array.from({ length: w }, (_, x) => String.fromCharCode(97 + x));
  const ranks = view.ranks ?? Array.from({ length: h }, (_, y) => String(y + 1));
  let g = "";
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = m + x * cell, py = (h - 1 - y) * cell, idx = y * w + x;
    g += `<rect x="${px}" y="${py}" width="${cell}" height="${cell}" class="${(x + y) % 2 ? "sq-l" : "sq-d"}"/>`;
    if (marks.has(idx)) g += `<rect x="${px}" y="${py}" width="${cell}" height="${cell}" class="sq-mark"/>`;
    const pc = view.cells[idx];
    if (!pc) continue;
    const cx = px + cell / 2, cy = py + cell / 2, r = cell * 0.38, o = pc.owner === 0 ? 0 : 1;
    const name = view.legend?.[pc.glyph] ?? pc.glyph;
    const tipAttr = labels ? ` data-tip="${esc(`<b>${esc(name)}</b> (${seatName(pc.owner)})${pc.royal ? "<br>royal" : ""}<br>${files[x]}${ranks[y]}`)}"` : "";
    g += `<g${tipAttr}><circle cx="${cx}" cy="${cy}" r="${r}" class="disc${o}"/>` +
      (pc.royal ? `<circle cx="${cx}" cy="${cy}" r="${r * 0.8}" class="ring${o}"/>` : "") +
      (labels || cell >= 10 ? `<text x="${cx}" y="${cy + cell * 0.14}" text-anchor="middle" class="glyph${o}" style="font-size:${Math.round(cell * 0.4)}px">${esc(pc.glyph)}</text>` : "") + `</g>`;
  }
  if (labels) {
    for (let x = 0; x < w; x++) g += `<text x="${m + x * cell + cell / 2}" y="${h * cell + m * 0.75}" text-anchor="middle">${esc(files[x])}</text>`;
    for (let y = 0; y < h; y++) g += `<text x="${m * 0.5}" y="${(h - 1 - y) * cell + cell / 2 + 4}" text-anchor="middle">${esc(ranks[y])}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Board position">${g}</svg>`;
}

/**
 * A race track (TrackView) as SVG: cells 1..length snake left-to-right, then right-to-left,
 * in rows of up to 12; the start box sits before cell 1 and the finish box after the last
 * cell. Tokens are owner discs with their count; safe cells are tinted.
 */
function trackSvg(view, cell, labels) {
  const cols = Math.min(12, view.length), rows = Math.ceil(view.length / cols);
  const c = labels ? cell * 0.75 : cell * 1.4;
  const top = labels ? c * 0.9 : 0;
  const W = (cols + 2) * c, H = top + rows * c;
  const safe = new Set(view.safe ?? []);
  const marks = new Map((view.marks ?? []).map((k) => [k.cell, k.kind]));
  const at = (i) => { // cell index 1..length -> top-left corner
    const r = Math.floor((i - 1) / cols), k = (i - 1) % cols;
    return [c * (1 + (r % 2 ? cols - 1 - k : k)), top + r * c];
  };
  const discs = (x, y, size, list) => list.map((t, j) => {
    const n = list.length, cx = x + size * ((j + 1) / (n + 1)), cy = y + size / 2, r = size * (n > 1 ? 0.22 : 0.32);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" class="disc${t.owner ? 1 : 0}"/>` +
      (t.count > 1 && (labels || size >= 10) ? `<text x="${cx}" y="${cy + r * 0.45}" text-anchor="middle" class="glyph${t.owner ? 1 : 0}" style="font-size:${Math.round(r * 1.3)}px">${t.count}</text>` : "");
  }).join("");
  let g = "";
  const box = (x, y, w, h, cls, kind, list, label) => {
    g += `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="3" class="${cls}"/>`;
    if (kind) g += `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="3" class="sq-mark"/>`;
    if (label && labels) g += `<text x="${x + 3}" y="${y + 10}" class="trk-num">${esc(label)}</text>`;
    g += discs(x, y, Math.min(w, h), list);
  };
  const pile = (counts) => counts.map((count, owner) => ({ owner, count })).filter((t) => t.count > 0);
  // Start before cell 1 (row 0, left); finish after the last cell, on whichever side the last row ends.
  box(0, top, c, c, "trk-end", marks.get(0), pile(view.start), "start");
  const lastRow = rows - 1;
  box(lastRow % 2 ? 0 : (cols + 1) * c, top + lastRow * c, c, c, "trk-end", marks.get(view.length + 1), pile(view.finished), "finish");
  for (let i = 1; i <= view.length; i++) {
    const [x, y] = at(i);
    box(x, y, c, c, safe.has(i) ? "trk-safe" : (i % 2 ? "sq-l" : "sq-d"), marks.get(i), view.cells[i - 1] ?? [], String(i));
  }
  if (view.dice && labels) {
    const who = seatName(view.dice.player);
    g += `<text x="0" y="${c * 0.6}" class="trk-dice">${esc(who)} to move · dice ${view.dice.values.map((d) => `<tspan class="die">${d}</tspan>`).join(" ")}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Race track">${g}</svg>`;
}

/** Card zones (ZonesView) as HTML: one row per zone, cards as chips, face-down cards as blanks. */
function zonesHtml(view, labels) {
  const rows = view.zones.map((z) => {
    const marked = new Set(z.marks ?? []);
    const cards = z.cards.map((cd, i) => `<span class="card${cd === null ? " down" : ""}${marked.has(i) ? " mark" : ""}">${cd === null ? "" : esc(cd)}</span>`).join("");
    const tone = z.owner === undefined ? "" : ` style="border-left-color:var(--series-${(z.owner % 4) + 1})"`;
    return `<div class="zone"${tone}><div class="zname">${esc(z.name)}</div><div class="zcards">${cards || '<span class="muted small">empty</span>'}</div></div>`;
  }).join("");
  const info = labels && view.info?.length ? `<div class="zinfo">${view.info.map(esc).join(" · ")}</div>` : "";
  return `<div class="zones${labels ? "" : " small"}">${info}${rows}</div>`;
}

/** Win-probability strip: P(first player wins) per ply, events marked, cursor at the current ply. */
function drawStrip() {
  const g = v.game;
  const wp = g.winProb;
  if (!wp.length) { $("wpStrip").innerHTML = `<div class="empty">No win-probability signal for this game.</div>`; return; }
  const W = 640, H = 130, L = 36, R = 10, T = 14, B = 22;
  const n = Math.max(1, g.plies);
  const x = (p) => L + (p / n) * (W - L - R), y = (p) => T + (1 - p) * (H - T - B);
  let s = "";
  s += `<rect x="${L}" y="${y(0.6)}" width="${W - L - R}" height="${y(0.4) - y(0.6)}" fill="var(--wash)"/>`;
  for (const t of [0, 0.5, 1]) s += `<line class="${t === 0.5 ? "ref" : "grid"}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text>`;
  for (const t of niceTicks(n)) s += `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${t}</text>`;
  const ev = g.events;
  if (ev.decidedPly !== null && g.winner !== null) s += `<line class="ev-decided" x1="${x(ev.decidedPly)}" x2="${x(ev.decidedPly)}" y1="${T}" y2="${H - B}"/>`;
  s += `<path class="wp-line" d="${wp.map((p, i) => `${i ? "L" : "M"}${x(i + 1).toFixed(1)},${y(p).toFixed(1)}`).join(" ")}"/>`;
  for (const p of ev.leadChanges) s += `<path class="ev-lead" d="M${x(p) - 5},${T - 2} L${x(p) + 5},${T - 2} L${x(p)},${T + 6} Z"><title>lead change at ply ${p}</title></path>`;
  if (ev.lowPoint) {
    const p0 = g.winner === 0 ? ev.lowPoint.p : 1 - ev.lowPoint.p;
    s += `<circle class="ev-low" cx="${x(ev.lowPoint.ply)}" cy="${y(p0)}" r="${ev.lowPoint.comeback ? 5.5 : 4}"><title>winner's low point: ${pct(ev.lowPoint.p)} at ply ${ev.lowPoint.ply}</title></circle>`;
  }
  s += `<line class="wp-cursor" x1="${x(v.ply)}" x2="${x(v.ply)}" y1="${T}" y2="${H - B}"/>`;
  s += `<rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" style="cursor:pointer" data-strip="1"/>`;
  $("wpStrip").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Win probability of the first player over the game">${s}</svg>`;
  const svg = $("wpStrip").querySelector("svg");
  svg.querySelector("[data-strip]").addEventListener("click", (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    stop(); setAuto(false);
    goto(Math.round(((px - L) / (W - L - R)) * n));
  });
}
function niceTicks(n) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => n / s <= 8) ?? 1000;
  const out = [];
  for (let t = 0; t <= n; t += step) out.push(t);
  return out;
}

// ---------------------------------------------------------------------------------------
// Games in progress

function syncLivePolling() {
  const want = v.enabled && !!v.options && v.running && v.options.liveEnabled;
  if (want && !v.liveTimer) { pollLive(); v.liveTimer = setInterval(pollLive, LIVE_POLL_MS); }
  if (!want && v.liveTimer) { clearInterval(v.liveTimer); v.liveTimer = null; v.live.games = []; }
  if (!want && v.follow !== null) { v.follow = null; drawAll(); }
  drawLive();
}

async function pollLive() {
  if (!v.run || document.hidden) return;
  try {
    const res = await fetch(`/api/live?run=${encodeURIComponent(v.run)}`);
    if (!res.ok) return;
    v.live = await res.json();
    drawLive();
    if (v.follow !== null) { drawInfo(); drawLiveFollow(); }
  } catch { /* server restarting: next poll */ }
}

function drawLive() {
  const o = v.options;
  $("liveWrap").hidden = !o || !v.enabled;
  if (!o) return;
  let note = "";
  if (!o.liveEnabled) note = "· off for this sweep (it was started with --watch 0)";
  else if (!v.running) note = "· the sweep has finished; replays are below";
  else if (!v.live.games.length) note = "· waiting for the sweep's workers…";
  else note = "· one board per worker; click one to follow it move by move";
  $("liveNote").textContent = note;
  $("liveStrip").hidden = !v.live.games.length;
  $("liveStrip").innerHTML = v.live.games.map((lg) => {
    const view = lg.game.view;
    const cell = view.kind === "grid" ? Math.max(6, Math.floor(104 / Math.max(view.width, view.height))) : 10;
    return `<button class="live-tile${v.follow === lg.worker ? " sel" : ""}" data-w="${lg.worker}" title="${esc(lg.job.variant)}">` +
      boardSvg(view, cell, false) +
      `<div class="cap">${esc(lg.job.agents.join(" vs "))} · ply ${lg.game.ply}</div><div class="cap">${esc(lg.job.variant)}</div></button>`;
  }).join("");
}
$("liveStrip").addEventListener("click", (e) => {
  const b = e.target.closest("[data-w]");
  if (!b) return;
  stop();
  setAuto(false);
  v.follow = Number(b.dataset.w);
  drawAll();
});

function drawLiveFollow() {
  const lg = v.live.games.find((x) => x.worker === v.follow);
  if (lg) seatCount = lg.job.agents.length;
  drawControls();
  $("wpStrip").innerHTML = `<div class="empty">The win-probability strip appears when the game is replayed after it finishes.</div>`;
  if (!lg) {
    $("board").innerHTML = `<div class="empty">Waiting for worker ${v.follow + 1}'s next game…</div>`;
    return;
  }
  $("board").innerHTML = boardSvg(lg.game.view, 56, true);
  const a = lg.game.actor;
  $("plyInfo").innerHTML = `Live: ply ${lg.game.ply}` + (lg.game.moves.length ? ` · last move <b>${esc(lg.game.moves[lg.game.moves.length - 1])}</b>` : "") +
    (a === null ? " · game over" : a < 0 ? " · chance to move" : ` · ${seatName(a)} (${esc(lg.job.agents[a])}) to move`) +
    `<br><span class="muted">Fast games update a few times a second, so some plies are skipped here; the replay shows every one.</span>`;
  drawMoves(lg.game.moves, null, lg.game.moves.length);
}

drawAll();
