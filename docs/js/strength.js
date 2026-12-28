// TenkaPlanner: Character strength view.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---- Character strength ----
// Ranks characters from the damage stored with every registered team (no simulation needed). Unlike TenkaAssist's
// Stats tab, which counts appearances in the all-time top 20% and so favours characters that have been out longest
// or fit many teams, each measure here is about damage, and the share is only taken over teams registered since
// the character came out.
let strRes = null, strKey = "", strStatus = null;   // strStatus: values for the "st.strDone" line, shown in the current language
const STR_DEF = { basis: "5", elv: false, pos: "any", show: "all", q: "", sortK: "top10" };
const strOpt = () => ({ ...STR_DEF, ...(state.strength || {}) });
const setStr = patch => { state.strength = { ...strOpt(), ...patch }; save(); };
const parseDay = s => { const m = /^(\d\d)\/(\d\d)\/(\d\d)/.exec(s || ""); return m ? Date.UTC(2000 + +m[1], m[2] - 1, +m[3]) : 0; };
const ownedAny = id => state.sets.some(s => s.ids.includes(id));
// ELV: TenkaAssist also stores each team's damage with its saved ELV setup (bond V only), so ELV implies bond V.
const strKeyNow = () => { const o = strOpt(); return [teamVer, o.elv ? "elv" : o.basis, o.pos, state.planner.hp].join("|"); };

async function strCompute() {
  const status = (...p) => txSet($("plStatus"), ...p);
  const data = await loadTeamData(status);   // no network unless a TenkaAssist update time has passed
  const o = strOpt(), hp = state.planner.hp, key = strKeyNow();
  if (strRes && strKey === key) { status("st.strDone", strStatus); return; }
  status("st.ranking");
  await new Promise(r => setTimeout(r));
  const t0 = performance.now();
  const slots = o.pos === "leader" ? [0] : o.pos === "member" ? [1, 2, 3, 4] : [0, 1, 2, 3, 4];
  const isReal = id => byId.has(id) && Math.floor(id / 10000) !== 9;   // 9xxxx = "any character" placeholders
  // release = day of the first team registered with the character (any team, any damage)
  const first = new Map(), teams = [];
  for (const d of data) {
    if (d.day === undefined) d.day = parseDay(d.create_at);
    for (const id of d.ids) if (!first.has(id) || d.day < first.get(id)) first.set(id, d.day);
    const dmg = o.elv ? d.dmgElv : o.basis === "1" ? d.dmg1 : d.dmg5;   // teams without that damage are left out
    if (dmg > 0 && (byId.get(d.ids[0])?.hpUp || 0) >= hp) teams.push({ d, dmg });
  }
  // For each release day: the damage a team registered since then needs to be in that period's top 20%.
  teams.sort((a, b) => a.d.day - b.d.day);
  const cut = new Map();
  for (const day of new Set(first.values())) {
    let lo = 0, hi = teams.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (teams[m].d.day < day) lo = m + 1; else hi = m; }
    const arr = new Float64Array(teams.length - lo);
    for (let i = lo; i < teams.length; i++) arr[i - lo] = teams[i].dmg;
    arr.sort();
    const n = Math.ceil(arr.length * 0.2);
    cut.set(day, { dmg: arr.length ? arr[arr.length - n] : Infinity, n, window: arr.length });
  }
  const per = new Map();
  for (const tm of teams) {
    const setKey = tm.d.ids.slice().sort().join(" ");
    for (const s of slots) {
      const id = tm.d.ids[s];
      if (!isReal(id)) continue;
      let p = per.get(id);
      if (!p) per.set(id, p = { id, n: 0, top: 0, sets: new Map() });
      p.n++;
      const prev = p.sets.get(setKey);
      if (!prev || tm.dmg > prev.dmg) p.sets.set(setKey, tm);   // same five members: keep the best version only
      const c = cut.get(first.get(id));
      if (tm.d.day >= first.get(id) && tm.dmg >= c.dmg) p.top++;
    }
  }
  const rows = [];
  for (const p of per.values()) {
    const best = [...p.sets.values()].sort((a, b) => b.dmg - a.dmg), top10 = best.slice(0, 10);
    const c = cut.get(first.get(p.id));
    rows.push({ id: p.id, n: p.n, distinct: best.length, best: best[0].dmg, top10: top10.reduce((s, t) => s + t.dmg, 0) / top10.length,
      top10n: top10.length, share: c.n ? p.top / c.n : 0, window: c.window, since: first.get(p.id), teams: best.slice(0, 5) });
  }
  for (const k of ["best", "top10", "share", "n"]) rows.slice().sort((a, b) => b[k] - a[k]).forEach((r, i) => { (r.rank ||= {})[k] = i + 1; });
  strRes = rows; strKey = key;
  strStatus = { n: rows.length, t: teams.length.toLocaleString(), s: ((performance.now() - t0) / 1000).toFixed(1) };
  status("st.strDone", strStatus);
}

async function strRun() {
  if (plBusy) return;
  plBusy = true;
  try { await strCompute(); } catch (e) { console.error(e); txSet($("plStatus"), "st.failed", { err: e.message }); }
  finally { plBusy = false; }
  strRender();
}

function strUI() {
  const o = strOpt();
  $("strBasis").value = o.elv ? "5" : o.basis; $("strBasis").disabled = o.elv; $("strElv").checked = o.elv;
  $("strPos").value = o.pos; $("strQ").value = o.q;
  const opts = [["all", tx("str.all")], ...state.sets.map(s => ["set:" + s.name, tx("str.in", { name: setLabel(s) })]), ["none", tx("str.none")]];
  if (!opts.some(([v]) => v === o.show)) o.show = "all";
  $("strShow").innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}" ${v === o.show ? "selected" : ""}>${esc(l)}</option>`).join("");
}

function strRender() {
  const out = $("strOut");
  if (!strRes || strKey !== strKeyNow()) { out.innerHTML = `<p class="muted">${tx("str.loading")}</p>`; return; }
  const o = strOpt(), q = o.q.trim().toLowerCase(), today = Date.now();
  const ranked = strRes.filter(r => {
    if (o.show === "none" && ownedAny(r.id)) return false;
    if (o.show.startsWith("set:")) { const s = state.sets.find(s => s.name === o.show.slice(4)); if (!s || !s.ids.includes(r.id)) return false; }
    return true;
  }).sort((a, b) => b[o.sortK] - a[o.sortK]).map((r, i) => ({ r, no: i + 1 }));
  // the name search only hides rows: the others keep their number
  const shown = ranked.filter(({ r }) => { const c = byId.get(r.id); return !q || (nameOf(c) + " " + fullNameOf(c) + " " + c.name).toLowerCase().includes(q); });
  const th = (k, label, tip) => `<th data-strsort="${k}" class="${o.sortK === k ? "on" : ""}" title="${tip}">${label}${o.sortK === k ? " ▾" : ""}</th>`;
  // the team list starts in June 2024, so the oldest characters all show its first day
  const minDay = Math.min(...strRes.map(r => r.since));
  const day = t => (t === minDay ? "≤ " : "") + new Date(t).toISOString().slice(0, 10);
  const posTxt = { any: "", leader: tx("str.asLeader"), member: tx("str.asMember") }[o.pos];
  out.innerHTML = `
    <p class="muted" style="margin:8px 0">${tx("str.intro", { basis: o.elv ? tx("str.basisElv") : o.basis === "1" ? "Ⅰ" : "Ⅴ", pos: posTxt, hp: state.planner.hp ? tx("str.hp", { hp: state.planner.hp }) : "" })}</p>
    <table class="putable">
      <tr><th></th><th class="l">${tx("str.colChar")}</th><th class="l">${tx("str.colSince")}</th>${th("best", tx("str.colBest"), tx("str.colBest.title"))}${th("top10", tx("str.colTop10"), tx("str.colTop10.title"))}${th("share", tx("str.colShare"), tx("str.colShare.title"))}${th("n", tx("str.colTeams"), tx("str.colTeams.title"))}</tr>
      ${shown.map(({ r, no }) => {
        const c = byId.get(r.id), isNew = today - r.since < 45 * 864e5;
        return `
        <tr data-strrow="${r.id}" style="cursor:pointer">
          <td class="rk">${no}</td>
          <td class="l"><span class="who" style="display:flex;gap:8px;align-items:center">${plMini(r.id, { nob: !ownedAny(r.id) })}<b>${esc(nameOf(c))}</b>${isNew ? `<span class="new">NEW</span>` : ""}</span></td>
          <td class="l muted">${day(r.since)}</td>
          <td title="#${r.rank.best}">${fmtDmg(r.best)}</td>
          <td title="#${r.rank.top10}${r.top10n < 10 ? tx("str.onlyN", { n: r.top10n }) : ""}">${fmtDmg(r.top10)}${r.top10n < 10 ? `<span class="pct">(${r.top10n})</span>` : ""}</td>
          <td title="#${r.rank.share} · ${tx("str.window", { n: r.window.toLocaleString(), day: day(r.since) })}">${(r.share * 100).toFixed(1)}%</td>
          <td class="muted">${r.n.toLocaleString()}</td>
        </tr>
        <tr data-strdetail="${r.id}" hidden><td></td><td colspan="6" class="l">${r.teams.map(t =>
          `<div class="team" style="margin:4px 0">${t.d.ids.map(x => plMini(x, { need: x === r.id, nob: !ownedAny(x) })).join("")}<span class="dmg">${fmtDmg(t.dmg)}</span></div>`).join("")}</td></tr>`;
      }).join("")}
    </table>
    ${shown.length ? "" : `<p class="muted">${tx("str.noMatch")}</p>`}`;
}

$("strBasis").onchange = e => { setStr({ basis: e.target.value }); strRun(); };
$("strElv").onchange = e => { setStr({ elv: e.target.checked }); strUI(); strRun(); };
$("strPos").onchange = e => { setStr({ pos: e.target.value }); strRun(); };
$("strShow").onchange = e => { setStr({ show: e.target.value }); strRender(); };
$("strQ").oninput = e => { setStr({ q: e.target.value }); strRender(); };
document.addEventListener("click", e => {
  const th = e.target.closest("[data-strsort]");
  if (th) { setStr({ sortK: th.dataset.strsort }); strRender(); return; }
  const row = e.target.closest("[data-strrow]");
  if (row) { const d = document.querySelector(`[data-strdetail="${row.dataset.strrow}"]`); if (d) d.hidden = !d.hidden; }
});
