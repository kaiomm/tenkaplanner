// TenkaPlanner: Upgrade planner: team data, damage simulation (workers), single and multi-team search.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Upgrade planner ----------
// Does what you'd do by hand on TenkaAssist: rank every registered team you can build from the "pool" set by its
// 13-turn damage with your bonds, then scroll down the ranking and list, in order of first appearance, the characters
// that are not yet in the "target" set. Uses TenkaAssist's own team data and damage simulator, with its default
// search settings (no boss element, hit-all on, no ELV, no extra options; leader HP filter selectable).
const TEAM_DATA = "https://raw.githubusercontent.com/inittt/tenkaassist_data/main/data/data.json";
const SIM_SCRIPTS = [`${BASE}/js/characterJson.js`, `${BASE}/simulator/calculator.v3.js`, `${BASE}/make/autocalc.v3.js`, `${BASE}/js/header.js`];
const SIM_STORE = "tkfm-sim-v1";         // cached damage per "teamId|updatedAt|bonds"
const PL_SHOW = 15;                       // candidates listed
let teamData = null;                      // decompressed TenkaAssist team list
let teamVer = "", teamChecked = 0;        // fingerprint of that list, and when GitHub was last asked about it
const TEAM_STORE = "tkfm-teams-v1";       // Cache Storage name for the saved list + localStorage key for {checked, ver}
let ranked = null;                        // [{d, ids, bonds, dmg}] sorted best first, for the last run
let rankedRaw = null;                     // same teams in TenkaAssist's processing order
let deckState = null;                     // multi-team search state (threshold, combinations)
let rankedKey = "";                       // pool members + bonds the ranking was computed for
let plBusy = false;

const fmtDmg = v => v >= 9.995e8 ? (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? (v / 1e6).toFixed(0) + "M" : String(Math.round(v));
const setIdx = name => state.sets.findIndex(s => s.name === name);
const plSetsDefault = () => {
  const find = n => (state.sets.find(s => s.name.trim().toLowerCase() === n) || {}).name;
  return { pool: find("obtained") || state.sets[0].name, target: find("max lvl") || (state.sets[1] || state.sets[0]).name, hp: 30 };
};
// includes the team list version, so results from an older list count as out of date
const poolKey = pool => teamVer + "#" + sortedIds(pool.ids).map(id => id + ":" + bondOf(id)).join(",");

function plUI() {
  state.planner = { ...plSetsDefault(), ...(state.planner || {}) };
  for (const k of ["pool", "target"]) if (setIdx(state.planner[k]) < 0) state.planner[k] = plSetsDefault()[k];
  const opts = sel => state.sets.map(s => `<option ${s.name === sel ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  $("plPool").innerHTML = opts(state.planner.pool);
  $("plTarget").innerHTML = opts(state.planner.target);
  $("plHp").value = String(state.planner.hp);
  $("plDecks").value = String(state.planner.decks || 1);
}

// The team list is saved in the browser between visits. TenkaAssist publishes a new one at 0, 6, 12 and 18h Korean
// time (03, 09, 15, 21 UTC), and GitHub caches the file for up to 5 minutes, so GitHub is only asked again once
// such a time (+10 min) has passed since the last check. Even then the browser revalidates the file, so an unchanged
// list is not downloaded again, and a fingerprint tells whether it really changed.
function lastTeamUpdate(now = Date.now()) {
  const slot = 6 * 3600e3, offset = 3 * 3600e3 + 10 * 60e3;
  return Math.floor((now - offset) / slot) * slot + offset;
}
async function teamFingerprint(buf) {
  if (self.crypto && crypto.subtle) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    return [...h.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  const u = new Uint8Array(buf); let x = u.length;
  for (let i = 0; i < u.length; i += 997) x = (x * 31 + u[i]) >>> 0;
  return "n" + x.toString(16);
}
async function parseTeams(buf) {
  const text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return JSON.parse(text).map(d => ({ ...d, ids: d.compstr.split(" ").map(Number) }));
}
async function loadTeamData(status) {
  const due = lastTeamUpdate();
  if (teamData && teamChecked >= due) return teamData;
  let meta = {};
  try { meta = JSON.parse(localStorage.getItem(TEAM_STORE)) || {}; } catch { /* none saved */ }
  const cache = self.caches ? await caches.open(TEAM_STORE).catch(() => null) : null;
  const saved = async () => { const r = cache && await cache.match(TEAM_DATA); return r ? r.arrayBuffer() : null; };
  // saved copy already checked since the last update time: use it without asking GitHub
  if (!teamData && meta.ver && meta.checked >= due) {
    const buf = await saved();
    if (buf) {
      status("loading saved team list…");
      teamData = await parseTeams(buf); teamVer = meta.ver; teamChecked = meta.checked;
      return teamData;
    }
  }
  status(teamData || meta.ver ? "checking for a new TenkaAssist team list…" : "downloading TenkaAssist team list (~6 MB)…");
  let buf;
  try {
    const res = await fetch(TEAM_DATA, { cache: "no-cache" });
    if (!res.ok) throw new Error("team list download failed (" + res.status + ")");
    buf = await res.arrayBuffer();
  } catch (e) {
    // offline or blocked: keep using what there is, and try again next time
    if (teamData) return teamData;
    const old = await saved();
    if (!old) throw e;
    teamData = await parseTeams(old); teamVer = meta.ver || "saved";
    return teamData;
  }
  const ver = await teamFingerprint(buf), now = Date.now();
  if (!teamData || ver !== teamVer) {   // new list, or first load in this page
    teamData = await parseTeams(buf); teamVer = ver;
    if (cache && ver !== meta.ver) await cache.put(TEAM_DATA, new Response(buf)).catch(() => { /* storage full */ });
  }
  teamChecked = now;
  try { localStorage.setItem(TEAM_STORE, JSON.stringify({ checked: now, ver })); } catch { /* storage full */ }
  return teamData;
}

// Simulation workers: TenkaAssist's calculator scripts run unmodified inside each worker (own globals, no DOM).
const WORKER_SRC = `
  self.document = { addEventListener() {} }; self.window = self; self.alert = () => {};
  self.localStorage = { getItem() { return null; }, setItem() {} };
  onmessage = e => {
    const m = e.data;
    try {
      if (m.type === "init") { importScripts(...m.scripts); hitAll = true; postMessage({ type: "ready" }); return; }
      const out = [];
      for (const [k, ids, desc, bonds] of m.batch) out.push([k, autoCalc(ids, desc, bonds, -1)]);
      postMessage({ type: "done", out });
    } catch (err) { postMessage({ type: "error", message: String(err && err.stack || err) }); }
  };`;

function simulateInWorkers(jobs, onProgress) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    const n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1, Math.ceil(jobs.length / 40)));
    const results = new Map(), workers = [];
    let next = 0, done = 0, failed = false;
    const finish = err => {
      workers.forEach(w => w.terminate()); URL.revokeObjectURL(url);
      err ? reject(err) : resolve(results);
    };
    const send = w => { if (next < jobs.length) { const b = jobs.slice(next, next + 40); next += b.length; w.postMessage({ type: "job", batch: b }); } };
    for (let i = 0; i < n; i++) {
      const w = new Worker(url);
      workers.push(w);
      w.onerror = e => { e.preventDefault(); if (!failed) { failed = true; finish(new Error(e.message || "worker error")); } };
      w.onmessage = e => {
        const m = e.data;
        if (failed) return;
        if (m.type === "error") { failed = true; return finish(new Error(m.message)); }
        if (m.type === "ready") { send(w); send(w); return; }
        for (const [k, v] of m.out) results.set(k, v);
        done += m.out.length; onProgress(done);
        if (done >= jobs.length) finish(); else send(w);
      };
      w.postMessage({ type: "init", scripts: SIM_SCRIPTS });
    }
  });
}

// Fallback when workers can't start: load the same scripts into this page and simulate in small chunks.
async function simulateHere(jobs, onProgress) {
  if (typeof autoCalc === "undefined") {
    for (const src of SIM_SCRIPTS.slice(1)) await new Promise((ok, bad) => {
      const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => bad(new Error("couldn't load " + src));
      document.head.appendChild(s);
    });
    hitAll = true;
  }
  const results = new Map();
  for (let i = 0; i < jobs.length; i++) {
    const [k, ids, desc, bonds] = jobs[i];
    results.set(k, autoCalc(ids, desc, bonds, -1));
    if (i % 25 === 24) { onProgress(i + 1); await new Promise(r => setTimeout(r)); }
  }
  return results;
}

// Damage cache shared by both planners: "teamId|updatedAt|bonds" -> damage.
// Saved damage only counts for the calculator it came from: a fingerprint of TenkaAssist's calculator scripts is kept
// with it, and when TenkaAssist changes them, everything is simulated again once.
const SIM_VER_STORE = "tkfm-sim-ver";
let simVer = "";
async function simVersion() {
  try {
    const bufs = await Promise.all(SIM_SCRIPTS.map(async u => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(u + " " + r.status);
      return r.arrayBuffer();
    }));
    const all = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
    let o = 0;
    for (const b of bufs) { all.set(new Uint8Array(b), o); o += b.byteLength; }
    simVer = await teamFingerprint(all.buffer);
  } catch (e) { console.warn("Couldn't check TenkaAssist's calculator version:", e); }   // keep the last known one
  return simVer || localStorage.getItem(SIM_VER_STORE) || "";
}
async function loadSimCache() {
  const ver = await simVersion();
  if (ver !== localStorage.getItem(SIM_VER_STORE)) return {};   // calculator changed (or nothing saved yet)
  try { return JSON.parse(localStorage.getItem(SIM_STORE)) || {}; } catch { return {}; }
}
function saveSimCache(cache, used) {
  // keep everything used recently; drop the rest once the cache gets large
  let out = { ...cache, ...used };
  if (Object.keys(out).length > 80000) out = used;
  try {
    localStorage.setItem(SIM_STORE, JSON.stringify(out));
    if (simVer) localStorage.setItem(SIM_VER_STORE, simVer);
  } catch { /* storage full: skip caching */ }
}

// Score one registered team with the given bonds, using TenkaAssist's rule (all-5 / all-1 teams use stored damage).
// Returns the team; if it needs simulating, t.key is set and t.dmg is left for the caller to fill in.
function scoreTeam(d, bondFn, cache, used) {
  const bonds = d.ids.map(bondFn);
  const t = { d, ids: d.ids, bonds, dmg: 0 };
  if (bonds.every(b => b === 5) && d.dmg5 > 0) t.dmg = d.dmg5;
  else if (bonds.every(b => b === 1) && d.dmg1 > 0) t.dmg = d.dmg1;
  else if (!d.description || d.description.length < 10) t.dmg = 0;
  else {
    t.key = `${d.id}|${d.update_at}|${bonds.join("")}`;
    if (t.key in cache) { t.dmg = cache[t.key]; used[t.key] = t.dmg; t.key = null; }
  }
  return t;
}

// Simulate every team still missing a damage value (deduplicated by key), in workers when possible.
async function simulateTeams(teams, used, status, progress, what) {
  const byKey = new Map();
  for (const t of teams) if (t.key) (byKey.get(t.key) || byKey.set(t.key, []).get(t.key)).push(t);
  const keys = [...byKey.keys()];
  if (!keys.length) return 0;
  const jobs = keys.map((k, i) => { const t = byKey.get(k)[0]; return [i, t.ids, t.d.description, t.bonds]; });
  status(`simulating ${jobs.length.toLocaleString()} ${what}…`);
  const onProgress = done => progress(done / jobs.length);
  let res;
  try { res = await simulateInWorkers(jobs, onProgress); }
  catch (e) { console.warn("Workers unavailable, simulating on the page instead:", e); res = await simulateHere(jobs, onProgress); }
  for (const [i, v] of res) { used[keys[i]] = v; for (const t of byKey.get(keys[i])) { t.dmg = v; t.key = null; } }
  return jobs.length;
}

async function rankTeams(pool, status, progress) {
  const data = await loadTeamData(status);
  const owned = new Set(pool.ids);
  const cache = await loadSimCache(), used = {}, teams = [];
  for (let i = data.length - 1; i >= 0; i--) {   // TenkaAssist walks its list from the end
    const d = data[i];
    if (d.ids.every(id => owned.has(id))) teams.push(scoreTeam(d, bondOf, cache, used));
  }
  const simulated = await simulateTeams(teams, used, status, progress, "teams with your bonds");
  saveSimCache(cache, used);
  const raw = teams.slice();   // TenkaAssist's processing order, used by its multi-team search
  teams.sort((a, b) => b.dmg - a.dmg);
  return { teams, raw, simulated };
}

function plMini(id, opts = {}) {
  const c = byId.get(id) || { id, element: -1 };
  return `<div class="mini e${c.element} ${opts.need ? "need" : ""} ${opts.big ? "big" : ""}" title="${esc(nameOf(c))}">
    <img loading="lazy" src="${BASE}/images/characters/cs${id}_0_0.webp" onerror="this.src='${BASE}/images/default.jpg'">
    ${opts.nob ? "" : `<span class="b">${roman(bondOf(id))}</span>`}</div>`;
}

// ---- Multi-team search, reproducing TenkaAssist's "2/3/4 teams" mode ----
// It only combines teams scoring at least a threshold (starting at the best team's damage rounded down to a whole
// billion, lowered 1B at a time until combinations exist), lists every set of k teams with no shared character,
// and sorts them by total damage. Its "−1B" button lowers the threshold once more and recomputes.
const COMBO_CAP = 2000000;   // safety limit on combinations kept in memory
const hpOk = t => (byId.get(t.ids[0])?.hpUp || 0) >= state.planner.hp;

function enumerateCombos(list, k) {
  const out = [], used = new Set(), sel = [];
  let overflow = false;
  (function rec(start) {
    if (sel.length === k) { out.push({ teams: sel.slice(), sum: sel.reduce((s, t) => s + t.dmg, 0) }); overflow = out.length >= COMBO_CAP; return; }
    for (let i = start; i < list.length && !overflow; i++) {
      const t = list[i];
      if (t.ids.some(id => used.has(id))) continue;
      t.ids.forEach(id => used.add(id)); sel.push(t);
      rec(i + 1);
      sel.pop(); t.ids.forEach(id => used.delete(id));
    }
  })(0);
  out.sort((a, b) => b.sum - a.sum);
  return { combos: out, overflow };
}

// One step of TenkaAssist's makeBlock(): lower the threshold until there is at least one combination (or none can exist).
function deckStep(ds) {
  const base = rankedRaw.filter(hpOk);
  while (ds.curCalc >= 0) {
    const list = base.filter(t => t.dmg >= ds.curCalc * 1e9);
    ds.upTo = ds.curCalc; ds.curCalc--;
    if (list.length < ds.k) continue;
    const r = enumerateCombos(list, ds.k);
    ds.combos = r.combos; ds.overflow = r.overflow;
    if (r.combos.length || ds.curCalc <= 0) return;
  }
  ds.combos = ds.combos || [];
}

function getDecks(lowerMore) {
  const P = state.planner, key = [P.decks, P.hp, P.target, rankedKey].join("|");
  if (!deckState || deckState.key !== key) {
    const best = rankedRaw.filter(hpOk).reduce((m, t) => Math.max(m, t.dmg), 0);
    deckState = { key, k: P.decks, curCalc: Math.floor(best / 1e9), combos: null, upTo: null, autoLowered: 0 };
    deckStep(deckState);
  } else if (lowerMore && deckState.curCalc >= 0 && !deckState.overflow) deckStep(deckState);
  return deckState;
}

// Walk the ranking (single teams, or combinations of teams) and collect characters not yet in the target set.
function collectCandidates(groups, target) {
  const seen = new Set(), rows = [];
  groups.some((g, r) => {
    for (const t of g.teams) for (const id of t.ids) if (!target.has(id) && !seen.has(id)) { seen.add(id); rows.push({ id, rank: r + 1, g }); }
    return rows.length >= PL_SHOW;
  });
  return rows;
}

function plRender() {
  const out = $("plOut");
  if (!ranked) { out.innerHTML = ""; return; }
  const P = state.planner, ti = setIdx(P.target), pi = setIdx(P.pool);
  if (ti < 0 || pi < 0) { out.innerHTML = ""; return; }
  const target = new Set(state.sets[ti].ids);
  const k = P.decks || 1;
  const stale = rankedKey !== poolKey(state.sets[pi]);
  const teams = ranked.filter(hpOk);

  let groups, rows, ds = null;
  if (k === 1) {
    groups = teams.map(t => ({ teams: [t], sum: t.dmg }));
    rows = collectCandidates(groups, target);
  } else {
    ds = getDecks(false);
    rows = collectCandidates(ds.combos, target);
    // nothing new in this list: keep lowering, as you'd keep pressing −1B
    while (!rows.length && ds.curCalc >= 0 && !ds.overflow) { getDecks(true); ds.autoLowered++; rows = collectCandidates(ds.combos, target); }
    groups = ds.combos;   // teams inside a set are sorted by damage only when drawn (there can be millions of sets)
  }

  const teamLink = t => `${BASE}/comp/?id=${t.d.id}&bond=${t.bonds}`;
  const teamHtml = t => `<div class="team">${t.ids.map(id => plMini(id, { need: !target.has(id) })).join("")}<span class="dmg">${fmtDmg(t.dmg)}</span> <a href="${teamLink(t)}" target="_blank">↗</a></div>`;
  const groupHtml = g => `<div class="grp">${g.teams.slice().sort((a, b) => b.dmg - a.dmg).map(teamHtml).join("")}${k > 1 ? `<div class="sum">Total ${fmtDmg(g.sum)}</div>` : ""}</div>`;
  const what = k === 1 ? "team" : `${k}-team set`;
  const deckInfo = ds ? `<p class="muted" style="margin:4px 0">
      ${ds.combos.length.toLocaleString()} sets of ${k} teams using teams of at least ${ds.upTo}B
      ${ds.autoLowered ? ` (lowered ${ds.autoLowered}B automatically to find someone new)` : ""}
      ${ds.overflow ? ` · stopped at ${COMBO_CAP.toLocaleString()} combinations` : ""}
      ${ds.curCalc >= 0 && !ds.overflow ? ` <button id="plLower" style="font-size:11px;padding:1px 8px">−1B</button>` : ""}</p>` : "";
  const best = groups[0];
  out.innerHTML = `
    ${stale ? `<p style="color:var(--accent)">Bonds or members of “${esc(P.pool)}” changed since this ranking — press Run to update it.</p>` : ""}
    <p class="muted" style="margin:8px 0">${teams.length.toLocaleString()} teams from “${esc(P.pool)}” (leader HP ≥ ${P.hp}). Characters not in “${esc(P.target)}” are outlined.</p>
    ${deckInfo}
    ${best ? `<div class="plrow"><span class="n">#1</span><span class="who"><b>Best ${what}</b></span>${groupHtml(best)}<span></span></div>` : `<p class="muted">No ${what}s found.</p>`}
    <h4 style="margin:12px 0 4px">Next to upgrade into “${esc(P.target)}”</h4>
    ${rows.length ? rows.map((r, i) => `
      <div class="plrow">
        <span class="n">${i + 1}.</span>
        <span class="who">${plMini(r.id, { big: true })}<span><b>${esc(nameOf(byId.get(r.id)))}</b><br>
          <span class="meta">first in ${what} #${r.rank}</span><br>
          <button data-pldone="${r.id}" style="font-size:11px;padding:1px 6px;margin-top:2px">+ ${esc(P.target)}</button></span></span>
        ${groupHtml(r.g)}
        <span></span>
      </div>`).join("") : `<p class="muted">Every character in these ${what}s is already in “${esc(P.target)}”.</p>`}`;
  const lower = $("plLower");
  if (lower) lower.onclick = () => { getDecks(true); plRender(); };
}

async function plRun() {
  if (plBusy) return;
  const P = state.planner, pool = state.sets[setIdx(P.pool)];
  if (!pool || !pool.ids.length) return toast(`“${P.pool}” is empty`);
  plBusy = true; $("plRun").disabled = true; $("plBar").hidden = false;
  const bar = $("plBar").firstElementChild; bar.style.width = "0";
  const status = s => { $("plStatus").textContent = s; };
  const t0 = performance.now();
  try {
    const { teams, raw, simulated } = await rankTeams(pool, status, f => { bar.style.width = (f * 100).toFixed(1) + "%"; });
    ranked = teams; rankedRaw = raw; rankedKey = poolKey(pool); deckState = null;
    status(`done in ${((performance.now() - t0) / 1000).toFixed(1)}s` + (simulated ? ` · ${simulated.toLocaleString()} teams simulated` : " · all from cache"));
    plRender();
  } catch (e) {
    console.error(e); status("failed: " + e.message);
  } finally {
    plBusy = false; $("plRun").disabled = false; $("plBar").hidden = true;
  }
}
