// TenkaPlanner: Pull planner: banners, pull scenarios, best sets, combined pulls.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Pull planner ----------
// For each pullable character, simulate one more copy: +1 bond (Ⅴ stays Ⅴ = no change), or joining at bond Ⅰ if not
// owned yet. Only teams containing that character are re-scored; then the best team and best 2/3/4-team sets
// (TenkaAssist's rules) are compared with the current ones.
let pullRes = null;

// ---------- Summon banners (data/summons.json, from the game files) ----------
// summons.json: banner id -> {type, start, end, pic, featured, rates, pool (its SSRs, [[id, ppm]]), up, pity, max, cost, wish,
// generic (takes the generic summon contracts), tickets and contracts (STEP rewards: [[summons, [ids to pick from]]] and
// [[summons, item, amount]])}.
// Banners still open or coming, with dates as ms: the running ones (latest first), then the coming ones (soonest first).
let SUMMONS = null, sumLoading = null;
function sumLoad() {
  if (SUMMONS || sumLoading) return sumLoading;
  return sumLoading = gameJson("summons").then(d => {
    SUMMONS = Object.entries(d || {}).map(([id, b]) => ({ ...b, id, start: Date.parse(b.start), end: Date.parse(b.end) }));
    if (state.planner.mode === "pull") { puPickRender(); puRender(); }
  }).catch(e => { console.warn("Couldn't load the summon banners:", e); sumLoading = null; });
}
const sumOpen = () => {
  const now = Date.now(), l = (SUMMONS || []).filter(b => b.end > now);
  return [...l.filter(b => b.start <= now).sort((a, b) => b.start - a.start), ...l.filter(b => b.start > now).sort((a, b) => a.start - b.start)];
};
const sumKnown = b => b.featured.filter(id => byId.has(id));   // featured characters the planner knows (TenkaAssist's)
const SUM_CUR = { demonite: "img/items/IP00009.webp", souls: "img/items/IP00004.webp" };
const sumCurIco = c => `<img class="pucur" src="${SUM_CUR[c] || ""}" alt="${esc(tx("pu.cur." + c))}" title="${esc(tx("pu.cur." + c))}">`;
const sumType = b => tx({ 9: "pu.type.limited", 5: "pu.type.soulStep", 15: "pu.type.demStep", 18: "pu.type.annivStep", 19: "pu.type.choice", 20: "pu.type.soulSure", 22: "pu.type.soulSure" }[b.type] || "pu.type.other");
const sumDays = b => `${new Date(b.start).toLocaleDateString(document.documentElement.lang, { month: "short", day: "numeric" })} – ${new Date(b.end).toLocaleDateString(document.documentElement.lang, { month: "short", day: "numeric" })}`;
// one line per banner: kind, dates, cost of 10, pity, wish, limit, select tickets
function sumInfo(b) {
  const c = b.cost, w = b.wish;
  return [sumType(b), sumDays(b), tx("pu.cost10", { n: nf(c.ten), cur: tx("pu.cur." + c.currency) }),
    b.pity ? tx("pu.pity", { n: b.pity.pulls }) : "", w?.energy ? tx("pu.wishE", { n: w.energy }) : w ? tx("pu.wishList", { n: w.kind }) : "",
    b.max ? tx("pu.max", { n: b.max }) : "", b.tickets?.length ? tx("pu.ticket", { n: b.tickets.map(([at]) => at).join(" / ") }) : ""].filter(Boolean).join(" · ");
}

// What one copy of a character costs on a banner. The character's own rate (ppm) from the pool. wish: {chars (the
// ones to pick from), kind (how many can be picked), energy}. Without energy it's a Wish List: the picked characters
// share the SSR rate evenly and the others can't come, so the character is taken as picked, with every slot filled.
// Pity forces an SSR, drawn by the SSR rates; with Wish energy each summon adds 1 (assumed: the game only says
// "through summons"), a full bar makes the next SSR the wished one, and getting the wished character in any way empties
// the bar. On STEP banners the select tickets give the character outright once that many summons are made (each once).
function sumRate(b, id) {
  const own = (b.pool || []).find(([c]) => c === id)?.[1] || 0;
  if (b.wish && !b.wish.energy) return b.wish.chars.includes(id) ? b.rates.ssr / Math.min(b.wish.kind, b.wish.chars.length) : 0;
  return own;
}
const sumOffers = id => sumOpen().filter(b => b.featured.includes(id) || b.wish?.chars?.includes(id)).filter(b => sumRate(b, id) > 0 || (b.wish?.energy && b.wish.chars.includes(id)));
// Monte Carlo with a fixed seed (same numbers every time): average cost and the cost to be 90% sure of n copies, or,
// on banners with a summon limit, the chance of getting them within it.
const sumMemo = new Map();
function sumPulls(b, id, n) {
  const key = [b.id, id, n].join("|");
  if (sumMemo.has(key)) return sumMemo.get(key);
  let seed = 12345;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pS = b.rates.ssr / 1e6, pT = sumRate(b, id) / 1e6, q = pS ? pT / pS : 0;
  const P = b.pity?.pulls || Infinity, E = b.wish?.energy && b.wish.chars.includes(id) ? b.wish.energy : Infinity;
  const picks = new Set(sumPicks(b, id));
  const step = b.cost.one > 0 ? 1 : 10, cap = b.max || 3000, trials = 4000, pulls = [];
  let ok = 0;
  for (let t = 0; t < trials; t++) {
    let k = 0, e = 0, got = 0, i = 0;
    while (got < n && i < cap) {
      i++; k++; e++;
      if (k >= P || rnd() < pS) {   // an SSR
        k = 0;
        if (e >= E || rnd() < q) { got++; e = 0; }   // the wished character resets the bar, however it came
      }
      if (picks.has(i)) got++;   // a select ticket
    }
    if (got >= n) { ok++; pulls.push(Math.ceil(i / step) * step); }
  }
  pulls.sort((a, b) => a - b);
  const r = { chance: ok / trials, pulls };
  sumMemo.set(key, r);
  return r;
}
const sumPicks = (b, id) => (b.tickets || []).filter(([, ids]) => ids.includes(id)).map(([at]) => at).sort((x, y) => x - y);
// The generic contracts the player has: one summon each, and ten at once
const CONTRACT = 20001, CONTRACT10 = 20002;
const pullStock = () => ({ one: (state.pulls && state.pulls.c1) || 0, ten: (state.pulls && state.pulls.c10) || 0 });
// How many of the first i summons are paid for, i = 0, 1, 2...: contracts go first, the player's and those the banner's
// STEP rewards give along the way (the generic ones only where the banner takes them)
function sumPaid(b, upTo) {
  const s = b.generic ? pullStock() : { one: 0, ten: 0 }, paid = [0];
  let left = 0;   // summons left in an opened 10-summon contract
  for (let i = 1; i <= upTo; i++) {
    let free = true;
    if (left) left--;
    else if (s.one) s.one--;
    else if (s.ten) { s.ten--; left = 9; }
    else free = false;
    paid.push(paid[i - 1] + (free ? 0 : 1));
    for (const [at, item, amount] of b.contracts || []) if (at === i) {
      if (item === CONTRACT10) { if (b.generic) s.ten += amount; }
      else if (item === CONTRACT ? b.generic : item === b.cost.ticket) s.one += amount;
    }
  }
  return paid;
}
function sumSim(b, id, n) {
  const { chance, pulls } = sumPulls(b, id, n), one = b.cost.one > 0 ? b.cost.one : b.cost.ten / 10;
  const last = b.max ? Math.ceil(b.max / 10) * 10 : pulls[pulls.length - 1] || 0, paid = sumPaid(b, last), price = p => paid[p] * one;
  if (b.max) return { chance, pulls: b.max, cost: price(last), free: last - paid[last] };
  const mean = f => pulls.reduce((s, p) => s + f(p), 0) / Math.max(1, pulls.length), p90 = pulls[Math.floor(pulls.length * .9)] || 0;
  // the 90% number is certain when it's the summon whose select ticket gives the last copy
  return { avg: mean(price), p90: price(p90), sure: p90 > 0 && p90 >= (sumPicks(b, id)[n - 1] || Infinity), free: mean(p => p - paid[p]) };
}
// The banner cell: per currency, the banner where n copies come cheapest (or most likely, on limited ones)
function sumCell(id, n) {
  const best = new Map();
  for (const b of sumOffers(id)) {
    const r = sumSim(b, id, n), cur = b.cost.currency, o = best.get(cur);
    const score = r => r.chance != null ? 1e12 * (1 - r.chance) + r.cost : r.avg;
    if (!o || score(r) < score(o.r)) best.set(cur, { b, r });
  }
  if (!best.size) return null;
  return [...best.values()].map(({ b, r }) => {
    const what = r.chance != null
      ? tx("pu.chance", { p: (r.chance * 100).toFixed(r.chance > .995 && r.chance < 1 ? 1 : 0), n: nf(r.pulls), c: nf(r.cost) })
      : tx("pu.avgCost", { a: nf(r.avg), b: nf(r.p90), q: r.sure ? 100 : 90 });
    const cp = tx(n === 1 ? "pu.copy1" : "pu.copyN", { n });
    const tip = `${sumInfo(b)}\n${r.chance != null ? tx("pu.chance.title", { p: (r.chance * 100).toFixed(1), cp, k: nf(r.pulls) }) : tx(r.sure ? "pu.sureCost.title" : "pu.avgCost.title", { a: nf(r.avg), b: nf(r.p90), cp, cur: tx("pu.cur." + b.cost.currency) })}${r.free >= .5 ? "\n" + tx("pu.free", { n: nf(r.free) }) : ""}`;
    return `<div class="pucost" title="${esc(tip)}">${sumArt(b)}${sumCurIco(b.cost.currency)}<span>${what}</span></div>`;
  }).join("");
}
// the banner's SSR rate, e.g. 1.2%
const sumSsr = b => `<span class="pussr" title="${esc(tx("pu.ssrRate"))}"><img src="img/rarity_ssr.webp" alt="SSR">${(b.rates.ssr / 1e4).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 2 })}%</span>`;
// a small copy of the banner's art, in front of a cost
const sumArt = b => b.pic ? `<img class="puart" src="img/banners/${esc(b.pic)}_${curLang()}.webp" alt="">` : "";
// Banners the player turned off (all start on). Each banner keeps its own state, so two banners sharing a character
// don't switch each other: turning one off only takes out characters no other selected banner features.
const sumOff = () => new Set((state.pulls && state.pulls.off) || []);
// Banner art row above the pullable list: clicking one adds or takes out its featured characters
function sumStrip() {
  const open = sumOpen();
  if (!open.length) return "";
  const off = sumOff(), lang = curLang(), now = Date.now();
  return `<div class="pubanners">${open.map(b => {
    const k = sumKnown(b), on = k.length && !off.has(b.id), soon = b.start > now;
    const names = b.featured.map(nameById).join(", ");
    const tip = `${names}\n${sumInfo(b)}${soon ? "\n" + tx("ev.starts", { when: evWhen(b.start) }) : ""}`;
    const art = b.pic ? `<img src="img/banners/${esc(b.pic)}_${lang}.webp" alt="${esc(names)}" loading="lazy">` : `<span class="pubanner-txt">${esc(names)}</span>`;
    return `<button type="button" class="pubanner${on ? " on" : ""}${soon ? " soon" : ""}" data-pubanner="${esc(b.id)}" aria-pressed="${!!on}" title="${esc(tip)}"${k.length ? "" : " disabled"}>${art}
      <span class="pubanner-cap"><span>${sumCurIco(b.cost.currency)}${nf(b.cost.ten)} <span class="muted">(x10)</span></span>${sumSsr(b)}<span class="muted pubanner-days">${b.pity ? `<span>${esc(tx("pu.pityShort", { n: b.pity.pulls }))}</span>` : ""}<span>${esc(sumDays(b))}</span></span></span></button>`;
  }).join("")}</div>`;
}

// Pickup banners: from the game's summon data once it is loaded, otherwise from TenkaAssist's character data
function bannerPulls() {
  if (SUMMONS) {
    const out = [];
    const off = sumOff();
    for (const b of sumOpen()) if (!off.has(b.id)) for (const id of sumKnown(b)) if (!out.some(x => x.id === id)) out.push({ id, banner: b });   // coming ones too
    return out;
  }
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
  if (SUMMONS) { const l = sumOffers(id); return l.length ? { label: sumType(l[0]), members: l.map(sumInfo).join("\n") } : null; }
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
  sumLoad();
  // the login rewards' contracts go to the stock as they arrive (evTick, which needs the event planner's data)
  if (evCache) evTick();
  else evLoad()?.then(() => { if (evCache && state.view === "pull") { puPickRender(); puRender(); } });
  $("puN").value = String(pullN());
  if (document.activeElement !== $("puC1")) puExchange();
  const stock = pullStock(); $("puC1").value = stock.one || ""; $("puC10").value = stock.ten || "";
  const ids = pullIds(), custom = !!(state.pulls && state.pulls.ids);
  const opts = chars.filter(c => !ids.includes(c.id)).map(c => `<option value="${esc(nameOf(c))}">${esc(fullNameOf(c))}</option>`).join("");
  $("puPick").innerHTML = `${sumStrip()}
    <div class="puchips">
      <span class="muted">${tx("pu.pullable", { n: ids.length, how: tx(custom ? "pu.edited" : "pu.current") })}</span>
      ${ids.map(id => `<span class="puchip">${faceImg(id, "e" + byId.get(id)?.element)}${esc(nameOf(byId.get(id)))}
        <span class="muted">${inPool(id) ? roman(bondOf(id)) : tx("pu.new")}</span><button data-purm="${id}" title="${tx("pu.remove")}">✕</button></span>`).join("")}
      <input type="text" id="puAdd" list="puAddList" placeholder="${tx("pu.add")}" style="width:150px"><datalist id="puAddList">${opts}</datalist>
      ${ids.length ? `<button class="chip" id="puClear">${tx("pu.clear")}</button>` : ""}
      ${custom || sumOff().size ? `<button class="chip" id="puReset">${tx("pu.useBanners")}</button>` : ""}
    </div>`;
  $("puAdd").onchange = e => {
    // accept the short name or any full name (English, Japanese, Chinese, Korean)
    const q = e.target.value.trim().toLowerCase();
    const names = c => [nameOf(c), c.name, c.fullname, ...Object.entries(nameCache.names[c.id] || {}).filter(([k]) => k !== "code").map(([, v]) => v), ...gameNamesAll(c.id)].filter(Boolean).map(s => s.toLowerCase());
    const c = chars.find(c => names(c).includes(q)) || (q.length > 2 && chars.filter(c => names(c).some(s => s.includes(q))).length === 1 ? chars.find(c => names(c).some(s => s.includes(q))) : null);
    if (!c) return;
    state.pulls = { ...(state.pulls || {}), ids: [...ids, c.id] }; save(); puPickRender();
  };
  if ($("puClear")) $("puClear").onclick = () => { state.pulls = { ...(state.pulls || {}), ids: [], off: sumOpen().map(b => b.id) }; save(); puPickRender(); };
  if ($("puReset")) $("puReset").onclick = () => { state.pulls = { ...(state.pulls || {}), ids: null, off: [] }; save(); puPickRender(); };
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
  if (!pool || !pool.ids.length) return toast(tx("st.empty", { name: nameLabel(P.pool) }));
  plBusy = true; $("plRun").disabled = true; $("plBar").hidden = false;
  const bar = $("plBar").firstElementChild; bar.style.width = "0";
  const status = (...p) => txSet($("plStatus"), ...p);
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
    const simulated = await simulateTeams(all, used, status, f => { bar.style.width = (50 + f * 50).toFixed(1) + "%"; }, "st.simPulled");
    saveSimCache(cache, used);

    // 4) best team / sets: starting point (with applied pulls), then after each further pull
    status("st.comparing");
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
    status("st.done", { s: ((performance.now() - t0) / 1000).toFixed(1) }, simulated ? "st.simulated" : null, { n: simulated.toLocaleString() });
    puRender();
  } catch (e) {
    console.error(e); status("st.failed", { err: e.message });
  } finally {
    plBusy = false; $("plRun").disabled = false; $("plBar").hidden = true;
  }
}

function puRender() {
  const out = $("puOut");
  if (!pullRes) { out.innerHTML = `<p class="muted">${pullN() === 1 ? tx("pu.press1") : tx("pu.pressN", { n: pullN() })}</p>`; return; }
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
    const title = k === 1 ? tx("pu.best1") : tx("pu.bestK", { k });
    if (!set) return `<div class="puset"><div class="puset-h">${title}</div><span class="muted">${tx("pu.nonePossible")}</span></div>`;
    const g = set.sum - (ref?.sum || 0);
    return `<div class="puset ${g > 0 ? "up" : ""}"><div class="puset-h">${title} · ${fmtDmg(set.sum)}
      ${g > 0 ? `<span class="gain">+${fmtDmg(g)}</span>` : `<span class="zero">${tx("pu.unchanged")}</span>`}</div>
      <div class="grp">${teamOf(set, hl)}</div></div>`;
  };
  const bondTxt = s => s.isNew ? tx("pu.newTo", { b: roman(s.to) }) : s.from >= 5 ? tx("pu.maxed") : `${roman(s.from)} → ${roman(s.to)}`;
  const th = (k, label) => `<th data-pusort="${k}" class="${sortK === k ? "on" : ""}">${label}${sortK === k ? " ▾" : ""}</th>`;
  const totals = sets => tx("pu.totals", { a: fmtDmg(sets[0]?.sum || 0), b: fmtDmg(sets[1]?.sum || 0), c: fmtDmg(sets[2]?.sum || 0), d: fmtDmg(sets[3]?.sum || 0) });

  const appliedBox = combine && pullRes.applied.length ? `
    <div class="puapplied">
      <div class="row"><b>${tx("pu.combined")}</b>
        ${pullRes.applied.map(a => `<span class="puchip">${faceImg(a.id, "e" + byId.get(a.id)?.element)}${esc(nameOf(byId.get(a.id)))}
          <span class="muted">${bondTxt(a)}${a.count > 1 ? ` (×${a.count})` : ""}</span><button data-puunapply="${a.id}" title="${tx("pu.undo")}">✕</button></span>`).join("")}
        <button class="chip" id="puClearApplied">${tx("pu.clear")}</button></div>
      <p class="muted" style="margin:6px 0 0">${tx("pu.together")} ${[1, 2, 3, 4].map(k => {
        const g = (B[k - 1]?.sum || 0) - (NOW[k - 1]?.sum || 0);
        return `${k === 1 ? tx("pu.bestTeamLow") : tx("pu.kTeams", { k })} ${fmtDmg(B[k - 1]?.sum || 0)} ${g > 0 ? `<span class="gain">+${fmtDmg(g)}</span>${pct(g, NOW[k - 1]?.sum)}` : tx("pu.unchangedP")}`;
      }).join(" · ")} <a href="#" id="puShowApplied">${tx("pu.showTeams")}</a></p>
      <div class="pusets" id="puAppliedSets" hidden>${[1, 2, 3, 4].map(k => configOf(B[k - 1], NOW[k - 1], k, id => appliedIds.has(id))).join("")}</div>
    </div>` : "";

  out.innerHTML = `
    ${stale ? `<p style="color:var(--accent)">${tx("pu.stale", { pool: esc(nameLabel(P.pool)) })}</p>` : ""}
    ${appliedBox}
    <p class="muted" style="margin:8px 0">${tx(pullRes.n === 1 ? "pu.info1" : "pu.infoN", { n: pullRes.n, ref: tx(pullRes.applied.length ? "pu.refApplied" : "pu.refNow"), totals: totals(B) })}
      ${tx("pu.help")}</p>
    <table class="putable">
      <tr>${combine ? "<th></th>" : ""}<th class="l">${tx("pu.colChar")}</th><th class="l">${tx("pu.colBond")}</th><th class="l">${tx("pu.colBanner")}</th>${th(1, tx("pu.col1"))}${[2, 3, 4].map(k => th(k, tx("pu.colK", { k }))).join("")}</tr>
      ${rows.map(s => `
        <tr data-purow="${s.id}" style="cursor:pointer">
          ${combine ? `<td class="l pa"><button class="puadd" data-puapply="${s.id}" ${!s.isNew && s.from >= 5 ? "disabled" : ""} title="${tx("pu.combine.title")}" aria-label="${tx("pu.combine")}">+</button></td>` : ""}
          <td class="l"><span class="who" style="display:flex;gap:8px;align-items:center">${plMini(s.id)}<b>${esc(nameOf(byId.get(s.id)))}</b></span></td>
          <td class="l">${bondTxt(s)}</td>
          ${SUMMONS ? `<td class="l">${sumCell(s.id, pullRes.n) || `<span class="muted">—</span>`}</td>`
            : (b => b ? `<td class="l muted" title="${esc(b.members)}">${esc(b.label)}</td>` : `<td class="l muted">—</td>`)(bannerOf(s.id))}
          ${[1, 2, 3, 4].map(k => `<td>${cell(s, k)}</td>`).join("")}
        </tr>
        <tr data-pudetail="${s.id}" hidden><td colspan="${combine ? 8 : 7}" class="l"><div class="pusets">${[1, 2, 3, 4].map(k => configOf(s.best[k - 1], B[k - 1], k, id => id === s.id)).join("")}</div></td></tr>`).join("")}
    </table>`;
  if ($("puClearApplied")) $("puClearApplied").onclick = () => { state.pulls = { ...state.pulls, applied: [] }; save(); puRun(); };
  if ($("puShowApplied")) $("puShowApplied").onclick = e => { e.preventDefault(); const d = $("puAppliedSets"); d.hidden = !d.hidden; };
}

document.addEventListener("click", e => {
  const sb = e.target.closest("[data-pubanner]");
  if (sb) {
    const b = (SUMMONS || []).find(x => x.id === sb.dataset.pubanner); if (!b) return;
    const off = sumOff(), turnOn = off.has(b.id), custom = state.pulls?.ids;
    turnOn ? off.delete(b.id) : off.add(b.id);
    let ids = custom || null;   // a hand-edited list changes by this banner's characters; the default one follows the banners
    if (custom) {
      const k = sumKnown(b);
      if (turnOn) ids = [...custom, ...k.filter(id => !custom.includes(id))];
      else {
        const kept = new Set(sumOpen().filter(x => x.id !== b.id && !off.has(x.id)).flatMap(sumKnown));
        ids = custom.filter(id => !k.includes(id) || kept.has(id));
      }
    }
    state.pulls = { ...(state.pulls || {}), off: [...off], ids };
    save(); puPickRender(); return;
  }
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
