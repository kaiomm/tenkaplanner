// TenkaPlanner: Pull planner: banners, pull scenarios, best sets, combined pulls.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Pull planner ----------
// For each pullable character, simulate one more copy: +1 bond (Ⅴ stays Ⅴ = no change), or joining at bond Ⅰ if not
// owned yet. Only teams containing that character are re-scored; then the best team and best 2/3/4-team sets
// (TenkaAssist's rules) are compared with the current ones.
let pullRes = null;

// Current pickup banners straight from TenkaAssist's character data (names -> ids)
function bannerPulls() {
  if (typeof pickUpBanners === "undefined") return [];
  const byName = new Map(chJSON.data.filter(c => c.ok).map(c => [c.name, c.id]));
  const out = [];
  for (const b of pickUpBanners) for (const n of b.list) {
    const id = byName.get(n);
    if (id && !out.some(x => x.id === id)) out.push({ id, banner: b });
  }
  return out;
}
// Banner label in the chosen language, e.g. "Souls · Wish 3 · 12/02 - 01/06"; hover lists the banner's characters
function bannerOf(id) {
  const x = bannerPulls().find(x => x.id === id);
  if (!x) return null;
  const tr = k => { const e = typeof translate !== "undefined" && translate[k]; return state.lang === "ko" || !e ? k : (e[state.lang] || e.en); };
  const b = x.banner;
  const label = [tr((typeof pickUpCurrency !== "undefined" && pickUpCurrency[b.type]) || b.type), b.wish ? `${tr("위시")} ${b.wish}` : "", b.period || ""].filter(Boolean).join(" · ");
  const byName = new Map(chJSON.data.map(c => [c.name, c]));
  const members = b.list.map(n => byName.get(n)).filter(Boolean).map(nameOf).join(", ");
  return { label, members };
}
const pullN = () => (state.pulls && state.pulls.n) || 1;
const pullIds = () => (state.pulls && state.pulls.ids) || bannerPulls().map(x => x.id);

function puPickRender() {
  $("puN").value = String(pullN());
  const ids = pullIds(), custom = !!(state.pulls && state.pulls.ids);
  const opts = chars.filter(c => !ids.includes(c.id)).map(c => `<option value="${esc(nameOf(c))}">${esc(fullNameOf(c))}</option>`).join("");
  $("puPick").innerHTML = `
    <div class="puchips">
      <span class="muted">Pullable (${ids.length}${custom ? ", edited" : ", current banners"}):</span>
      ${ids.map(id => `<span class="puchip"><img class="e${byId.get(id)?.element}" src="${BASE}/images/characters/cs${id}_0_0.webp">${esc(nameOf(byId.get(id)))}
        <span class="muted">${inPool(id) ? roman(bondOf(id)) : "new"}</span><button data-purm="${id}" title="Remove">✕</button></span>`).join("")}
      <input type="text" id="puAdd" list="puAddList" placeholder="Add character…" style="width:150px"><datalist id="puAddList">${opts}</datalist>
      ${ids.length ? `<button class="chip" id="puClear">Clear</button>` : ""}
      ${custom ? `<button class="chip" id="puReset">Use current banners</button>` : ""}
    </div>`;
  $("puAdd").onchange = e => {
    // accept the short name or any full name (English, Japanese, Chinese, Korean)
    const q = e.target.value.trim().toLowerCase();
    const names = c => [nameOf(c), c.name, c.fullname, ...Object.values(fullRec(c.id) || {})].filter(Boolean).map(s => s.toLowerCase());
    const c = chars.find(c => names(c).includes(q)) || (q.length > 2 && chars.filter(c => names(c).some(s => s.includes(q))).length === 1 ? chars.find(c => names(c).some(s => s.includes(q))) : null);
    if (!c) return;
    state.pulls = { ...(state.pulls || {}), ids: [...ids, c.id] }; save(); puPickRender();
  };
  if ($("puClear")) $("puClear").onclick = () => { state.pulls = { ...(state.pulls || {}), ids: [] }; save(); puPickRender(); };
  if ($("puReset")) $("puReset").onclick = () => { state.pulls = { ...(state.pulls || {}), ids: null }; save(); puPickRender(); };
}
const inPool = id => { const s = state.sets[setIdx(state.planner.pool)]; return !!s && s.ids.includes(id); };

// True best set of k teams with no shared character, among all teams (no TenkaAssist threshold, which can hide
// better sets and make a bond increase look like a loss). Branch and bound over teams sorted by damage finds the top
// total without listing every combination.
function bestSet(sorted, k) {
  let best = -1, bestSel = null;
  const sel = [], used = new Set();
  (function rec(start, sum) {
    const need = k - sel.length;
    if (!need) { if (sum > best) { best = sum; bestSel = sel.slice(); } return; }
    for (let i = start; i <= sorted.length - need; i++) {
      const t = sorted[i];
      if (sum + t.dmg * need <= best) return;   // sorted: nothing further down can beat the best
      if (t.ids.some(id => used.has(id))) continue;
      t.ids.forEach(id => used.add(id)); sel.push(t);
      rec(i + 1, sum + t.dmg);
      sel.pop(); t.ids.forEach(id => used.delete(id));
    }
  })(0, 0);
  return bestSel && { sum: best, teams: bestSel };
}
const bestAll = sorted => [1, 2, 3, 4].map(k => bestSet(sorted, k));

// Pulls marked "applied" (combine mode) are treated as already done: their new bonds, and any newly obtained
// character, become the starting point that every other row is simulated on top of and compared with.
const pullApplied = () => ((state.pulls && state.pulls.applied) || []).filter(id => pullIds().includes(id));
const puKey = pool => [poolKey(pool), state.planner.hp, pullN(), pullApplied().join(".")].join("|");

async function puRun() {
  if (plBusy) return;
  const P = state.planner, pool = state.sets[setIdx(P.pool)];
  if (!pool || !pool.ids.length) return toast(`“${P.pool}” is empty`);
  plBusy = true; $("plRun").disabled = true; $("plBar").hidden = false;
  const bar = $("plBar").firstElementChild; bar.style.width = "0";
  const status = s => { $("plStatus").textContent = s; };
  const t0 = performance.now();
  try {
    // 1) current state (reuses the upgrade planner's ranking when it is up to date)
    if (!ranked || rankedKey !== poolKey(pool)) {
      const r = await rankTeams(pool, status, f => { bar.style.width = (f * 50).toFixed(1) + "%"; });
      ranked = r.teams; rankedRaw = r.raw; rankedKey = poolKey(pool); deckState = null;
    }
    const now = ranked.filter(hpOk);
    const nowBest = bestAll(now);

    // 2) applied pulls -> new starting bonds; the first copy of a new character obtains it at bond I, each further copy adds 1 (max V)
    const N = pullN(), data = await loadTeamData(status);
    const owned = new Set(pool.ids), cache = await loadSimCache(), used = {};
    const over = new Map(), applied = [];
    const presses = new Map();
    for (const id of pullApplied()) presses.set(id, (presses.get(id) || 0) + 1);
    for (const [id, count] of presses) {
      const isNew = !owned.has(id), from = isNew ? 0 : bondOf(id), to = Math.min(5, from + N * count);
      over.set(id, to); applied.push({ id, isNew, from, to, count });
    }
    const ownedA = new Set([...owned, ...over.keys()]);
    const bondA = x => over.has(x) ? over.get(x) : bondOf(x);
    const appliedTeams = [];
    if (over.size) for (const d of data) if (d.ids.some(x => over.has(x)) && d.ids.every(x => ownedA.has(x))) appliedTeams.push(scoreTeam(d, bondA, cache, used));

    // 3) one scenario per remaining pullable character, on top of the applied pulls
    const scen = [];
    for (const id of pullIds()) {
      if (over.has(id) && over.get(id) >= 5) continue;   // combined up to V: nothing left to gain
      const isNew = !ownedA.has(id), cur = isNew ? 0 : bondA(id);
      const s = { id, isNew, from: cur, to: Math.min(5, cur + N), teams: [] };
      scen.push(s);
      if (!isNew && cur >= 5) continue;   // maxed: pulling changes nothing
      const owned2 = new Set(ownedA); owned2.add(id);
      const bondFn = x => x === id ? s.to : bondA(x);
      for (const d of data) if (d.ids.includes(id) && d.ids.every(x => owned2.has(x))) s.teams.push(scoreTeam(d, bondFn, cache, used));
    }
    const all = appliedTeams.concat(scen.flatMap(s => s.teams));
    const simulated = await simulateTeams(all, used, status, f => { bar.style.width = (50 + f * 50).toFixed(1) + "%"; }, "teams with the pulled bonds");
    saveSimCache(cache, used);

    // 4) best team / sets: starting point (with applied pulls), then after each further pull
    status("comparing best teams…");
    await new Promise(r => setTimeout(r));
    const base = over.size ? now.filter(t => !t.ids.some(x => over.has(x))).concat(appliedTeams.filter(hpOk)) : now;
    base.sort((a, b) => b.dmg - a.dmg);
    const baseBest = over.size ? bestAll(base) : nowBest;
    for (const s of scen) {
      if (!s.teams.length && !s.isNew && s.from >= 5) { s.best = baseBest; continue; }
      const list = base.filter(t => !t.ids.includes(s.id)).concat(s.teams.filter(hpOk)).sort((a, b) => b.dmg - a.dmg);
      s.best = bestAll(list);
    }
    pullRes = { key: puKey(pool), n: N, nowBest, baseBest, applied, scen };
    status(`done in ${((performance.now() - t0) / 1000).toFixed(1)}s` + (simulated ? ` · ${simulated.toLocaleString()} teams simulated` : ""));
    puRender();
  } catch (e) {
    console.error(e); status("failed: " + e.message);
  } finally {
    plBusy = false; $("plRun").disabled = false; $("plBar").hidden = true;
  }
}

function puRender() {
  const out = $("puOut");
  if (!pullRes) { out.innerHTML = `<p class="muted">Press Run to simulate ${pullN() === 1 ? "one pull" : pullN() + " pulls"} of each character above.</p>`; return; }
  const P = state.planner, pool = state.sets[setIdx(P.pool)];
  const sortK = (state.pulls && state.pulls.sortK) || 4;
  const stale = !pool || pullRes.key !== puKey(pool);
  const combine = true;
  const B = pullRes.baseBest, NOW = pullRes.nowBest;
  const gain = (s, k) => (s.best[k - 1]?.sum || 0) - (B[k - 1]?.sum || 0);
  const rows = pullRes.scen.slice().sort((a, b) => gain(b, sortK) - gain(a, sortK) || gain(b, 1) - gain(a, 1));
  const pct = (g, b) => b ? `<span class="pct">${(g / b * 100).toFixed(1)}%</span>` : "";
  const cell = (s, k) => {
    const g = gain(s, k);
    return g > 0 ? `<span class="gain">+${fmtDmg(g)}</span>${pct(g, B[k - 1]?.sum)}` : `<span class="zero">${g < 0 ? "−" + fmtDmg(-g) : "—"}</span>`;
  };
  const appliedIds = new Set(pullRes.applied.map(a => a.id));
  const teamOf = (set, hl) => set.teams.slice().sort((a, b) => b.dmg - a.dmg).map(t =>
    `<div class="team">${t.ids.map(id => plMini(id, { need: hl(id) })).join("")}<span class="dmg">${fmtDmg(t.dmg)}</span></div>`).join("");
  // one block per configuration: new total and gain vs the reference, then its teams
  const configOf = (set, ref, k, hl) => {
    const title = k === 1 ? "Best team" : `Best ${k} teams`;
    if (!set) return `<div class="puset"><div class="puset-h">${title}</div><span class="muted">none possible</span></div>`;
    const g = set.sum - (ref?.sum || 0);
    return `<div class="puset ${g > 0 ? "up" : ""}"><div class="puset-h">${title} · ${fmtDmg(set.sum)}
      ${g > 0 ? `<span class="gain">+${fmtDmg(g)}</span>` : `<span class="zero">unchanged</span>`}</div>
      <div class="grp">${teamOf(set, hl)}</div></div>`;
  };
  const bondTxt = s => s.isNew ? `new → ${roman(s.to)}` : s.from >= 5 ? "Ⅴ (maxed)" : `${roman(s.from)} → ${roman(s.to)}`;
  const th = (k, label) => `<th data-pusort="${k}" class="${sortK === k ? "on" : ""}">${label}${sortK === k ? " ▾" : ""}</th>`;
  const totals = sets => `team ${fmtDmg(sets[0]?.sum || 0)} · 2 teams ${fmtDmg(sets[1]?.sum || 0)} · 3 teams ${fmtDmg(sets[2]?.sum || 0)} · 4 teams ${fmtDmg(sets[3]?.sum || 0)}`;

  const appliedBox = combine && pullRes.applied.length ? `
    <div class="puapplied">
      <div class="row"><b>Combined pulls</b>
        ${pullRes.applied.map(a => `<span class="puchip"><img class="e${byId.get(a.id)?.element}" src="${BASE}/images/characters/cs${a.id}_0_0.webp">${esc(nameOf(byId.get(a.id)))}
          <span class="muted">${bondTxt(a)}${a.count > 1 ? ` (×${a.count})` : ""}</span><button data-puunapply="${a.id}" title="Undo one">✕</button></span>`).join("")}
        <button class="chip" id="puClearApplied">Clear</button></div>
      <p class="muted" style="margin:6px 0 0">Together vs now: ${[1, 2, 3, 4].map(k => {
        const g = (B[k - 1]?.sum || 0) - (NOW[k - 1]?.sum || 0);
        return `${k === 1 ? "best team" : k + " teams"} ${fmtDmg(B[k - 1]?.sum || 0)} ${g > 0 ? `<span class="gain">+${fmtDmg(g)}</span>${pct(g, NOW[k - 1]?.sum)}` : "(unchanged)"}`;
      }).join(" · ")} <a href="#" id="puShowApplied">show teams</a></p>
      <div class="pusets" id="puAppliedSets" hidden>${[1, 2, 3, 4].map(k => configOf(B[k - 1], NOW[k - 1], k, id => appliedIds.has(id))).join("")}</div>
    </div>` : "";

  out.innerHTML = `
    ${stale ? `<p style="color:var(--accent)">Bonds, members of “${esc(P.pool)}”, the leader HP filter, the number of pulls or the combined pulls changed — press Run to update.</p>` : ""}
    ${appliedBox}
    <p class="muted" style="margin:8px 0">Damage gain from ${pullRes.n === 1 ? "one more copy" : pullRes.n + " more copies"} of each character, compared with
      ${pullRes.applied.length ? "your best after the combined pulls" : "your current best"} (${totals(B)}).
      Click a column to sort; click a row to see the new best sets; <b>+</b> (combine) treats that pull as done and recalculates the rest on top of it.</p>
    <table class="putable">
      <tr>${combine ? "<th></th>" : ""}<th class="l">Character</th><th class="l">Bond</th><th class="l">Banner</th>${th(1, "Best team")}${th(2, "2 teams")}${th(3, "3 teams")}${th(4, "4 teams")}</tr>
      ${rows.map(s => `
        <tr data-purow="${s.id}" style="cursor:pointer">
          ${combine ? `<td class="l"><button class="puadd" data-puapply="${s.id}" ${!s.isNew && s.from >= 5 ? "disabled" : ""} title="Combine: treat this pull as done and recalculate the rest on top of it" aria-label="Combine">+</button></td>` : ""}
          <td class="l"><span class="who" style="display:inline-flex;gap:8px;align-items:center">${plMini(s.id)}<b>${esc(nameOf(byId.get(s.id)))}</b></span></td>
          <td class="l">${bondTxt(s)}</td>
          ${(b => b ? `<td class="l muted" title="${esc(b.members)}">${esc(b.label)}</td>` : `<td class="l muted">—</td>`)(bannerOf(s.id))}
          ${[1, 2, 3, 4].map(k => `<td>${cell(s, k)}</td>`).join("")}
        </tr>
        <tr data-pudetail="${s.id}" hidden><td colspan="${combine ? 8 : 7}" class="l"><div class="pusets">${[1, 2, 3, 4].map(k => configOf(s.best[k - 1], B[k - 1], k, id => id === s.id)).join("")}</div></td></tr>`).join("")}
    </table>`;
  if ($("puClearApplied")) $("puClearApplied").onclick = () => { state.pulls = { ...state.pulls, applied: [] }; save(); puRun(); };
  if ($("puShowApplied")) $("puShowApplied").onclick = e => { e.preventDefault(); const d = $("puAppliedSets"); d.hidden = !d.hidden; };
}

document.addEventListener("click", e => {
  const rm = e.target.closest("[data-purm]");
  if (rm) { state.pulls = { ...(state.pulls || {}), ids: pullIds().filter(x => x !== +rm.dataset.purm) }; save(); puPickRender(); return; }
  const th = e.target.closest("[data-pusort]");
  if (th) { state.pulls = { ...(state.pulls || {}), sortK: +th.dataset.pusort }; save(); puRender(); return; }
  const ap = e.target.closest("[data-puapply]");
  if (ap) {
    state.pulls = { ...state.pulls, applied: [...pullApplied(), +ap.dataset.puapply] };
    save(); puRun(); return;
  }
  const un = e.target.closest("[data-puunapply]");
  if (un) {
    const list = pullApplied(), i = list.lastIndexOf(+un.dataset.puunapply);
    if (i >= 0) list.splice(i, 1);
    state.pulls = { ...state.pulls, applied: list };
    save(); puRun(); return;
  }
  const row = e.target.closest("[data-purow]");
  if (row) { const d = document.querySelector(`[data-pudetail="${row.dataset.purow}"]`); if (d) d.hidden = !d.hidden; }
});
