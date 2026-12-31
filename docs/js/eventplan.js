// TenkaPlanner: Event planner. How much energy the player will have until a point event ends, how much demonite
// a points milestone needs, and the fewest energy of stage runs that pays for the shop items the player targets.
// Plain script, loaded in order by index.html; all files share one global scope.

const DAY = 864e5;
const REFILL_E = 120, REFILL_D = 300;           // demonite refill: 300 demonite for 120 energy
const POT = { large: 100, medium: 60, small: 10 };
const EV_RATE = { normal: 10, rerun: 0.8 };      // points per energy, only for an event whose stages don't say (evRate)
const FRIENDS = 35, WEEKLY = 200;                // energy from friends each day, from the weekly missions each Monday
const POT_REWARD = 25003;                        // the Large Energy Potion among the point rewards
// The game's day starts at the server reset, 21:00 UTC (05:00 in UTC+8): that's when the login reward, the weekly
// missions (on Mondays) and the monthly card's potion arrive. A game day's date is its UTC+8 date.
const RESET_UTC = 21;
const lastReset = (t = Date.now()) => { const d = new Date(t), r = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RESET_UTC); return r > t ? r - DAY : r; };
const resetsIn = (a, b) => { const out = []; for (let r = lastReset(b); r > a; r -= DAY) out.unshift(r); return out; };   // after a, up to b
// Energy potions among the login rewards, by item id (data/logins.json, EV_LOGINS): the game's Mini, Small and Large,
// the planner's small, medium and large.
const LOGIN_POT = { 25001: "small", 25002: "medium", 25003: "large" };
// The generic summon contracts among them, by the pull planner's field (state.pulls) they go to.
const LOGIN_TICKET = { 20001: "c1", 20002: "c10" };
// The login boards running at a reset, read from the game's tables: {key, id, days (its rewards), n (the day it's on,
// counted from its start, or the day of the month), left (the resets still to come before it ends), sp}. A board's nth
// login gives its nth reward. id: the monthly calendar is a new board every month. The table stops at day 29; days 30
// and 31 give 8,000 coins.
// A board that starts in the middle of a game day only activates at the next reset.
function loginAt(r) {
  if (!EV_LOGINS) return [];
  const out = [], m = EV_LOGINS.monthly, days = m && (m.days || m), d = new Date(r + 3 * 36e5), n = d.getUTCDate();
  if (days) out.push({ key: "monthly", id: "monthly:" + d.toISOString().slice(0, 7), days: [...days, [1, 0, 8000], [1, 0, 8000]], n,
    left: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() - n, sp: false });
  for (const [key, b] of Object.entries(EV_LOGINS)) {
    if (key === "monthly" || !b.start || !b.end) continue;
    const start = Date.parse(b.start), first = lastReset(start + DAY - 1), day = Math.round((r - first) / DAY) + 1, end = Date.parse(b.end);
    if (day >= 1 && r < end) out.push({ key, id: key, days: b.days, n: day, left: Math.ceil((end - r) / DAY) - 1, sp: true });
  }
  return out;
}
const loginNow = (now = Date.now()) => loginAt(lastReset(now));   // the boards running now, each on its own day
// What the player did on each board: inv.login, id -> {m: the days missed and not made up for, p and t: the first days
// whose potions and contracts the planner never handed out (they came before it was used), o: what unchecking days
// couldn't take back, see loginToggle}. The player is taken to log in every day, so the days claimed are always the
// first ones, up to today less the ones missed; the rest come one per reset, and those past the board's end never do.
const loginCount = (b, inv) => Math.max(0, Math.min(b.days.length, b.n - (+inv.login?.[b.id]?.m || 0)));
// the potions and contracts in a board's days, after day a up to day z
function loginItems(b, a, z) {
  const g = { small: 0, medium: 0, large: 0, c1: 0, c10: 0 };
  for (const rw of b.days.slice(a, Math.max(a, z))) { const k = rw[0] === 4 && (LOGIN_POT[rw[1]] || LOGIN_TICKET[rw[1]]); if (k) g[k] += rw[2]; }
  return g;
}
// The potions and contracts a reset's login rewards give. sp: the special boards' large potions, which count as event
// potions still to earn until they arrive.
function loginGifts(r, inv) {
  const g = { small: 0, medium: 0, large: 0, sp: 0, c1: 0, c10: 0 };
  for (const b of loginAt(r)) {
    const day = b.n - (+inv.login?.[b.id]?.m || 0); if (day < 1) continue;
    const q = loginItems(b, day - 1, day); for (const k in q) g[b.sp && k === "large" ? "sp" : k] += q[k];
  }
  return g;
}
// Ten single contracts are exchanged for a 10-summon one, so the stock is counted in summons and split again.
const ticketSum = s => (+s?.c1 || 0) + 10 * (+s?.c10 || 0);
const ticketSplit = n => { n = Math.max(0, n); return { c1: n % 10, c10: Math.min(9999, Math.floor(n / 10)) }; };
const ticketsAdd = g => {
  if (!g.c1 && !g.c10) return;
  state.pulls = { ...(state.pulls || {}), ...ticketSplit(ticketSum(state.pulls) + ticketSum(g)) };
};
// A day checked or unchecked in the Login rewards popup. Unchecked: that day and the ones after it were missed.
// Checked: the days up to it were made up for. Each board is on its own: the others don't change.
function loginToggle(key, day) {
  if (!evCache) return;
  evTick();
  const b = loginNow().find(x => x.key === key); if (!b || !(day >= 1) || day > Math.min(b.n, b.days.length)) return;
  const o = evOpt(), to = day > loginCount(b, o.inv) ? day : day - 1;   // the days claimed from now on
  loginMove(o, b, to === Math.min(b.n, b.days.length) ? 0 : b.n - to);
  state.evplan = o; save();
  evRender();
}
// Sets the days missed on a board (m), in the settings o. Days no longer claimed give back what they gave: the contracts
// out of the pull planner, the potions out of storage (the ones storage no longer has were used, so their points come off the estimate). Days claimed again give it once more.
// What couldn't be taken back (o: already spent, or never handed out) isn't given again by checking the day back, so a
// slip changes nothing; from the next reset on, checking it is making up for a missed day, and gives everything.
function loginMove(o, b, m) {
  const inv = o.inv, rec = { m: 0, p: 0, t: 0, ...(inv.login?.[b.id] || {}) }, owed = { ...(rec.o || {}) };
  const c = loginCount(b, inv), to = Math.max(0, Math.min(b.days.length, b.n - m)), rate = evBonRate;
  const energy = q => q.small * POT.small + q.medium * POT.medium + q.large * POT.large;
  const bonusOf = e => +(o.ev[e.code]?.bonus) || 0, setBonus = (e, v) => { o.ev[e.code] = { ...evDef(e), ...(o.ev[e.code] || {}), bonus: v }; };
  const fromOf = e => evFrom(e, { ...evDef(e), ...(o.ev[e.code] || {}) }), using = evActive().filter(e => fromOf(e) <= Date.now());   // not the ones still waiting
  const all = loginItems(b, Math.min(c, to), Math.max(c, to));
  if (to < c) {
    const owe = (k, n) => { if (n > 0) owed[k] = (owed[k] || 0) + n; };
    const tk = loginItems(b, Math.max(to, +rec.t || 0), c), s = ticketSplit(ticketSum(state.pulls)), took = {};
    took.c10 = -Math.min(tk.c10, s.c10);
    took.c1 = -Math.min(tk.c1, ticketSum(s) + 10 * took.c10);   // also out of the ones exchanged for a 10-summon contract
    for (const k of ["c1", "c10"]) owe(k, all[k] + took[k]);
    ticketsAdd(took);
    if (inv.autoUse) for (const e of using) {   // used on every event running when they arrived, so off their points
      const before = b.n - rec.m - resetsIn(fromOf(e) - 1, lastReset()).length;   // the days that came before it
      const n = Math.min(Math.max(0, bonusOf(e)), energy(loginItems(b, Math.max(to, +rec.p || 0, before), c)) * rate(e));
      setBonus(e, bonusOf(e) - n); owe("b:" + e.code, energy(all) * rate(e) - n);
    } else {
      const q = loginItems(b, Math.max(to, +rec.p || 0), c), e = evSel();
      for (const k of ["small", "medium", "large"]) {
        const got = Math.min(q[k], +inv[k] || 0), each = e ? POT[k] * rate(e) : 0;
        const used = each ? Math.min(q[k] - got, Math.max(0, Math.floor(bonusOf(e) / each))) : 0;
        inv[k] = (+inv[k] || 0) - got; if (used) setBonus(e, bonusOf(e) - used * each);
        owe(k, all[k] - got - used);
      }
    }
    rec.p = Math.min(+rec.p || 0, to); rec.t = Math.min(+rec.t || 0, to);
  } else {
    const give = (k, n) => { const off = Math.min(owed[k] || 0, n); if (off) owed[k] -= off; return n - off; };
    const tk = { c1: give("c1", all.c1), c10: give("c10", all.c10) };
    ticketsAdd(tk);
    if (inv.autoUse) for (const e of using) setBonus(e, bonusOf(e) + give("b:" + e.code, energy(all) * rate(e)));
    else for (const k of ["small", "medium", "large"]) { const n = give(k, all[k]); if (n) inv[k] = (+inv[k] || 0) + n; }
  }
  // all of them, also the ones this day doesn't give: the days still to come give theirs later or sooner
  potStamp(inv, "potC", ["small", "medium", "large", "c1", "c10"]);
  if (inv.autoUse) for (const e of using) if (o.ev[e.code]) o.ev[e.code] = { ...o.ev[e.code], bonT: Date.now() };
  inv.login = { ...(inv.login || {}), [b.id]: { ...rec, m, o: owed } };
}
// the weekday the player claims the weekly missions' potions (0 Sunday … 6 Saturday; Monday unless set): they count
// as claimed at that day's reset
const weekDay = inv => inv.weekDay === "" || inv.weekDay == null ? 1 : +inv.weekDay;
// The game week a reset belongs to, by its Monday reset; and the reset the player claims that week's weekly potions at.
// inv.weekGot: the week whose potions "Claim all" took early, so its claim day's reset doesn't give them again.
const weekOf = r => r - ((new Date(r + 3 * 36e5).getUTCDay() + 6) % 7) * DAY;
const weekClaimAt = (r, inv) => weekOf(r) + ((weekDay(inv) + 6) % 7) * DAY;
// this week's weekly potions: still to come (the claim day's reset ahead, not taken early), or already in
const weekPending = (inv, now = Date.now()) => { const r = lastReset(now); return weekClaimAt(r, inv) > r && inv.weekGot !== weekOf(r); };
// the potions a reset gives: large ones from the weekly missions and the monthly card, the login rewards' ones
function dayGifts(r, inv) {
  const d = new Date(r + 3 * 36e5), date = d.toISOString().slice(0, 10);
  return { weekly: d.getUTCDay() === weekDay(inv) && inv.weekGot !== weekOf(r) ? 2 : 0, pack: inv.packEnd && date <= inv.packEnd ? 1 : 0, ...loginGifts(r, inv) };
}
// ---------- Event data from the game files ----------
// data/events.json, written by the dump script: tkfmdata's event code -> {id (the game's), type ("point", "hard" or
// "other"), rerun, hard (the code of its hard mode), start / end / close (ISO, UTC+8), name {en, ko, jp, sc, tc},
// banner, points [[points, kind, id, amount]], stars [[stars, kind, id, amount]], shop [{currency, items}]}.
// data/items.json: item id -> {pic, name}; coins and demonite are k1 and k2. Both load when the planner first opens.
// data/missions/event.json: the dated missions, id -> {order, type, param, param2, target, reward [kind, id, amount],
// start, end, name}; loaded after the events, for the Mission rewards card (evMissions).
// data/logins.json (EV_LOGINS): the login boards, for the energy still to come and the Login rewards popup.
// data/hexmaps.json (EV_HEX): event code -> its maps -> cells, for the Map popup of the Stages card.
// data/hexart.json (EV_HEXART): event code -> per map (as in hexmaps.json) its picture and where the cells sit on it, or null.
let evCache = null, evLoading = null, evErr = false, GAME_ITEMS = {}, EV_MISSIONS = null, EV_LOGINS = null, EV_HEX = null, EV_HEXART = null;
const evMisLoad = async () => { const m = await gameJson("missions/event"); EV_MISSIONS = Object.entries(m).map(([id, x]) => ({ ...x, id: +id, start: Date.parse(x.start), end: Date.parse(x.end) })); };
// Everything evMergeFix needs, whatever page is open; fails when some of it can't be loaded (sync.js tries again later).
async function evReady() {
  await evLoad();
  if (!evCache) throw new Error("event data not loaded");
  await Promise.all([EV_MISSIONS || evMisLoad(), EV_LOGINS || gameJson("logins").then(x => EV_LOGINS = x), EV_HEX || gameJson("hexmaps").then(x => EV_HEX = x)]);
}
function evLoad() {
  if (evCache || evLoading) return evLoading;
  evLoading = (async () => {
    try {
      const [ev, items, meta, logins, hex, hexArt] = await Promise.all([...["events", "items", "meta"].map(gameJson),
        gameJson("logins").catch(err => (console.warn("Login data failed:", err), null)),
        gameJson("hexmaps").catch(err => (console.warn("Map data failed:", err), null)),
        gameJson("hexart").catch(err => (console.warn("Map art failed:", err), null))]);
      GAME_ITEMS = items; if (logins) EV_LOGINS = logins; if (hex) EV_HEX = hex; if (hexArt) EV_HEXART = hexArt;
      evCache = { t: Date.parse(meta.dumped) || 0, list: Object.entries(ev).map(([code, x]) => ({ ...x, code, start: Date.parse(x.start), end: Date.parse(x.end) })) };
      evMisLoad().then(evRender)
        .catch(err => console.warn("Mission data failed:", err));
    } catch (err) {
      console.warn("Event data failed:", err);
      evErr = true;
    }
    evLoading = null;
    evRender();
  })();
  evRender();
  return evLoading;
}

// ---------- Saved inputs ----------
// state.evplan = { sel: event code, inv: the player's energy sources, ev: {code: inputs for that event} }
// autoUse: potions are used as soon as they arrive (their points go to the estimate) instead of going to storage;
// resetT: the last server reset whose potions were handed out; login: the days missed on each login board (loginCount),
// loginInit: set once the contracts of the days before it existed were handed out (evTick).
const INV_DEF = { energy: 0, large: 0, medium: 0, small: 0, demonite: 0, packEnd: "", spend: 0, autoUse: false, resetT: 0, weekDay: 1 };
const evOpt = () => { const o = state.evplan || {}; return { sel: o.sel || "", inv: { ...INV_DEF, ...(o.inv || {}) }, ev: o.ev || {} }; };
const evName = e => e.name[curLang()] || e.name.en || e.code;
const evRerun = e => !!e.rerun && !(e.points?.length && !e.shop?.length);   // comebacks: a shop paid with the event's currency instead of point rewards (one with points and no shop plans like a regular event)
const evKind = e => evRerun(e) ? "rerun" : "normal";
// What the event's energy earns: its points, or on a comeback the shop currency its stages drop (evCurId, an item id).
const evCurId = e => { const id = evRerun(e) && e.unit?.item; return id && (e.shop || []).some(t => t.currency === id) ? id : null; };
// Multiplier events: some characters on the team and the stars of a stage's clear bonuses raise the points a run gives.
// e.bonus: [[character id, percent]]; a stage's starBonus: its 3 clear bonuses, [type, value, percent]. They all add up
// (the game shows one total), and a stage's sweep pays at its best recorded total. The team is the best 5 of the
// characters the player has, less the ones switched off (bonusOff), plus the ones switched on (bonusOn). A character the
// player doesn't have who is a point reward joins at her points, when the target is past them; one obtained that way
// (bonusFrom, evCharAsk) still counts only from there.
const evMulti = e => !evCurId(e) && !!(e.bonus?.length || (e.stages || []).some(s => s.starBonus));
const evStars = inp => inp.starsGot == null ? 3 : Math.max(0, Math.min(3, +inp.starsGot || 0));
const evJoin = (e, inp, id) => {   // the points a bonus character is on the team from: 0 all along, Infinity never
  if (inp.bonusOff.includes(id)) return Infinity;
  const got = ownedAny(id) && inp.bonusFrom.includes(id);
  if (inp.bonusOn.includes(id) || (ownedAny(id) && !got)) return 0;
  const p = Math.min(...evRewards(e).filter(x => x[1] === 3 && x[2] === id).map(x => x[0]));
  return got || p < evGoalP(e, inp) ? p : Infinity;
};
const evTeam = (e, inp, at = 0) => (e.bonus || []).filter(([id]) => evJoin(e, inp, id) <= at).sort((a, b) => b[1] - a[1]).slice(0, 5);
const starPct = (s, n) => (s.starBonus || []).slice(0, n).reduce((t, x) => t + x[2], 0);
// The stage that earns the most for its energy, counting only what every run gives (chance 1): {s, rate, team, stars
// (the percents added)}; s is null when no stage gives any. at: the points the player is at, for the team.
function evBest(e, inp, at = 0) {
  const cur = evCurId(e), mine = d => d[3] === 1 && (cur ? d[0] === 4 && d[1] === cur : d[0] === 9 && d[1] === e.id);
  const multi = evMulti(e), team = multi ? evTeam(e, inp, at).reduce((t, x) => t + x[1], 0) : 0, n = multi ? evStars(inp) : 0;
  let best = { s: null, rate: 0, team, stars: 0 };
  for (const s of e.stages || []) if (s.energy > 0) {
    const stars = starPct(s, n), rate = s.drops.filter(mine).reduce((t, d) => t + d[2], 0) * (100 + team + stars) / 100 / s.energy;
    if (rate > best.rate + 1e-9) best = { s, rate, team, stars };
  }
  return best;
}
// How much of it one energy earns, on that stage. Kept on the event, except on a multiplier one, where it's the rate at
// the points the player probably has now.
const evRate = e => e.rate || (evMulti(e) ? evRateAt(e, evInputs(e), evEstimate(e)) : e.rate = evBest(e).rate || EV_RATE[evKind(e)]);
const evRateAt = (e, inp, at) => evMulti(e) ? evBest(e, inp, at).rate || EV_RATE.normal : evRate(e);
// The points some energy takes the player to, and the energy it takes from some points to others: stretch by stretch,
// the rate changing where a reward character joins the team.
const evJoins = (e, inp) => evMulti(e) ? [...new Set((e.bonus || []).map(([id]) => evJoin(e, inp, id)))].filter(p => p > 0 && p < Infinity).sort((a, b) => a - b) : [];
function evAdd(e, inp, pts, energy) {
  for (const p of evJoins(e, inp)) if (p > pts) {
    const rate = evRateAt(e, inp, pts), need = (p - pts) / rate;
    if (energy < need) return pts + energy * rate;
    energy -= need; pts = p;
  }
  return pts + energy * evRateAt(e, inp, pts);
}
function evNeed(e, inp, from, to) {
  let energy = 0;
  for (const p of evJoins(e, inp)) if (p > from && p < to) { energy += (p - from) / evRateAt(e, inp, from); from = p; }
  return energy + (to - from) / evRateAt(e, inp, from);
}
// What a potion's energy adds to bonus: its points, or on a multiplier event the energy itself, as its rate can change.
const evBonRate = e => evMulti(e) ? 1 : evRate(e);
const rateTxt = (e, rate = evRate(e)) => String(+rate.toFixed(2));
// Event potions still to earn (evPotSplit): the ones in the point rewards up to the target (goalP, the last reward when
// unset) that weren't handed out yet, plus potExtra, what the player added (or took away) in the box.
// potions, seeded: the count kept before targets, turned into potExtra once (evTick).
// got: points of the rewards whose potions were handed out; bonus: points from potions used since the points were typed.
const evDef = e => ({
  cur: "", potions: 0, got: [], seeded: false, bonus: 0, goalP: null, potExtra: null,
  stock: {}, wallet: {},   // shop: stock left per "currency:row" as the player edits it; currency the player has, per currency
                           // (a comeback's own currency, evCurId, is estimated like the points: wallet is what was typed at curT)
  paid: {},                // what the Bought button took off that currency, per "currency:row" (evShopMove)
  curOk: false,            // comebacks: set once what was saved before that estimate existed was put right (evTick)
  targets: [],             // the shop items ("currency:row") the player wants, first is most wanted: the Targets card plans them
  mats: {},                // stage materials the player wants, per item id: the Stage materials card plans their runs
  disc: {},                // discipline exp the player wants per element line (keyed by its first material's id)
  afterPrev: null,         // comebacks: count only from the end of the point event they overlap (evPrev); on by default
                           // for the ones opened before they start (evRender), off for the others
  early: 0,                // what the potions used by themselves during that overlap gave: part of bonus only while afterPrev is off
  starsGot: null, bonusOn: [], bonusOff: [], bonusFrom: [],   // multiplier events (evMulti): the clear bonus stars reached (3 unless set), the characters switched on or off, or obtained from the point rewards
  miles: evRerun(e) ? [3200] : [80000, 100000, 125000], goal: evRerun(e) ? 0 : 2,
});
const evInputs = e => ({ ...evDef(e), ...(evOpt().ev[e.code] || {}) });
// the point rewards that give event potions
const evPotRewards = e => evRewards(e).filter(r => r[1] === 4 && r[2] === POT_REWARD);
// the target of the Points card: the reward the player picked, or the last one
function evGoalP(e, inp) {
  const ps = evRewards(e).map(r => r[0]);
  return !ps.length ? null : ps.includes(inp.goalP) ? inp.goalP : Math.max(...ps);
}
// The energy potions in the event's hex map cells (data/hexmaps.json) the player hasn't marked opened (mapGot, cell
// ids, in the Map popup), by size; or the ones of a single cell.
const evMapCells = e => (EV_HEX?.[e.code] || []).flat();
function cellPots(c) {
  const g = { small: 0, medium: 0, large: 0 };
  for (const r of c.rewards) { const k = r[0] === 4 && LOGIN_POT[r[1]]; if (k) g[k] += r[2]; }
  return g;
}
function evMapPots(e, inp) {
  const got = inp.mapGot || [], g = { small: 0, medium: 0, large: 0 };
  for (const c of evMapCells(e)) if (!got.includes(c.id)) { const p = cellPots(c); for (const k in g) g[k] += p[k]; }
  return g;
}
// The energy potions of the event's missions (and its hard mode's) not claimed yet (inv.misGot, mission ids, from the
// Mission rewards card), and not closed by then.
const misPots = m => { const g = { small: 0, medium: 0, large: 0 }, k = m.reward[0] === 4 && LOGIN_POT[m.reward[1]]; if (k) g[k] += m.reward[2]; return g; };
// the event's (and its hard mode's) missions with potions still to claim
function evMisOpen(e, inv, now = Date.now()) {
  const got = inv.misGot || [], h = evHard(e);
  return [...evMissions(e), ...(h ? evMissions(h) : [])].filter(m => !got.includes(m.id) && !(m.end <= now) && Object.values(misPots(m)).some(Boolean));
}
function evMisPots(e, inv, now = Date.now()) {
  const g = { small: 0, medium: 0, large: 0 };
  for (const m of evMisOpen(e, inv, now)) { const p = misPots(m); for (const k in g) g[k] += p[k]; }
  return g;
}
// the point rewards' potions still to earn, up to the target; and what the player added (or took off), potExtra
function evPotSplit(e, inp) {
  const g = evGoalP(e, inp), got = inp.got || [];
  const rew = g == null ? 0 : evPotRewards(e).filter(r => r[0] <= g && !got.includes(r[0])).reduce((s, r) => s + r[3], 0);
  const extra = inp.potExtra != null ? +inp.potExtra || 0 : Math.max(0, (+inp.potions || 0) - (inp.seeded ? rew : 0));
  return { rew, extra, goal: g };
}
// A claim from the map or a mission: its potions go to storage. Taken back: they come out of storage; the ones
// storage no longer has were used, so their points come off the estimate (bonus).
// What "Claim all" in the potions still to come takes now: the event missions with potions, and the map cells with
// potions that aren't time gated, not claimed yet. The other sources arrive by themselves (resets, points).
// This week's weekly missions' potions too, when their claim day is still ahead.
function evClaimable(e, now = Date.now()) {
  const inv = evOpt().inv, got = evInputs(e).mapGot || [];
  const mis = evMisOpen(e, inv, now), cells = evMapCells(e).filter(c => !got.includes(c.id) && !hexLocked(c, now) && Object.values(cellPots(c)).some(Boolean));
  const week = weekPending(inv, now);
  const p = { small: 0, medium: 0, large: week ? 2 : 0 }; for (const q of [...mis.map(misPots), ...cells.map(cellPots)]) for (const k in p) p[k] += q[k];
  return { mis, cells, week, p, any: mis.length + cells.length > 0 || week };
}
function claimPots(e, pots, had, invPatch, evPatch) {
  const inp = evInputs(e), inv = { ...evOpt().inv, ...invPatch };
  let used = 0;
  for (const k in pots) {
    const have = +inv[k] || 0;
    if (!had) inv[k] = have + pots[k];
    else { inv[k] = Math.max(0, have - pots[k]); used += Math.max(0, pots[k] - have) * POT[k]; }
  }
  potStamp(inv, "potC", Object.keys(pots).filter(k => pots[k]));
  evSave({ inv }, { ...evPatch, ...(used ? { bonus: (+inp.bonus || 0) - used * evBonRate(e), bonT: Date.now() } : {}) });
  evRender();
}
function evSave(patch, evPatch) {
  const o = evOpt();
  if (patch) Object.assign(o, patch);
  if (evPatch) { const e = evSel(); if (e) o.ev = { ...o.ev, [e.code]: { ...evInputs(e), ...evPatch } }; }
  // forget the inputs of events that ended over a month ago
  const known = new Map((evCache?.list || []).map(e => [e.code, e]));
  for (const code of Object.keys(o.ev)) { const e = known.get(code); if (e && e.end < Date.now() - 30 * DAY) delete o.ev[code]; }
  state.evplan = o; save();
}
const evActive = () => (evCache?.list || []).filter(e => e.type === "point" && e.start <= Date.now() && Date.now() < e.end).sort((a, b) => a.start - b.start);
// point events not started yet: shown greyed out after the running ones, and open to look at their rewards and shop
// The banner row: running point events and hard modes, the latest to start on the left, then the ones not started
// yet, the soonest first. Hard modes are events of their own there, showing their star rewards.
const evBannered = e => e.type === "point" || e.type === "hard";
const evRunning = () => (evCache?.list || []).filter(e => evBannered(e) && e.start <= Date.now() && Date.now() < e.end).sort((a, b) => b.start - a.start);
const evUpcoming = () => (evCache?.list || []).filter(e => evBannered(e) && e.start > Date.now()).sort((a, b) => a.start - b.start);
// ended but not closed yet (its rewards can still be claimed in the game): shown in red after the coming ones; gone at close
const evClose = e => Date.parse(e.close) || e.end;
const evEnded = () => (evCache?.list || []).filter(e => evBannered(e) && e.end <= Date.now() && Date.now() < evClose(e)).sort((a, b) => b.end - a.end);
const evSoon = e => e.start > Date.now();
const evOver = e => e.end <= Date.now();
const evSel = () => {
  const all = [...evRunning(), ...evUpcoming(), ...evEnded()];
  return all.find(e => e.code === evOpt().sel) || evActive()[0] || all[0] || null;
};
const evHard = e => e.hard ? (evCache?.list || []).find(c => c.code === e.hard) || null : null;

// ---------- Calculations ----------
// A coming event counts from its start: the energy the player has now goes elsewhere before then, the potions in
// storage can wait for it.
// A comeback can wait for the point event it overlaps (afterPrev): until that one ends, the player's energy and the
// potions in storage all go to it, and the comeback counts only from then.
const evPrev = e => evRerun(e) ? (evCache?.list || []).filter(x => x.type === "point" && !evRerun(x) && x.start < e.start && x.end > e.start && x.end < e.end).sort((a, b) => b.end - a.end)[0] || null : null;
const evAfter = (e, inp, now = Date.now()) => { const p = inp.afterPrev ? evPrev(e) : null; return p && p.end > now ? p : null; };
// When the player's energy starts going to the event: its start, or the end of the point event it waits for. The energy
// still to come, what was earned and the potions used at once all count from then.
const evFrom = (e, inp = evInputs(e)) => Math.max(e.start, (inp.afterPrev && evPrev(e)?.end) || 0);
// What comes and goes by itself between two moments: friends give theirs at each server reset, and the energy used
// elsewhere is spread over the day. The energy still to come and the points earned since (evGained) both count it
// this way, so what leaves one enters the other.
const evFriends = (from, to) => FRIENDS * resetsIn(from, to).length;
const evSpent = (inv, from, to) => Math.round((+inv.spend || 0) * Math.max(0, to - from) / DAY);
function evEnergy(e, inv, inp, now = Date.now()) {
  const after = evAfter(e, inp, now);
  const from = Math.max(now, evFrom(e, inp)), ms = Math.max(0, e.end - from);
  const g = { weekly: 0, pack: 0, small: 0, medium: 0, large: 0, sp: 0 };   // the resets still to come before the event ends
  for (const r of resetsIn(from, e.end - 1)) { const d = dayGifts(r, inv); for (const k in g) g[k] += d[k]; }
  // the potions still to come, a row per source: [key, energy, {small, medium, large}, note]
  const L = n => ({ small: 0, medium: 0, large: n }), en = p => POT.small * p.small + POT.medium * p.medium + POT.large * p.large;
  const ps = evPotSplit(e, inp), pots = [
    ["ev.src.pack", L(g.pack)],                                                         // 1 large potion a day
    ["ev.src.login", { small: g.small, medium: g.medium, large: g.large + g.sp }],        // the monthly and special boards
    ["ev.src.weekly", L(g.weekly)],                                                     // 2 large potions a week
    ["ev.src.missions", evMisPots(e, inv, now)],
    ["ev.src.map", evMapPots(e, inp)],
    ["ev.src.points", L(ps.rew), ps.goal != null ? tx("ev.src.points.note", { p: nf(ps.goal) }) : ""],
    ["ev.src.other", L(ps.extra)],
  ];
  const rows = [
    ["ev.src.now", from > now ? 0 : +inv.energy || 0],
    ["ev.src.regen", Math.floor(ms / 3e5)],
    ["ev.src.friends", evFriends(from, e.end - 1)],
    // all of them in one row, counted per size; listed per source below the storage (evPotList)
    ["ev.src.toEarn", pots.reduce((t, [, p]) => t + en(p), 0), pots.reduce((t, [, p]) => ({ small: t.small + p.small, medium: t.medium + p.medium, large: t.large + p.large }), L(0))],
    ...(st => [["ev.src.storage", en(st), st]])(after ? L(0) : { small: +inv.small || 0, medium: +inv.medium || 0, large: +inv.large || 0 }),
    ["ev.src.spend", -evSpent(inv, from, e.end)],
  ];
  return { rows, pots: pots.map(([k, p, note]) => [k, en(p), p, note]), total: Math.max(0, rows.reduce((s, r) => s + r[1], 0)), ms, from };
}

// Points earned since a moment from the energy regenerated since then and the friends' energy, less the energy used
// elsewhere. Potions go to storage (see evTick).
const evGained = (e, inp, from, now = Date.now()) => Math.floor(evGainedE(e, inp, from, now) * evRate(e) + 1e-6);
function evGainedE(e, inp, from, now = Date.now()) {   // the energy itself
  from = Math.max(from, evFrom(e, inp));
  const to = Math.min(now, e.end - 1); if (to <= from) return 0;
  const energy = Math.floor((to - from) / 3e5) + evFriends(from, to) - evSpent(evOpt().inv, from, to);
  return Math.max(0, energy);
}
// What the player typed, or null: the points, or a comeback's currency.
const evTyped = (e, inp) => { const c = evCurId(e), v = c ? inp.wallet[c] : inp.cur; return v !== "" && v != null && inp.curT ? +v || 0 : null; };
// Points (or a comeback's currency) the player probably has now: what they typed, plus what they earned since; without
// it, all that was earned since the event started, less what a comeback's shop items already bought cost. Either way,
// plus what the potions used since gave (bonus).
function evEstimate(e, inp = evInputs(e)) {
  const typed = evTyped(e, inp), bonus = +inp.bonus || 0;
  if (evMulti(e)) return Math.floor(evAdd(e, inp, typed || 0, evGainedE(e, inp, typed != null ? inp.curT : e.start) + bonus) + 1e-6);   // here bonus is energy
  if (typed != null) return Math.floor(typed + evGained(e, inp, inp.curT) + bonus + 1e-6);
  const c = evCurId(e), row = c && e.shop.find(t => t.currency === c);
  const spent = row ? row.items.reduce((t, r, i) => t + (r[4] ? r[3] * (r[4] - shopLeft(inp, c, i, r)) : 0), 0) : 0;
  const got = Math.floor(evGained(e, inp, e.start) + bonus + 1e-6) - spent;
  return c ? Math.max(0, got) : got;
}
// how much of a shop currency the player has: a comeback's own is estimated, the others are what they typed
const evHave = (e, inp, c) => +c === evCurId(e) ? evEstimate(e, inp) : +inp.wallet[c] || 0;

// Hands out the potions that arrived since the page last looked, for every running event:
// - at each server reset, the login, weekly mission and monthly card potions;
// - when the points reach a reward with event potions, those potions leave "still to earn".
// They go to storage, or with autoUse they are used at once and their points added to the estimate (which can reach
// more rewards).
// Events that ended are left out: what was pending for them no longer matters.
// Sync: two devices' settings merged value by value (sync.js merge3); this works out what the planner also changes by
// itself: the potions in storage, the contracts of the pull planner, and the points from potions used (bonus).
// b, l, r: the last synced, this device's and the cloud's settings; out: the merge, changed here.
// - Typed on a device since the last sync: that number holds, the latest one when both did, plus what arrived after it
//   (evHanded), and what was used or claimed on the other device after it was typed.
// - Otherwise: the last synced number, plus what the player did on each device (its change, less what it was handed),
//   plus what the merged settings were handed. So a gift both devices got counts once.
// inv.potT, pulls.typedT and an event's curT: when each was last typed; inv.potC and bonT: last used or claimed.
// It needs all the event data: sync.js waits for evReady first.
const potStamp = (inv, f, ks) => { const t = Date.now(); inv[f] = { ...(inv[f] || {}), ...Object.fromEntries(ks.map(k => [k, t])) }; };
// What settings z were handed that settings y weren't (sign 1), or gave back (-1): [{sign, by, q (potions and contracts),
// r (the reset it came at), code (the event), moved}]. by: "auto" (weekly missions, monthly card), "login", "got" (point
// rewards), "claim" (missions, map cells, hard mode stars, weekly potions taken early: always to storage).
// moved: a login day checked or unchecked by hand.
function evHanded(z, y) {
  const list = [], from = +y.inv.resetT || 0, to = Math.max(from, +z.inv.resetT || 0), rs = resetsIn(from, to);
  const add = (sign, by, q, x) => list.push({ sign, by, q, ...x });
  for (const t of rs) if (z.inv.packEnd && new Date(t + 3 * 36e5).toISOString().slice(0, 10) <= z.inv.packEnd) add(1, "auto", { large: 1 }, { r: t });
  for (let w = weekOf(from); w <= weekOf(to); w += 7 * DAY) {
    const has = x => x.inv.weekGot === w || weekClaimAt(w, x.inv) <= (+x.inv.resetT || 0);
    if (has(z) && !has(y)) add(1, z.inv.weekGot === w ? "claim" : "auto", { large: 2 }, { r: weekClaimAt(w, z.inv) });
  }
  const boards = new Map();
  for (const t of [from, ...rs]) for (const b of loginAt(t)) boards.set(b.id, { days: b.days, n0: t === from ? b.n : boards.get(b.id)?.n0 || 0, n: b.n, r: t });
  for (const [id, b] of boards) {
    const ry = y.inv.login?.[id] || {}, rz = z.inv.login?.[id] || ry, m = +rz.m || 0;   // a board that ended is no longer in login
    const count = (n, miss) => Math.max(0, Math.min(b.days.length, n - miss)), c0 = count(b.n0, +ry.m || 0), c1 = count(b.n, m);
    for (let d = Math.min(c0, c1); d < Math.max(c0, c1); d++) {
      const t = b.r - (b.n - (d + 1 + m)) * DAY;
      add(c1 > c0 ? 1 : -1, "login", loginItems(b, d, d + 1), { r: t, moved: c1 < c0 || t <= from });
    }
    // the contracts of the days before the planner knew the boards (evTick's loginInit)
    if (z.inv.loginInit && !y.inv.loginInit) { const q = loginItems(b, +rz.t || 0, Math.min(c0, c1)); add(1, "login", { c1: q.c1, c10: q.c10 }, { r: from }); }
  }
  const lists = (a, b, f) => { const g = Array.isArray(a) ? a : [], h = Array.isArray(b) ? b : []; for (const v of new Set([...g, ...h])) if (g.includes(v) !== h.includes(v)) f(v, g.includes(v) ? 1 : -1); };
  lists(z.inv.misGot, y.inv.misGot, (id, sign) => { const m = (EV_MISSIONS || []).find(x => x.id === id); if (m) add(sign, "claim", misPots(m)); });
  for (const code of new Set([...Object.keys(z.ev), ...Object.keys(y.ev)])) {
    const e = evCache?.list.find(x => x.code === code), iz = z.ev[code] || {}, iy = y.ev[code] || {}; if (!e) continue;
    const pts = rows => ({ large: rows.reduce((t, x) => t + x[3], 0) });
    lists(iz.got, iy.got, (p, sign) => add(sign, "got", pts(evPotRewards(e).filter(x => x[0] === p)), { code }));
    lists(iz.mapGot, iy.mapGot, (id, sign) => { const cell = evMapCells(e).find(x => x.id === id); if (cell) add(sign, "claim", cellPots(cell)); });
    lists(iz.claimed, iy.claimed, (n, sign) => add(sign, "claim", pts((e.stars || []).filter(x => x[0] === n && x[1] === 4 && x[2] === POT_REWARD))));
  }
  return list;
}
function evMergeFix(b, l, r, out) {
  const oi = out?.evplan?.inv; if (!oi || !l?.evplan?.inv || !r?.evplan?.inv) return;
  const side = x => ({ inv: { ...INV_DEF, ...(x?.evplan?.inv || {}) }, ev: x?.evplan?.ev || {}, pulls: x?.pulls || {} });
  const B = side(b), L = side(l), R = side(r), O = side(out), synced = !!+B.inv.resetT, now = Date.now();
  const memo = new Map(), handed = (z, y) => { let m = memo.get(z); if (!m) memo.set(z, m = new Map()); if (!m.has(y)) m.set(y, evHanded(z, y)); return m.get(y); };
  // val, typedAt, usedAt: of a side; gift(z, y, late): what z was handed since y, without late only what came by itself
  const merge = (val, typedAt, usedAt, gift) => {
    const typed = x => typedAt(x) > typedAt(B) ? typedAt(x) : 0, used = x => usedAt(x) > usedAt(B), tl = typed(L), tr = typed(R);
    const own = x => val(x) - val(B) - gift(x, B, true);
    if (tl || tr) {
      const [x, y] = tl >= tr ? [L, R] : [R, L], late = usedAt(y) > Math.max(tl, tr);
      return Math.max(0, val(x) + gift(O, x, late) + (late && !typed(y) && synced ? own(y) : 0));
    }
    if (used(L) && usedAt(L) === usedAt(R)) return Math.max(0, val(L) + gift(O, L, true));   // the same use: one already has the other's
    if (!synced) return val(L) || val(R);   // nothing synced before to compare to
    const both = used(L) && used(R);
    if (val(L) === val(R) && !both && own(L) && own(R)) return val(L);   // the same number typed on both, before typedAt existed
    const v = val(B) + own(L) + own(R) + gift(O, B, true);
    return v >= 0 ? v : both ? 0 : val(L);
  };
  // the latest typed points (or comeback currency) hold, with the rewards that device handed out: the other one's came
  // from an older estimate, and evTick hands them out once they're reached
  const typedOn = new Map();
  for (const e of evCache?.list || []) {
    const code = e.code, oe = O.ev[code]; if (e.type !== "point" || !oe || !L.ev[code] || !R.ev[code]) continue;
    const curT = x => +x.ev[code]?.curT || 0, cur = evCurId(e); if (Math.max(curT(L), curT(R)) <= curT(B)) continue;
    const x = curT(L) >= curT(R) ? L : R, i = { ...evDef(e), ...x.ev[code] };
    typedOn.set(code, x); oe.cur = i.cur; oe.curT = i.curT; oe.got = [...i.got];
    if (cur && i.wallet[cur] !== undefined) oe.wallet = { ...(oe.wallet || {}), [cur]: i.wallet[cur] };
  }
  const sizes = ["small", "medium", "large"], tickets = ["c1", "c10"];
  const usedAt = k => x => +x.inv.potC?.[k] || 0;
  for (const k of sizes) oi[k] = merge(x => +x.inv[k] || 0, x => +x.inv.potT?.[k] || 0, usedAt(k), (z, y, late) => handed(z, y)
    .reduce((t, g) => t + ((g.by === "claim" ? late : !z.inv.autoUse && (late || !g.moved)) ? g.sign * (g.q[k] || 0) : 0), 0));
  // both contracts together, in summons: either device may have exchanged ten single ones
  if (out.pulls && tickets.some(k => L.pulls[k] != null || R.pulls[k] != null)) {
    const at = (x, k) => +x.pulls.typedT?.[k] || 0, typedAt = x => Math.max(at(x, "c1"), at(x, "c10")), val = x => ticketSum(x.pulls);
    const gift = (z, y, late) => handed(z, y).reduce((t, g) => t + (late || !g.moved ? g.sign * ticketSum(g.q) : 0), 0);
    let n = merge(val, typedAt, x => Math.max(...tickets.map(k => usedAt(k)(x))), gift);
    // one kind typed on each device: the earlier one's change counts too
    const kinds = x => tickets.filter(k => at(x, k) > at(B, k)), kl = kinds(L), kr = kinds(R);
    if (synced && kl.length && kr.length && !kl.some(k => kr.includes(k))) { const y = typedAt(L) >= typedAt(R) ? R : L; n += val(y) - val(B) - gift(y, B, true); }
    Object.assign(out.pulls, ticketSplit(n));
  }
  const latest = (a, c) => { const m = {}; for (const x of [a, c]) for (const k in x || {}) m[k] = Math.max(m[k] || 0, +x[k] || 0); return m; };
  for (const f of ["potT", "potC"]) if (L.inv[f] || R.inv[f]) oi[f] = latest(L.inv[f], R.inv[f]);
  if (out.pulls && (L.pulls.typedT || R.pulls.typedT)) out.pulls.typedT = latest(L.pulls.typedT, R.pulls.typedT);
  // the points from potions, per event. early (what came during the overlap a comeback waits out) is part of them only
  // while afterPrev is off, so both are put together first.
  for (const e of evCache?.list || []) {
    const code = e.code, oe = O.ev[code]; if (e.type !== "point" || !oe || !L.ev[code] || !R.ev[code]) continue;
    const I = x => ({ ...evDef(e), ...(x.ev[code] || {}) }), curT = x => +I(x).curT || 0, prevEnd = evPrev(e)?.end || 0, rate = evBonRate(e);
    const en = q => (POT.small * (q.small || 0) + POT.medium * (q.medium || 0) + POT.large * (q.large || 0)) * rate;
    const came = (g, till) => g.r >= e.start && g.r < till;
    const gift = (z, y, late) => !z.inv.autoUse ? 0 : handed(z, y).reduce((t, g) => t + (g.by === "claim" ? 0 : g.by === "got" ? g.code === code
      : g.moved ? late && e.start <= now && now < e.end && evFrom(e, I(z)) <= now : came(g, e.end) ? 1 : 0) * g.sign * en(g.q), 0);
    const all = merge(x => (+I(x).bonus || 0) + (I(x).afterPrev ? +I(x).early || 0 : 0), curT, x => +I(x).bonT || 0, gift);
    let early = Math.max(+I(L).early || 0, +I(R).early || 0);
    if (typedOn.has(code)) {
      const x = typedOn.get(code);
      early = (+I(x).early || 0) + (O.inv.autoUse ? handed(O, x).reduce((t, g) => t + (g.r && !g.moved && came(g, prevEnd) && g.by !== "claim" ? g.sign * en(g.q) : 0), 0) : 0);
    }
    if (early || oe.early) oe.early = early;
    oe.bonus = Math.max(0, Math.round((all - (oe.afterPrev ? early : 0)) * 1e6) / 1e6);
    if (I(L).bonT || I(R).bonT) oe.bonT = Math.max(+I(L).bonT || 0, +I(R).bonT || 0);
  }
}
function evTick(now = Date.now()) {
  const o = evOpt(), inv = o.inv, act = evActive();
  let changed = false;
  const inpOf = e => ({ ...evDef(e), ...(o.ev[e.code] || {}) });
  const use = (e, energy) => { const inp = inpOf(e); o.ev[e.code] = { ...inp, bonus: (+inp.bonus || 0) + energy * evBonRate(e) }; };
  // comebacks saved before their currency was estimated: what was typed counts from now, and potions counted for one
  // still waiting for another event weren't used on it
  for (const e of [...act, ...evUpcoming()]) if (evCurId(e) && !inpOf(e).curOk) {
    const inp = inpOf(e), v = inp.wallet[evCurId(e)], typed = v !== "" && v != null;
    o.ev[e.code] = { ...inp, curOk: true, ...(typed ? { curT: now, bonus: 0 } : evFrom(e, inp) > now ? { bonus: 0 } : {}) };
    changed = true;
  }
  // first visit: hand out today's potions too (the energy still to come only counts the resets ahead)
  const fresh = !inv.resetT;
  if (fresh) { inv.resetT = lastReset(now) - DAY; changed = true; }
  // First time with the login boards: the contracts of the days already claimed go to the pull planner, unless the
  // player typed how many they have. A first visit gives no potions for those days, only today's.
  if (EV_LOGINS && !inv.loginInit) {
    const typed = state.pulls?.c1 != null || state.pulls?.c10 != null, on = loginNow(now).map(b => b.id);
    inv.login = {};
    for (const b of loginAt(inv.resetT)) if (on.includes(b.id)) {
      const c = loginCount(b, inv);
      inv.login[b.id] = { m: 0, p: fresh ? c : 0, t: typed ? c : 0 };
      if (!typed) ticketsAdd(loginItems(b, 0, c));
    }
    inv.loginInit = true; changed = true;
  }
  for (const r of resetsIn(inv.resetT, now)) {
    // all of them to storage (or used at once): the potions still to come only count the resets ahead
    const g = dayGifts(r, inv), large = g.weekly + g.pack + g.large + g.sp;
    if (inv.autoUse) for (const e of act) {
      const energy = large * POT.large + g.medium * POT.medium + g.small * POT.small, inp = inpOf(e);
      if (r >= e.start && r < (evPrev(e)?.end || 0)) o.ev[e.code] = { ...inp, early: (+inp.early || 0) + energy * evBonRate(e) };
      if (r >= evFrom(e, inp)) use(e, energy);
    }
    else { inv.large = (+inv.large || 0) + large; inv.medium = (+inv.medium || 0) + g.medium; inv.small = (+inv.small || 0) + g.small; }
    ticketsAdd(g);
    for (const id in inv.login || {}) if (inv.login[id].o) inv.login[id] = { ...inv.login[id], o: undefined };   // from here on, checking a day is making up for it
    inv.resetT = r; changed = true;
  }
  if (changed && EV_LOGINS && inv.login) { const on = loginNow(now).map(b => b.id); inv.login = Object.fromEntries(Object.entries(inv.login).filter(([id]) => on.includes(id))); }
  // coming events too, so the potions of the rewards they already reached aren't counted as still to earn
  for (const e of [...act, ...evUpcoming().filter(x => x.type === "point")]) {
    const pots = evPotRewards(e);
    let inp = inpOf(e);
    // the old single count becomes what the player added, before any reward is handed out with the new count
    if (inp.potExtra == null) { inp = { ...inp, potExtra: evPotSplit(e, inp).extra }; changed = true; }
    for (;;) {
      const est = evEstimate(e, inp), hit = pots.find(r => r[0] <= est && !inp.got.includes(r[0]));
      if (!hit) break;
      const n = pots.filter(r => r[0] === hit[0]).reduce((s, r) => s + r[3], 0);
      inp = { ...inp, got: [...inp.got, hit[0]] };
      if (inv.autoUse) inp.bonus = (+inp.bonus || 0) + n * POT.large * evBonRate(e);
      else inv.large = (+inv.large || 0) + n;
      changed = true;
    }
    o.ev[e.code] = inp;
  }
  if (changed) { state.evplan = o; save(); }
  return changed;
}

// ---------- Target items ----------
// The shop items the player targets cost currency; what the player doesn't have yet comes from stage runs. A currency
// no stage drops may be sold for another one in the shop's unlimited exchanges (Snow Gal Run: 400 for 1), which then
// counts towards that one. Only the drops every run gives (chance 1) count. The runs are the whole numbers that cost the
// least energy, from a linear program (its dual, by the simplex method) and a search around its rounded answer.
function stageRuns(stages, C, need) {
  // stages that give a needed currency, one of each kind (same energy, same drops), none worse than another
  let cand = [];
  for (const x of stages) {
    const a = C.map(c => x.g[c] || 0);
    if (!a.some(v => v > 0) || cand.some(y => y.e === x.e && y.a.every((v, i) => v === a[i]))) continue;
    cand.push({ ...x, a });
  }
  cand = cand.filter(x => !cand.some(y => y !== x && y.e <= x.e && y.a.every((v, i) => v >= x.a[i]) && (y.e < x.e || y.a.some((v, i) => v > x.a[i]))));
  const m = C.length, n = cand.length;
  if (!n || C.some((c, i) => need[i] > 0 && !cand.some(x => x.a[i] > 0))) return null;
  // dual: most of need·y with every stage's drops·y at most its energy; the primal runs are the slacks' final costs
  const T = cand.map((x, j) => [...x.a, ...cand.map((_, k) => +(k === j)), x.e]), obj = [...need.map(v => -v), ...Array(n + 1).fill(0)];
  const basis = cand.map((_, j) => m + j);
  for (let it = 0; it < 500; it++) {
    const col = obj.findIndex((v, k) => k < m + n && v < -1e-9); if (col < 0) break;
    let row = -1;
    T.forEach((r, i) => { if (r[col] > 1e-9 && (row < 0 || r[m + n] / r[col] < T[row][m + n] / T[row][col] - 1e-12)) row = i; });
    if (row < 0) return null;
    const pr = T[row], pv = pr[col]; for (let k = 0; k <= m + n; k++) pr[k] /= pv;
    for (const r of [...T, obj]) if (r !== pr && Math.abs(r[col]) > 1e-12) { const f = r[col]; for (let k = 0; k <= m + n; k++) r[k] -= f * pr[k]; }
    basis[row] = col;
  }
  const lp = cand.map((_, j) => Math.max(0, obj[m + j]));
  // whole runs: start a little under the program's answer and search the rest, cheapest energy first, then fewest runs
  const base = lp.map(v => Math.max(0, Math.floor(v + 1e-9) - 2));
  const rem0 = need.map((v, i) => v - cand.reduce((t, x, j) => t + x.a[i] * base[j], 0));
  const ratio = C.map((_, i) => Math.min(...cand.filter(x => x.a[i] > 0).map(x => x.e / x.a[i])));
  let best = { y: lp.map((v, j) => Math.ceil(v - 1e-9) - base[j]) };
  const cost = y => y.reduce((t, v, j) => t + v * cand[j].e, 0), runs = y => y.reduce((t, v) => t + v, 0);
  best.e = cost(best.y); best.n = runs(best.y);
  const y = Array(n).fill(0); let steps = 0;
  const dfs = (j, rem, e) => {
    if (++steps > 2e5) return;
    if (rem.every(v => v <= 0)) { const k = runs(y); if (e < best.e || (e === best.e && k < best.n)) best = { y: y.slice(), e, n: k }; return; }
    if (j === n || e + Math.max(...rem.map((v, i) => v > 0 ? v * ratio[i] : 0)) > best.e + 1e-9) return;
    const ub = Math.max(0, ...rem.map((v, i) => v > 0 && cand[j].a[i] > 0 ? Math.ceil(v / cand[j].a[i]) : 0));
    for (let k = ub; k >= 0; k--) { y[j] = k; dfs(j + 1, rem.map((v, i) => v - k * cand[j].a[i]), e + k * cand[j].e); }
    y[j] = 0;
  };
  dfs(0, rem0, 0);
  return cand.map((x, j) => ({ s: x.s, e: x.e, n: base[j] + best.y[j] })).filter(r => r.n > 0);
}
// the stages that cost energy, with what every run drops (chance 1): { s, e: energy, g: { item id: amount } }
const evStages = e => (e.stages || []).filter(s => s.energy > 0).map(s => ({ s, e: s.energy, g: Object.fromEntries(s.drops.filter(d => d[0] === 4 && d[3] === 1).map(d => [d[1], d[2]])) }));
// Stage materials: what the runs always drop besides the shop currencies and the EXP potions
const EXP_POTS = new Set([21001, 21002, 21003, 21004, 21005]);
function matIds(e) {
  const cur = new Set((e.shop || []).map(t => t.currency)), out = [];
  for (const x of evStages(e)) for (const id of Object.keys(x.g).map(Number)) if (!cur.has(id) && !EXP_POTS.has(id) && !out.includes(id)) out.push(id);
  return out;
}
const shopLeft = (inp, c, i, r) => { const v = inp.stock[c + ":" + i]; return v === undefined || v === "" ? r[4] : Math.max(0, Math.min(+v || 0, r[4])); };
// The stock left of a shop item set to v: by the Bought button (buy), which takes its price off the currency the player
// has, or by hand: raising it gives those purchases back, the latest first, and lowering it once more takes them again.
// Lowering by hand on its own takes nothing: that sets up what was bought before. inp.paid keeps the stock the last
// purchase left and the amounts taken, one per purchase, as text ("7|100,100"), as sync would merge a list like a set;
// typing the currency starts it over.
function evShopMove(ev, inp, key, v, buy) {
  const [c, i] = key.split(":").map(Number), row = (ev.shop || []).find(t => t.currency === c)?.items[i], stock = { ...inp.stock, [key]: v };
  const own = c === evCurId(ev), have = own ? (evTyped(ev, inp) != null ? evEstimate(ev, inp) : "") : inp.wallet[c];
  // nothing typed: there's nothing to change (a comeback's own estimate already takes off what was bought)
  if (!row || have === "" || have == null) return evSave(null, { stock });
  const left = shopLeft(inp, c, i, row), to = shopLeft({ stock }, c, i, row), rec = (inp.paid?.[key] || "").split("|");
  let took = rec.pop().split(",").filter(Boolean).map(Number);
  const n = took.length;
  let low = rec.length ? +rec[0] : Math.min(left, row[4] - n);   // kept without the stock at first
  const undone = x => Math.max(0, Math.min(n, x - low)), was = undone(left), now = undone(to);
  if (now === was && !buy) return evSave(null, { stock });
  let w = +have || 0;
  const take = k => { took[k] = Math.min(w, row[3]); w -= took[k]; };
  if (buy) { took = took.slice(0, n - was); take(n - was); low = to; }   // the ones given back are over
  else {
    for (let k = was; k < now; k++) w += took[n - 1 - k];
    for (let k = was; k > now; k--) take(n - k);
  }
  evSave(null, { stock, wallet: { ...inp.wallet, [c]: w }, paid: { ...(inp.paid || {}), [key]: low + "|" + took.join(",") }, ...(own ? { curT: Date.now(), bonus: 0, early: 0 } : {}) });
  for (const x of document.querySelectorAll(`#evOut [data-evwallet="${c}"]`)) x.value = w;
}
function itemsPlan(e, inp) {
  const tabs = e.shop || [];
  const targets = (inp.targets || []).map(key => {
    const [c, i] = key.split(":").map(Number), r = tabs.find(t => t.currency === c)?.items[i];
    return r && r[4] ? { key, c, i, r, left: shopLeft(inp, c, i, r) } : null;
  }).filter(Boolean);
  const stages = evStages(e);
  const dropped = c => stages.some(x => x.g[c]);
  const have = c => evHave(e, inp, c);
  const curs = {};   // currency -> { cost, have, get, via: { from, n } }
  for (const t of targets) (curs[t.c] ||= { cost: 0 }).cost += t.r[3] * t.left;
  for (const c in curs) { curs[c].have = have(+c); curs[c].get = Math.max(0, curs[c].cost - curs[c].have); }
  // an exchange pays for a currency no stage drops
  for (const c in curs) if (curs[c].get > 0 && !dropped(+c)) for (const t of tabs) {
    const r = t.items.find(r => r[0] === 4 && r[1] === +c && !r[4]);
    if (!r || !dropped(t.currency)) continue;
    curs[c].via = { from: t.currency, n: Math.ceil(curs[c].get / r[2]) * r[3] };
    const f = curs[t.currency] ||= { cost: 0, have: have(t.currency) };
    f.cost += curs[c].via.n; f.get = Math.max(0, f.cost - f.have);
    break;
  }
  const noDrop = Object.keys(curs).filter(c => curs[c].get > 0 && !dropped(+c) && !curs[c].via).map(Number);
  const C = Object.keys(curs).filter(c => curs[c].get > 0 && dropped(+c)).map(Number);
  const plan = C.length ? stageRuns(stages, C, C.map(c => curs[c].get)) || [] : [];
  return { targets, curs, noDrop, plan, energy: plan.reduce((t, r) => t + r.n * r.e, 0) };
}

function evCalc(e) {
  const o = evOpt(), inp = evInputs(e), inv = o.inv, rate = evRate(e);
  const est = evEstimate(e, inp), cur = est;
  const en = evEnergy(e, inv, inp), free = en.total;
  const refillsFor = pts => Math.max(0, Math.ceil((evNeed(e, inp, cur, pts) - free) / REFILL_E - 1e-9));
  const miles = inp.miles.map(p => ({ p, refills: refillsFor(p), reached: cur >= p }));
  // with a point rewards table the goal is the reward picked as the target (its radio); comebacks have none
  const gp = evRerun(e) ? null : evGoalP(e, inp);
  const goal = evRerun(e) ? null : gp != null ? { p: gp, refills: refillsFor(gp), reached: cur >= gp } : miles[inp.goal] || null, kPts = goal ? goal.refills : 0;
  // more refills only when the target items need more energy than that
  const items = itemsPlan(e, inp), kItems = Math.max(0, Math.ceil((items.energy - free) / REFILL_E - 1e-9));
  const k = Math.max(kPts, kItems);
  return { inp, inv, rate, cur, est, en, free, miles, goal, kPts, k, items, refillsFor,
    final: evAdd(e, inp, cur, free + k * REFILL_E) };
}

// ---------- Point rewards (from data/events.json) ----------
// Each reward is [points, kind (1 coins, 2 demonite, 3 character, 4 item), id, count].
const evRewards = e => e.points || [];
const gameName = n => n?.[curLang()] || n?.en || "";
// a reward's icon and its name (with the count), e.g. "Humongo EXP Potion × 10"
function rewardParts([, kind, id, count]) {
  if (kind === 3) return { face: id, name: nameById(id) };
  if (kind === 9) {   // an event's points: named and pictured as on its Points card
    const ev = evCache?.list.find(x => x.id === id), it = ev?.unit?.item && GAME_ITEMS[ev.unit.item];
    const src = it ? `img/items/${it.pic}.webp` : ev?.unit?.pic ? `img/items/${ev.unit.pic}.webp` : "";
    return { src, name: `${ev ? evUnit(ev) : tx("ev.th.points")} × ${nf(count)}` };
  }
  if (kind > 4) {   // Dragon Jade (6), Conquest Level EXP (7), titles (16, shown with their own badge): "k<kind>_<id>"
    const it = GAME_ITEMS[`k${kind}_${id}`];
    if (it) return { src: `img/items/${it.badge || it.pic}.webp`, name: gameName(it.name) + (it.badge ? "" : ` × ${nf(count)}`) };   // a title has no count
    return { src: "", name: `? × ${nf(count)}` };   // a kind the dump hasn't named (badges, titles)
  }
  // coins (1/0) and demonite (2/1) are "k1" and "k2"; another id of those kinds (Souls, 2/2) is "k<kind>_<id>"
  const it = GAME_ITEMS[kind === 4 ? String(id) : id <= 1 ? "k" + kind : `k${kind}_${id}`];
  return { src: it ? `img/items/${it.pic}.webp` : "", name: `${it ? gameName(it.name) : "#" + id} × ${nf(count)}` };
}
const rewardIco = ({ src, face, name }, tip = false) => face ? faceImg(face, "evrewico", tip ? `title="${esc(name)}"` : "")
  : src ? `<img class="evrewico" src="${src}" alt=""${tip ? ` title="${esc(name)}"` : ""}>` : "";
function rewardHtml(r) { const parts = rewardParts(r); return rewardIco(parts) + esc(parts.name); }
// the icons of the rewards given at exactly these points (for the target boxes), named in their tooltip
const rewardIconsAt = (e, p) => evRewards(e).filter(r => r[0] === p).map(r => rewardIco(rewardParts(r), true)).join("");
// Every reward is listed; reached ones move to the end (see evResults). Comebacks have a shop instead, so no card.
// What the event's points are called in the game ("Racing Distance"; for comebacks, the shop currency they earn),
// from events.json's unit; "Points" when the data doesn't say.
const evUnit = e => (e.unit && (e.unit.name?.[curLang()] || e.unit.name?.en)) || tx("ev.th.points");
// its picture: the item's (comebacks), else the one the dump found for the event (unit.pic), else none
const evUnitIco = e => e.unit?.item ? rewardIco(rewardParts([0, 4, e.unit.item, 0]), true)
  : e.unit?.pic ? `<img class="evrewico" src="img/items/${esc(e.unit.pic)}.webp" alt="${esc(evUnit(e))}" title="${esc(evUnit(e))}">` : "";

// A hard mode's star rewards, unlocked by the stars earned in its challenge missions: [stars, kind, id, amount].
// The planner can't know the stars, so the energy potions among them have a button that puts them in storage
// (and takes them back on a second press); the rewards added are kept as claimed, by their stars.
function starsCard(h) {
  if (!h.stars?.length) return "";
  const claimed = evInputs(h).claimed || [];
  const btn = r => {
    if (r[1] !== 4 || r[2] !== POT_REWARD) return "";
    const done = claimed.includes(r[0]), t = esc(tx(done ? "ev.star.added" : "ev.star.add"));
    return `<button class="evx evstarbtn${done ? " on" : ""}" data-evstar="${r[0]}" title="${t}" aria-label="${t}" aria-pressed="${done}">${done ? "✓" : "+"}</button>`;
  };
  return `<section class="evcard evrewards evhardc" data-pane="stars"><h3>${tx("ev.h.stars")}</h3>
    <div class="evrewscroll"><table class="putable evtable"><thead><tr><th>${tx("ev.th.stars")}</th><th class="l">${tx("ev.th.reward")}</th></tr></thead>
      <tbody>${h.stars.map(r => `<tr><td><span class="evstars">${nf(r[0])}<img src="img/star.webp" alt=""></span></td><td class="l"><span class="evrew">${rewardHtml(r)}${btn(r)}</span></td></tr>`).join("")}</tbody></table></div>
  </section>`;
}

// The point rewards table. On a running event it sits in the Points card, each row with its status; an event not
// started yet lists the rewards alone.
// soon: the Rewards card's plain list; otherwise the Points card's, with a status and a radio to pick the target
function rewardsTable(e, soon = false) {
  const g = soon ? null : evGoalP(e, evInputs(e)), seen = new Set(), t = esc(tx("ev.th.mile"));
  // one radio per points value, on its first row
  const pts = p => soon || seen.has(p) ? nf(p) : (seen.add(p), `<label class="evgoalp"><input type="radio" name="evGoalP" data-evgoalp="${p}" title="${t}" aria-label="${t}: ${nf(p)}"${p === g ? " checked" : ""}> ${nf(p)}</label>`);
  return `<div class="evrewscroll evpoints"><table class="putable evtable"><thead><tr><th title="${esc(evUnit(e))}">${evUnitIco(e) || tx("ev.th.points")}</th><th class="l">${tx("ev.th.reward")}</th>${soon ? "" : `<th class="l">${tx("ev.th.status")}</th>`}</tr></thead>
      <tbody>${evRewards(e).map(r => `<tr data-rewp="${r[0]}"><td>${pts(r[0])}</td><td class="l"><span class="evrew">${rewardHtml(r)}</span></td>${soon ? "" : `<td class="l evrewst"></td>`}</tr>`).join("")}</tbody></table></div>`;
}
// A multiplier event's part of the Points card: its bonus characters (a press switches one on or off), the stars, and
// the best stage with them.
function bonusHtml(e, inp) {
  if (!evMulti(e)) return "";
  const cur = evEstimate(e, inp), team = evTeam(e, inp, cur).map(x => x[0]), best = evBest(e, inp, cur), hasStars = (e.stages || []).some(s => s.starBonus);
  const face = ([id, pct]) => { const at = evJoin(e, inp, id), has = at <= cur, on = team.includes(id), soon = !has && at < Infinity, t = esc(`${nameById(id)} +${pct}%` + (soon ? " · " + tx("ev.bon.from", { p: nf(at) }) : ""));
    return `<button type="button" class="evbon${on ? " on" : has ? " spare" : soon ? " soon" : ""}" data-evbonus="${id}" aria-pressed="${has}" title="${t}" aria-label="${t}">${faceImg(id)}<b>+${pct}%</b></button>`; };
  const lab = best.s && (best.s.name?.[curLang()] || best.s.name?.en || [String(best.s.id)])[0], n = evStars(inp);
  return `<div class="evbonus">${e.bonus?.length ? `<div class="evbonhead">${tx("ev.bon.chars", { n: team.length })}</div><div class="evbons">${[...e.bonus].sort((a, b) => b[1] - a[1]).map(face).join("")}</div>` : ""}
    ${hasStars ? `<div class="evbonhead">${tx("ev.bon.stars")} <span class="evbonstars" role="group">${[0, 1, 2, 3].map(i => `<button type="button" data-evstars="${i}" class="${i === n ? "on" : ""}" aria-pressed="${i === n}">${i}★</button>`).join("")}</span></div>` : ""}
    ${best.s ? `<p class="muted evnote">${tx(hasStars ? "ev.bon.best" : "ev.bon.bestC", { stage: esc(lab), e: best.s.energy, c: best.team, s: best.stars, rate: rateTxt(e, best.rate) })}</p>` : ""}
    ${evJoins(e, inp).filter(p => p > cur).map(p => `<p class="muted evnote">${tx("ev.bon.join", { p: nf(p), name: esc(e.bonus.filter(([id]) => evJoin(e, inp, id) === p).map(([id]) => nameById(id)).join(", ")), rate: rateTxt(e, evRateAt(e, inp, p)) })}</p>`).join("")}</div>`;
}
function rewardsCard(e) {
  if (!evRewards(e).length) return "";
  return `<section class="evcard evrewards" data-pane="rewards"><h3>${tx("ev.h.rewards")}</h3>${rewardsTable(e, true)}</section>`;
}

// The event shop, with a tab per currency (as in the game) and one more for the unlimited exchanges of every
// currency. Each row is [kind, id, amount, price, stock]; stock 0 is unlimited. A currency tab totals what its
// limited items cost. The tab shown is remembered per event until the page reloads.
const evShopTab = {};
// ---------- Mission rewards (from data/missions/event.json) ----------
// A mission belongs to the event whose stage it asks to clear; one without a stage belongs to the point or hard mode
// event that starts at the same time (the Events tab missions, the banner's trial stages and level-ups).
function evMissions(e) {
  if (!EV_MISSIONS || !evCache) return [];
  const stageOf = new Map(evCache.list.flatMap(x => (x.stages || []).map(s => [s.id, x.code])));
  const owner = m => {
    if ((m.type === 5 || m.type === 9) && stageOf.has(m.param)) return stageOf.get(m.param);
    const same = evCache.list.filter(x => (x.type === "point" || x.type === "hard") && x.start === m.start);
    return (same.find(x => x.end === m.end) || same[0])?.code;
  };
  return EV_MISSIONS.filter(m => owner(m) === e.code).sort((a, b) => a.order - b.order || a.id - b.id);
}
// The card: the event's missions and their rewards; a point event with a hard mode gets a tab for each.
const evMisTab = {};
function missionsCard(e) {
  const hard = evHard(e), tabs = [{ key: "ev", e, list: evMissions(e) }];
  if (hard) tabs.push({ key: "hard", e: hard, list: evMissions(hard) });
  const have = tabs.filter(t => t.list.length);
  if (!have.length) return "";
  const on = have.find(t => t.key === evMisTab[e.code]) || have[0];
  const name = m => esc(m.name?.[curLang()] || m.name?.en || "#" + m.id), got = evOpt().inv.misGot || [];
  // when a mission opens later or closes at another time than its event
  const when = m => [m.start > on.e.start ? tx("ev.mis.from", { when: evWhen(m.start) }) : "", m.end && m.end !== on.e.end ? tx("ev.mis.until", { when: evWhen(m.end) }) : ""].filter(Boolean).join(" · ");
  return `<section class="evcard evrewards evmissions" data-pane="missions"><h3 class="evh3btn">${tx("ev.h.missions")}<button type="button" class="evmisall" data-evmisall>${tx("mis.all")}</button></h3>
    ${have.length > 1 ? `<div class="evshoptabs evmistabs" role="tablist">${have.map(t => `<button role="tab" class="evshoptab${t === on ? " on" : ""}" data-evmis="${t.key}" aria-selected="${t === on}">${tx(t.key === "hard" ? "ev.mis.hard" : "ev.mis.event")}</button>`).join("")}</div>` : ""}
    <div class="evrewscroll"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.mission")}</th><th class="l">${tx("ev.th.reward")}</th></tr></thead>
      <tbody>${on.list.map(m => { const w = when(m);
        const p = misPots(m), done = got.includes(m.id), t = esc(tx(done ? "ev.mis.claimed" : "ev.mis.claim"));
        const btn = p.small + p.medium + p.large ? `<button class="evx evstarbtn${done ? " on" : ""}" data-evmisgot="${m.id}" title="${t}" aria-label="${t}" aria-pressed="${done}">${done ? "✓" : "+"}</button>` : "";
        return `<tr><td class="l">${name(m)}${w ? `<div class="muted evmiswhen">${esc(w)}</div>` : ""}</td><td class="l"><span class="evrew">${rewardHtml([0, ...m.reward])}</span>${btn}</td></tr>`; }).join("")}</tbody></table></div>
  </section>`;
}

// The All missions popup: every mission of the game, a tab per list as in the game (data/missions/<tab>.json, each
// loaded the first time its tab opens). Events: the ones not over. No season pass tab: those missions aren't in the game.
const MIS_TABS = ["daily", "weekly", "monthly", "personal", "event", "guild"], MIS_FILES = {};
let misTab = "daily";
function misList(tab) {
  if (tab === "event") return (EV_MISSIONS || []).filter(m => !(m.end <= Date.now())).sort((a, b) => a.start - b.start || a.order - b.order || a.id - b.id);
  const f = MIS_FILES[tab]; if (!f) return null;
  const l = Object.entries(f).map(([id, x]) => ({ ...x, id: +id })), by = new Map(l.map(m => [m.id, m]));
  // a chain of missions (each needing the one before, prereq) stays together in its steps' order, even where the game
  // added later steps with higher ids (log in for 1150 days after the player rank ones): by the chain's first mission
  const head = m => { let h = m, n = 0; while (h.prereq && by.has(h.prereq) && n++ < 999) h = by.get(h.prereq); return [h.id, n]; };
  for (const m of l) [m.root, m.step] = head(m);
  return l.sort((a, b) => a.order - b.order || a.root - b.root || a.step - b.step || a.id - b.id);
}
// an event mission with potions: its claim button (+ to claim into storage, ✓ to take back)
function misClaimBtn(m) {
  if (!Object.values(misPots(m)).some(Boolean)) return "";
  const done = (evOpt().inv.misGot || []).includes(m.id), t = esc(tx(done ? "ev.mis.claimed" : "ev.mis.claim"));
  return `<button type="button" class="evx evstarbtn${done ? " on" : ""}" data-misclaimone="${m.id}" title="${t}" aria-label="${t}" aria-pressed="${done}">${done ? "✓" : "+"}</button>`;
}
function misDlgHtml() {
  const l = misList(misTab), name = m => esc(m.name?.[curLang()] || m.name?.en || "#" + m.id);
  const when = m => misTab === "event" && m.start ? `<div class="muted evmiswhen">${esc(evWhen(m.start))} – ${esc(evWhen(m.end))}</div>` : "";
  const body = l == null ? `<p class="muted">${tx("mis.loading")}</p>` : !l.length ? `<p class="muted">${tx("mis.none")}</p>`
    : `<div class="mislist"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.mission")}</th><th class="l">${tx("ev.th.reward")}</th></tr></thead>
      <tbody>${l.map(m => `<tr><td class="l">${name(m)}${when(m)}</td><td class="l"><span class="evrew">${rewardHtml([0, ...m.reward])}</span>${misTab === "event" ? misClaimBtn(m) : ""}</td></tr>`).join("")}</tbody></table></div>`;
  return `<div class="mishead"><h3>${tx("mis.title")}</h3><button type="button" class="evx" data-misclose title="${esc(tx("mis.close"))}" aria-label="${esc(tx("mis.close"))}">×</button></div>
    <div class="mistabs" role="tablist">${MIS_TABS.map(t => `<button role="tab" class="mistab mis-${t}${t === misTab ? " on" : ""}" data-mistab="${t}" aria-selected="${t === misTab}">${tx("mis.tab." + t)}</button>`).join("")}</div>
    ${body}`;
}
function misShow(tab = misTab) {
  misTab = tab;
  let d = $("misDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "misDlg"; d.className = "misdlg"; document.body.appendChild(d);
    d.addEventListener("click", e => {
      if (e.target === d || e.target.closest("[data-misclose]")) return d.close();
      const b = e.target.closest("[data-mistab]"); if (b) misShow(b.dataset.mistab);
      const c = e.target.closest("[data-misclaimone]"); if (c) { misClaimToggle(c); d.innerHTML = misDlgHtml(); }
    });
  }
  d.innerHTML = misDlgHtml();
  if (!d.open) d.showModal();
  if (tab !== "event" && !MIS_FILES[tab]) gameJson("missions/" + tab).then(f => { MIS_FILES[tab] = f; if (d.open && misTab === tab) d.innerHTML = misDlgHtml(); })
    .catch(err => { console.warn("Mission data failed:", err); });
}

// The Login rewards popup (data/logins.json, loaded when it first opens): the monthly calendar and the special login
// boards still running, {char, end, days}; a board to pick, then its rewards day by day.
let loginSel = "monthly";
function loginBoards() {
  if (!EV_LOGINS) return [];
  const now = Date.now(), b = [];
  // the game's table stops at day 29; days 30 and 31 give 8,000 coins
  const m = EV_LOGINS.monthly;
  if (m) b.push({ key: "monthly", ...(Array.isArray(m) ? { days: m } : m), days: [...(m.days || m), [1, 0, 8000], [1, 0, 8000]] });
  // end null: a board with no end (the newcomer ones)
  const sp = Object.entries(EV_LOGINS).filter(([k]) => k !== "monthly").map(([key, x]) => ({ key, ...x, end: x.end ? Date.parse(x.end) : Infinity }))
    .filter(x => x.end > now && !loginNew(x)).sort((a, b) => a.end - b.end);   // the newcomer boards are for new accounts only
  return [...b, ...sp];
}
const loginNew = x => x.end === Infinity || new Date(x.end).getUTCFullYear() > 2900;   // the newcomer boards never end
// A board's calendar art with its rewards in the slots drawn on it, laid out like the game's UI_LoginSpecial prefab:
// the art is drawn 1242×840 (its 1024×1024 texture is squashed), and the slots are a grid of 200×200 cells 18 apart,
// 5 columns, centred across and 100 below the middle, the last row filled from the left. In texture px below.
const LOGIN_ASPECT = 1242 / 840, LOGIN_PX = 218 * 1024 / 1242, LOGIN_PY = 218 * 1024 / 840, LOGIN_CY = 512 + 100 * 1024 / 840;
// A day of a board: a button that checks or unchecks it (loginToggle), up to today; the ones that can't arrive before the board ends
// any more are greyed out. st: where the player is on it ({n: the day it's on, c: the days claimed, last: the last day
// that can still arrive without making up for missed ones}), or null for a board that isn't running.
function loginState(key) {
  const b = evCache && loginNow().find(x => x.key === key); if (!b) return null;
  const c = loginCount(b, evOpt().inv);
  return { n: b.n, c, last: c + b.left };
}
function loginCell(cls, st, day, title, style, body) {
  const can = st && day <= st.n, got = st && day <= st.c, lost = st && !can && day > st.last;
  const name = title + (lost ? " · " + tx("login.lost") : "");
  return can ? `<button type="button" class="${cls} logincan${got ? " got" : ""}${day === st.c ? " last" : ""}" data-loginday="${day}" aria-pressed="${!!got}" aria-label="${esc(name)}" title="${esc(name)}"${style}>${body}<i class="logincheck" aria-hidden="true"></i></button>`
    : `<div class="${cls}${lost ? " lost" : ""}" title="${esc(name)}"${style}>${body}</div>`;
}
function loginCalHtml(b, st) {
  const n = b.days.length, rows = Math.ceil(n / 5), pc = v => (v / 10.24).toFixed(2) + "%";
  const slot = (r, i) => {
    const p = rewardParts([0, ...r]), col = i % 5, row = Math.floor(i / 5);
    const x = 512 + (col - 2) * LOGIN_PX, y = LOGIN_CY + (row - (rows - 1) / 2) * LOGIN_PY;
    return loginCell("logincell", st, i + 1, tx("login.day", { n: i + 1 }) + ": " + p.name, ` style="left:${pc(x)};top:${pc(y)}"`,
      `<b>${i + 1}</b>${rewardIco(p, true) || ""}<span>${nf(r[2])}</span>`);
  };
  const src = `img/banners/${esc(b.banner)}_${curLang()}.webp`;
  return `<div class="logincalart" style="aspect-ratio:${LOGIN_ASPECT};background-image:url('${src}'),url('img/banners/${esc(b.banner)}_en.webp')">${b.days.map(slot).join("")}</div>`;
}
function loginDlgHtml() {
  const boards = loginBoards(), on = boards.find(x => x.key === loginSel) || boards[0], st = on && loginState(on.key);
  const tile = x => {
    const label = x.key === "monthly" ? (x.name?.[curLang()] || x.name?.en || tx("login.monthly")) : loginNew(x) ? tx("login.new") : tx("ev.mis.until", { when: evWhen(x.end) });
    // the board's frame art (per language, English if missing), else its character, else a calendar
    // the board's picture from the home screen's news carousel (per language, English if missing), else its character
    const pic = x.news ? `<img class="loginnews" loading="lazy" src="img/banners/${esc(x.news)}_${curLang()}.webp" alt="" onerror="if(!this.dataset.en){this.dataset.en=1;this.src='img/banners/${esc(x.news)}_en.webp'}">`
      : x.char ? faceImg(x.char, "loginface") : `<span class="logincal" aria-hidden="true">31</span>`;
    return `<button type="button" role="tab" class="logintab${x === on ? " on" : ""}" data-login="${esc(x.key)}" aria-selected="${x === on}">${pic}<span>${esc(label)}</span></button>`;
  };
  const day = (r, i) => { const p = rewardParts([0, ...r]);
    return loginCell("loginday", st, i + 1, tx("login.day", { n: i + 1 }) + ": " + p.name, "",
      `<b>${i + 1}</b>${rewardIco(p, true) || ""}<span>${nf(r[2])}</span>`); };
  const body = !EV_LOGINS ? `<p class="muted">${tx("mis.loading")}</p>` : !on ? `<p class="muted">${tx("mis.none")}</p>`
    : on.banner ? loginCalHtml(on, st)
    : `<div class="logindays">${on.days.map(day).join("")}</div>`;
  return `<div class="mishead"><h3>${tx("login.title")}</h3><button type="button" class="evx" data-misclose title="${esc(tx("mis.close"))}" aria-label="${esc(tx("mis.close"))}">×</button></div>
    <div class="logintabs" role="tablist">${boards.map(tile).join("")}</div>${st ? `<p class="muted loginhint">${tx("login.hint")}</p>` : ""}${body}`;
}
// The Map popup: an event's hex maps (data/hexmaps.json), each cell drawn with the energy it costs to open and what it
// gives (its main item) or opens (a stage). Cells are axial hex coordinates {x, y}, drawn flat-top with y going up, as
// in the game (x + 1 is a column right and half a cell down). Picking a cell
// lists all of it below the map.
// hexView: the part of the map shown (an SVG viewBox), moved by zooming and dragging; hexFull: the whole map.
let hexMap = 0, hexCell = null, hexView = null, hexFull = null;
const hexLocked = (c, now = Date.now()) => !!c.open && Date.parse(c.open) > now;   // time gated: can't be opened yet
const HEX_R = 34, hexAt = c => [1.5 * HEX_R * c.x, -Math.sqrt(3) * HEX_R * (c.y + c.x / 2)];   // a cell's centre in the drawing
// "Show map": the map's picture (hexart.json) with the cells where the game puts them. The simple drawing turned by the
// grid's tilt, scaled to the picture's hex size and moved to its cell (0, 0); x, y, r in 1/100 px, rot in 1/100 degree.
let hexArtOn = localStorage.getItem("tkfm-hexart") === "1";
const hexArtOf = (e, mi) => hexArtOn && EV_HEXART?.[e.code]?.[mi] || null;
const hexArtXY = (a, c) => { const t = a.rot / 100 * Math.PI / 180, [px, py] = hexAt(c), k = a.r / 100 / HEX_R;
  return [a.x / 100 + k * (px * Math.cos(t) - py * Math.sin(t)), a.y / 100 + k * (px * Math.sin(t) + py * Math.cos(t))]; };
const hexXY = (e, mi, c) => { const a = hexArtOf(e, mi); return a ? hexArtXY(a, c) : hexAt(c); };   // a cell's centre in the drawing shown
// The first cell with potions not claimed yet, the fewest steps from the start (the cost 0 cell), and its map.
function hexFirstPot(e, inp) {
  const got = inp.mapGot || [];
  for (const [mi, cells] of (EV_HEX?.[e.code] || []).entries()) {
    const key = c => c.x + "," + c.y, byKey = new Map(cells.map(c => [key(c), c]));
    const start = cells.find(c => !c.cost) || cells[0], seen = new Set([key(start)]), queue = [start];
    while (queue.length) {
      const c = queue.shift(), p = cellPots(c);
      if (!got.includes(c.id) && !hexLocked(c) && p.small + p.medium + p.large) return { mi, c };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) {
        const n = byKey.get((c.x + dx) + "," + (c.y + dy)); if (n && !seen.has(key(n))) { seen.add(key(n)); queue.push(n); }
      }
    }
  }
  return null;
}
const hexStageOf = id => { for (const ev of evCache?.list || []) { const s = (ev.stages || []).find(s => s.id === id); if (s) return s; } return null; };
const hexStageName = id => { const s = hexStageOf(id), n = s && (s.name?.[curLang()] || s.name?.en); return n || ["#" + id, ""]; };
function hexDlgHtml(e) {
  const maps = EV_HEX?.[e.code] || [], mi = Math.min(hexMap, maps.length - 1), cells = maps[mi] || [], now = Date.now();
  const R = HEX_R, H = Math.sqrt(3) * R / 2, art = hexArtOf(e, mi), at = c => hexXY(e, mi, c);
  const xs = cells.map(c => at(c)[0]), ys = cells.map(c => at(c)[1]);
  const pad = art ? art.r / 100 * 1.6 : 0;   // on the picture: the cells and a bit of the art around them
  const [x0, y0, vw, vh] = art ? [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad]
    : [Math.min(...xs) - R - 4, Math.min(...ys) - H - 4, Math.max(...xs) - (Math.min(...xs) - R - 4) + R + 4, Math.max(...ys) - (Math.min(...ys) - H - 4) + H + 4];
  hexFull = [x0, y0, vw, vh];
  // on the picture: each cell turned by the grid's tilt and scaled to its hexes; its text and icons kept upright
  const deg = art ? art.rot / 100 : 0, k = art ? art.r / 100 / R : 1;
  const place = (x, y) => art ? `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${deg}) scale(${k.toFixed(4)})` : `translate(${x.toFixed(1)},${y.toFixed(1)})`;
  const corners = [0, 1, 2, 3, 4, 5].map(i => { const a = Math.PI / 3 * i; return [(R - 1.5) * Math.cos(a), (R - 1.5) * Math.sin(a)]; });
  const pts = corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const pointsOf = c => c.rewards.filter(r => r[0] === 9).reduce((s, r) => s + r[2], 0);
  const cell = c => {
    const [x, y] = at(c), gate = c.open ? Date.parse(c.open) : 0, locked = gate > now;
    const cls = c.stage ? "hexstage" : !c.cost ? "hexstart" : c.cost <= 10 ? "hexc1" : c.cost <= 20 ? "hexc2" : "hexc3";
    const main = c.rewards.find(r => r[0] !== 9), p = main && rewardParts([0, ...main]);
    const mid = c.stage ? `<text class="hexlab" y="8">${esc(hexStageName(c.stage)[0])}</text>`
      : p?.src ? `<image href="${p.src}" x="-12" y="-6" width="24" height="24"/>`
      : pointsOf(c) ? `<text class="hexlab" y="8">${nf(pointsOf(c))}</text>` : "";
    // a time gate: its day on the cell, the outline dashed until it opens
    const day = gate ? new Date(gate).toLocaleDateString(document.documentElement.lang, { month: "numeric", day: "numeric" }) : "";
    return `<g class="hexcell ${cls}${gate ? " hexgate" : ""}${locked ? " hexlock" : ""}${got.includes(c.id) ? " hexgot" : ""}${c.id === hexCell ? " on" : ""}" data-hexcell="${c.id}" transform="${place(x, y)}">
      <polygon points="${pts}"/>${art ? `<g transform="rotate(${-deg})">` : ""}${c.cost ? `<text class="hexcost" x="-7" y="-13">${c.cost}</text><image href="img/energy.webp" x="${-6 + String(c.cost).length * 4}" y="-27" width="16" height="16"/>` : ""}${mid}${gate ? `<text class="hexdate" y="23">⏱ ${esc(day)}</text>` : ""}${got.includes(c.id) ? `<text class="hexdone" y="14">✓</text>` : ""}${art ? "</g>" : ""}</g>`;
  };
  const sel = cells.find(c => c.id === hexCell), got = evInputs(e).mapGot || [];
  const hasPot = c => { const p = cellPots(c); return p.small + p.medium + p.large > 0; };
  const detail = !sel ? `<p class="muted">${tx("hex.pick")}</p>` : `<div class="hexinfo">
    <div><b>${sel.cost ? tx("hex.cost", { n: nf(sel.cost) }) : tx("hex.start")}</b></div>
    ${sel.stage ? `<div>${tx("hex.opens", { s: esc(hexStageName(sel.stage).filter(Boolean).join(" · ")) })}</div>` : ""}
    ${sel.need ? `<div class="muted">${tx("hex.needs", { s: esc(hexStageName(sel.need)[0]) })}</div>` : ""}
    ${sel.open ? `<div class="${Date.parse(sel.open) > now ? "hexgatetxt" : "muted"}">${tx(Date.parse(sel.open) > now ? "hex.from" : "hex.opened", { when: evWhen(Date.parse(sel.open)) })}</div>` : ""}
    ${sel.rewards.length ? `<div class="evrews">${sel.rewards.map(r => `<span class="evrew">${rewardHtml([0, ...r])}</span>`).join("")}</div>` : ""}
    <div class="${got.includes(sel.id) ? "hexclaimtxt" : hexLocked(sel) ? "hexgatetxt" : "muted"}">${tx(got.includes(sel.id) ? "hex.got" : hexLocked(sel) ? "hex.locked" : hasPot(sel) ? "hex.getPot" : "hex.get")}</div></div>`;
  const total = cells.reduce((s, c) => s + c.cost, 0), pts2 = cells.reduce((s, c) => s + pointsOf(c), 0);
  // the map's stages played once each: their energy, turned into points at the event's rate
  const stIds = [...new Set(cells.filter(c => c.stage).map(c => c.stage))];
  const stE = stIds.reduce((s, id) => s + (+hexStageOf(id)?.energy || 0), 0), stP = Math.round(stE * evRate(e));
  // the time gates: when each opens, and how many cells
  const gm = new Map(); for (const c of cells) if (c.open) { const t = Date.parse(c.open); gm.set(t, (gm.get(t) || 0) + 1); }
  const gates = [...gm].sort((a, b) => a[0] - b[0]);
  const left = cells.filter(c => !got.includes(c.id) && !hexLocked(c, now)).length;   // cells "Claim all" would claim
  // Simple / Full: the plain drawing, or the cells on the map's picture (maps that have one)
  const artToggle = EV_HEXART?.[e.code]?.[mi] ? `<span class="hexmode" role="group" title="${esc(tx("hex.art.title"))}">${[["0", "hex.simple"], ["1", "hex.full"]].map(([v, k]) =>
    `<button type="button" data-hexart="${v}" class="${(v === "1") === hexArtOn ? "on" : ""}" aria-pressed="${(v === "1") === hexArtOn}">${tx(k)}</button>`).join("")}</span>` : "";
  return `<div class="mishead"><h3>${tx("hex.title")}</h3>${artToggle}<button type="button" class="hexall" data-hexall${left ? "" : " disabled"} title="${esc(tx("hex.all.title"))}">${tx(left ? "hex.all" : "hex.allDone")}</button><button type="button" class="evx" data-misclose title="${esc(tx("mis.close"))}" aria-label="${esc(tx("mis.close"))}">×</button></div>
    ${maps.length > 1 ? `<div class="evmistabs">${maps.map((_, i) => `<button type="button" class="${i === mi ? "on" : ""}" data-hexmap="${i}">${tx("hex.map", { n: i + 1 })}</button>`).join("")}</div>` : ""}
    <p class="muted evnote">${tx("hex.total", { e: nf(total), n: cells.length, p: nf(pts2), unit: esc(evUnit(e)) })}${stE ? ` ${tx("hex.stages", { s: stIds.length, e: nf(stE), p: nf(stP), unit: esc(evUnit(e)) })} <b>${tx("hex.sum", { e: nf(total + stE), p: nf(pts2 + stP), unit: esc(evUnit(e)) })}</b>` : ""}</p>
    ${gates.length ? `<p class="muted evnote">${tx("hex.gates", { list: gates.map(([t, n]) => `<span class="${t > now ? "hexgatetxt" : ""}">${esc(evWhen(t))} (${n})</span>`).join(", ") })}</p>` : ""}
    <div class="hexwrap"><div class="hexzoom"><button type="button" data-hexzoom="in" title="${esc(tx("hex.zoomIn"))}" aria-label="${esc(tx("hex.zoomIn"))}">+</button><button type="button" data-hexzoom="out" title="${esc(tx("hex.zoomOut"))}" aria-label="${esc(tx("hex.zoomOut"))}">−</button><button type="button" data-hexzoom="fit" title="${esc(tx("hex.zoomFit"))}" aria-label="${esc(tx("hex.zoomFit"))}">⤢</button></div>
    <svg class="hexsvg${art ? " hexonart" : ""}" viewBox="${(hexView || (hexFull = [x0, y0, vw, vh])).map(v => v.toFixed(1)).join(" ")}">${art ? `<image href="img/maps/${esc(art.pic)}.webp" x="0" y="0" width="${art.w}" height="${art.h}"/>` : ""}${cells.map(cell).join("")}</svg></div>
    <div class="hexdetail">${detail}</div>`;
}
// A map cell claimed (mapGot): its potions go to storage. Unclaimed: they come back out of storage and are still to
// earn; the ones storage no longer has were used, so their points come off the estimate (bonus).
function hexClaim(e, id) {
  const list = evInputs(e).mapGot || [], had = list.includes(id), cell = evMapCells(e).find(x => x.id === id);
  if (!had && hexLocked(cell)) {   // still time gated: no claim, a shake
    document.querySelector(`#hexDlg [data-hexcell="${id}"] polygon`)?.animate([{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 250 });
    return false;
  }
  claimPots(e, cellPots(evMapCells(e).find(x => x.id === id)), had, null, { mapGot: had ? list.filter(x => x !== id) : [...list, id] });
}
// "Claim all": every cell of the map shown that's open (not time gated) and not claimed yet, their potions to storage
function hexClaimAll(e, b) {
  const maps = EV_HEX?.[e.code] || [], cells = maps[Math.min(hexMap, maps.length - 1)] || [], list = evInputs(e).mapGot || [];
  const add = cells.filter(c => !list.includes(c.id) && !hexLocked(c)); if (!add.length) return;
  const p = { small: 0, medium: 0, large: 0 }; for (const c of add) { const q = cellPots(c); for (const k in p) p[k] += q[k]; }
  if (p.small + p.medium + p.large) potBurst(b);
  claimPots(e, p, false, null, { mapGot: [...list, ...add.map(c => c.id)] });
}
// Zoom (wheel, pinch, the + − buttons) and pan (drag) the map by moving its viewBox. A drag isn't a click on a cell.
// A potion used: a copy of its picture grows and fades over it, and sparks fly out.
function potBurst(b) {
  const img = b.querySelector("img"); if (!img || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = img.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ghost = img.cloneNode(); ghost.className = "evburst";
  Object.assign(ghost.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  document.body.appendChild(ghost);
  ghost.animate([{ transform: "scale(1)", opacity: 1 }, { transform: "scale(2.2)", opacity: .9, offset: .6 }, { transform: "scale(2.8)", opacity: 0 }], { duration: 450, easing: "ease-out" }).onfinish = () => ghost.remove();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI * 2 * i / 10 + Math.random() * .4, d = 28 + Math.random() * 22, sp = document.createElement("span");
    sp.className = "evspark"; Object.assign(sp.style, { left: cx + "px", top: cy + "px" });
    document.body.appendChild(sp);
    sp.animate([{ transform: "translate(-50%, -50%) scale(1)", opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) scale(.3)`, opacity: 0 }],
      { duration: 380, delay: 220, easing: "ease-out", fill: "backwards" }).onfinish = () => sp.remove();
  }
}
// The popup to claim the event missions' potions one by one: the missions with potions not closed yet, claimed or not.
function misClaimHtml(e) {
  const got = evOpt().inv.misGot || [], h = evHard(e), now = Date.now();
  const list = [...evMissions(e), ...(h ? evMissions(h) : [])].filter(m => !(m.end <= now) && Object.values(misPots(m)).some(Boolean));
  const name = m => esc(m.name?.[curLang()] || m.name?.en || "#" + m.id);
  return `<div class="mishead"><h3>${tx("ev.mis.claimTitle")}</h3><button type="button" class="evx" data-misclose title="${esc(tx("mis.close"))}" aria-label="${esc(tx("mis.close"))}">×</button></div>
    <p class="muted evnote">${tx("ev.mis.claimPick")}</p>
    <div class="mislist"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.mission")}</th><th class="l">${tx("ev.th.reward")}</th><th></th></tr></thead>
    <tbody>${list.map(m => { const done = got.includes(m.id);
      return `<tr class="${done ? "evmisdone" : ""}"><td class="l">${name(m)}${m.end && m.end !== e.end ? `<div class="muted evmiswhen">${esc(tx("ev.mis.until", { when: evWhen(m.end) }))}</div>` : ""}</td>
        <td class="l"><span class="evrew">${rewardHtml([0, ...m.reward])}</span></td>
        <td>${misClaimBtn(m)}</td></tr>`; }).join("")}</tbody></table></div>`;
}
// a mission's claim button pressed (in a popup): its potions into storage, or back out
function misClaimToggle(b) {
  const e = evSel(), id = +b.dataset.misclaimone, list = evOpt().inv.misGot || [], had = list.includes(id), m = EV_MISSIONS.find(x => x.id === id);
  if (!e || !m) return;
  if (!had) potBurst(b);
  claimPots(e, misPots(m), had, { misGot: had ? list.filter(x => x !== id) : [...list, id] });
}
function misClaimShow(e) {
  let d = $("misClaimDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "misClaimDlg"; d.className = "misdlg"; document.body.appendChild(d);
    d.addEventListener("click", ev => {
      if (ev.target === d || ev.target.closest("[data-misclose]")) return d.close();
      const b = ev.target.closest("[data-misclaimone]"); if (!b) return;
      misClaimToggle(b); d.innerHTML = misClaimHtml(evSel());
    });
  }
  d.innerHTML = misClaimHtml(e);
  if (!d.open) d.showModal();
}
function hexSetView(d, v) {
  const [fx, fy, fw, fh] = hexFull, w = Math.min(fw * 1.5, Math.max(fw / 10, v[2])), h = w * fh / fw;
  const cx = Math.min(fx + fw, Math.max(fx, v[0] + v[2] / 2)), cy = Math.min(fy + fh, Math.max(fy, v[1] + v[3] / 2));   // the centre stays on the map
  hexView = [cx - w / 2, cy - h / 2, w, h];
  d.querySelector(".hexsvg")?.setAttribute("viewBox", hexView.map(x => x.toFixed(1)).join(" "));
}
function hexZoom(d, f, px, py) {   // by f around a screen point (the middle of the map when none)
  const svg = d.querySelector(".hexsvg"); if (!svg) return;
  const v = hexView || hexFull, m = svg.getScreenCTM(), r = svg.getBoundingClientRect();
  const sx = ((px ?? r.left + r.width / 2) - m.e) / m.a, sy = ((py ?? r.top + r.height / 2) - m.f) / m.d;
  hexSetView(d, [sx - (sx - v[0]) * f, sy - (sy - v[1]) * f, v[2] * f, v[3] * f]);
}
function hexShow(e, focusPot = false) {
  let d = $("hexDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "hexDlg"; d.className = "misdlg hexdlg"; document.body.appendChild(d);
    let dragged = false;
    const pts = new Map();   // the pointers down on the map: id -> [x, y]
    d.addEventListener("wheel", ev => { if (!ev.target.closest(".hexsvg")) return; ev.preventDefault(); hexZoom(d, Math.exp(ev.deltaY * 0.0015), ev.clientX, ev.clientY); }, { passive: false });
    d.addEventListener("pointerdown", ev => { if (ev.target.closest(".hexsvg")) { pts.set(ev.pointerId, [ev.clientX, ev.clientY]); dragged = false; } });
    d.addEventListener("pointermove", ev => {
      const p = pts.get(ev.pointerId); if (!p) return;
      const svg = d.querySelector(".hexsvg"), m = svg.getScreenCTM(), v = hexView || hexFull;
      if (pts.size === 1) {
        const dx = ev.clientX - p[0], dy = ev.clientY - p[1];
        if (!dragged && Math.hypot(dx, dy) < 5) return;   // not yet a drag: still a click
        if (!dragged) { dragged = true; svg.setPointerCapture(ev.pointerId); }
        hexSetView(d, [v[0] - dx / m.a, v[1] - dy / m.d, v[2], v[3]]);
      } else {   // two fingers: zoom by how much they spread, around their middle
        const [a, b] = [...pts.entries()].map(([id, q]) => id === ev.pointerId ? [ev.clientX, ev.clientY] : q), [c, e2] = [...pts.values()];
        const d0 = Math.hypot(c[0] - e2[0], c[1] - e2[1]), d1 = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (d0 && d1) hexZoom(d, d0 / d1, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        dragged = true;
      }
      pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
    });
    const up = ev => pts.delete(ev.pointerId);
    d.addEventListener("pointerup", up); d.addEventListener("pointercancel", up);
    d.addEventListener("click", ev => {
      if (dragged) { dragged = false; return; }
      if (ev.target === d || ev.target.closest("[data-misclose]")) return d.close();
      const tg = ev.target.closest("[data-hexart]");
      if (tg) {   // Show map: the picture on or off, the view back to the whole map, the picked cell kept
        if ((tg.dataset.hexart === "1") === hexArtOn) return;
        hexArtOn = tg.dataset.hexart === "1"; localStorage.setItem("tkfm-hexart", hexArtOn ? "1" : "0");
        hexView = null; d.innerHTML = hexDlgHtml(evSel()); return;
      }
      const z = ev.target.closest("[data-hexzoom]");
      if (z) { const k = z.dataset.hexzoom; return k === "fit" ? hexSetView(d, hexFull) : hexZoom(d, k === "in" ? 0.7 : 1 / 0.7); }
      const m = ev.target.closest("[data-hexmap]"), c = ev.target.closest("[data-hexcell]"), all = ev.target.closest("[data-hexall]");
      if (all) hexClaimAll(evSel(), all);
      else if (c && +c.dataset.hexcell === hexCell) { if (hexClaim(evSel(), hexCell) === false) return; }   // the picked cell again: claimed, or back
      else if (m) { hexMap = +m.dataset.hexmap; hexCell = null; hexView = null; }
      else if (c) hexCell = +c.dataset.hexcell; else return;
      d.innerHTML = hexDlgHtml(evSel());   // the view (hexView) stays
    });
  }
  hexMap = 0; hexCell = null; hexView = null;
  // from the Map rewards line: picked and zoomed in on the first potion still to claim
  const f = focusPot && hexFirstPot(e, evInputs(e));
  if (f) { hexMap = f.mi; hexCell = f.c.id; }
  d.innerHTML = hexDlgHtml(e);
  if (!d.open) d.showModal();
  if (f) { const [x, y] = hexXY(e, hexMap, f.c), w = hexFull[2] / 3, h = w * hexFull[3] / hexFull[2]; hexSetView(d, [x - w / 2, y - h / 2, w, h]); }
}

function loginShow() {
  let d = $("loginDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "loginDlg"; d.className = "misdlg"; document.body.appendChild(d);
    d.addEventListener("click", e => {
      if (e.target === d || e.target.closest("[data-misclose]")) return d.close();
      const b = e.target.closest("[data-login]"); if (b) { loginSel = b.dataset.login; d.innerHTML = loginDlgHtml(); }
      const day = e.target.closest("[data-loginday]");
      if (day) {   // a day checked or unchecked: drawn again where it was
        const on = loginBoards().find(x => x.key === loginSel) || loginBoards()[0], top = d.querySelector(".logindays")?.scrollTop, at = d.scrollTop;
        loginToggle(on.key, +day.dataset.loginday);
        d.innerHTML = loginDlgHtml();
        if (top) d.querySelector(".logindays").scrollTop = top;
        d.scrollTop = at; d.querySelector(`[data-loginday="${day.dataset.loginday}"]`)?.focus({ preventScroll: true });
      }
    });
  }
  d.innerHTML = loginDlgHtml();
  if (!d.open) d.showModal();
  if (!EV_LOGINS) gameJson("logins").then(l => { EV_LOGINS = l; if (d.open) d.innerHTML = loginDlgHtml(); })
    .catch(err => console.warn("Login data failed:", err));
}

function shopCard(e) {
  const inp = evInputs(e);
  const tabs = (e.shop || []).map(t => ({ key: String(t.currency), currency: t.currency,
    items: t.items.map((r, i) => [...r, t.currency, i]).filter(r => r[4]) })).filter(t => t.items.length);
  const inf = (e.shop || []).flatMap(t => t.items.map(r => [...r, t.currency]).filter(r => !r[4]));
  if (inf.length) tabs.push({ key: "inf", items: inf });
  if (!tabs.length) return "";
  const cur = id => rewardIco(rewardParts([0, 4, id, 0]), true);
  const curName = id => rewardParts([0, 4, id, 0]).name.replace(/ × \S+$/, "");
  const on = tabs.find(t => t.key === evShopTab[e.code]) || tabs[0];
  const dw = Math.max(1, ...on.items.map(r => String(r[4]).length));   // every stock box as wide as the widest
  // a row's stock: what the player says is left, else the game's
  const left = r => { const v = inp.stock[r[5] + ":" + r[6]]; return v === undefined || v === "" ? r[4] : Math.min(+v, r[4]); };
  return `<section class="evcard evrewards evshop" data-pane="shop"><h3>${tx("ev.h.shop")}</h3>
    <div class="evshoptabs" role="tablist">${tabs.map(t => { const name = esc(t.currency ? curName(t.currency) : tx("ev.shop.inf"));
      return `<button role="tab" class="evshoptab${t === on ? " on" : ""}" data-evshop="${t.key}" aria-selected="${t === on}" title="${name}" aria-label="${name}">${t.currency ? cur(t.currency) : "<b>∞</b>"}</button>`; }).join("")}</div>
    ${on.currency ? `<label class="evf evwallet"><span>${tx("ev.shop.have")}</span><span class="evin">${spin(num("wallet", on.currency === evCurId(e) ? evEstimate(e, inp) : inp.wallet[on.currency] ?? "", `data-evwallet="${on.currency}" class="wide"`))}${cur(on.currency)}</span></label>` : ""}
    <div class="evrewscroll"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.item")}</th><th>${tx("ev.th.price")}</th>${on.currency ? `<th>${tx("ev.th.stock")}</th>` : ""}</tr></thead>
      <tbody>${on.items.map(r => { const [kind, id, amount, price, stock, c, i] = r;
        const key = c + ":" + i, tg = on.currency ? tgtBtn(key, inp.targets.includes(key)) : "";
        return `<tr><td class="l"><span class="evrew">${tg}${rewardHtml([0, kind, id, amount])}</span></td>
        <td><span class="evprice">${nf(price)}${cur(c)}</span></td>${on.currency ? `<td>${spin(num("stock", left(r), `data-evstock="${c}:${i}" max="${stock}" class="evstock" style="--d:${dw}" title="${esc(tx("ev.shop.stock", { n: nf(stock) }))}"`))}</td>` : ""}</tr>`; }).join("")}</tbody></table></div>
    ${on.currency ? `<p class="muted evnote" id="evShopTot" data-cur="${on.currency}">${shopTotal(e, on)}</p>` : ""}
  </section>`;
}
// the button that makes a shop item a target, or stops it being one
const tgtBtn = (key, on) => { const t = esc(tx(on ? "ev.tgt.on" : evRerun(evSel() || {}) ? "ev.tgt.addT" : "ev.tgt.add"));
  return `<button type="button" class="evx evtgt${on ? " on" : ""}" data-evtarget="${key}" title="${t}" aria-label="${t}" aria-pressed="${on}">${on ? "✓" : "+"}</button>`; };
// what the stock left costs, and what's missing after the currency the player has
function shopTotal(e, t) {
  const inp = evInputs(e);
  const left = r => shopLeft(inp, r[5], r[6], r);
  const total = t.items.reduce((s, r) => s + r[3] * left(r), 0), have = evHave(e, inp, t.currency);
  return tx("ev.shop.total", { n: nf(total) }) + (have ? " " + (have >= total ? tx("ev.shop.enough") : tx("ev.shop.short", { n: nf(total - have) })) : "");
}

// Every stage of the event, chapter by chapter (the part of the label before "-": Match, Midwinter, Training):
// its energy, its first-clear rewards and what one run drops. The story stages that close the first chapter (the
// main track) are shown as its completion rewards. drops: [kind, id, amount, chance], chance 1 always, 2 common, 3 rare.
// rewards of the same kind and id added together: [kind, id, amount]
const sumRewards = rs => Object.values(rs.reduce((m, [k, id, n]) => { const key = k + ":" + id; m[key] = m[key] ? [k, id, m[key][2] + n] : [k, id, n]; return m; }, {}));
function stagesCard(e) {
  const st = e.stages || [];
  if (!st.length) return "";
  const label = s => (s.name?.[curLang()] || s.name?.en || [String(s.id), ""]);
  const chapters = [];
  for (const s of st) {
    const ch = label(s)[0].split("-")[0];
    const have = chapters.find(c => c.name === ch);   // a chapter's I and II stages come apart in the list
    if (have) have.stages.push(s); else chapters.push({ name: ch, stages: [s] });
  }
  // the chapters whose runs drop a shop currency (where the event is farmed) come first
  const cur = new Set((e.shop || []).map(t => t.currency));
  const farm = c => c.stages.some(s => s.drops.some(r => r[0] === 4 && cur.has(r[1])));
  const main = chapters[0];
  chapters.sort((a, b) => farm(b) - farm(a));
  const list = rs => rs.map(r => { const p = rewardParts([0, ...r]);   // the chance goes in the name's text, wrapping with it
    return `<span class="evrew">${rewardIco(p)}<span>${esc(p.name)}${r[3] > 1 ? ` <span class="muted">(${tx("ev.chance." + r[3])})</span>` : ""}</span></span>`; }).join("");
  const row = s => { const [lab, title] = label(s); return `<tr><td class="l"><b>${esc(lab)}</b><div class="muted evsub">${esc(title)}</div></td>
    <td>${s.energy ? nf(s.energy) + '<img class="evico" src="img/energy.webp" alt="">' : `<span class="muted">${tx("ev.st.story")}</span>`}</td>
    <td class="l" data-h="${esc(tx("ev.th.first"))}"><div class="evrews">${list(s.first)}</div></td><td class="l" data-h="${esc(tx("ev.th.run"))}"><div class="evrews">${list(s.drops)}</div></td></tr>`; };
  const body = chapters.map((c, i) => {
    let rows = c.stages, done = [];
    if (c === main) { let k = rows.length; while (k > 0 && !rows[k - 1].energy) k--; if (k > 0 && k < rows.length) { done = rows.slice(k); rows = rows.slice(0, k); } }
    return `<tr class="evch"><th class="l" colspan="4">${esc(c.name)}</th></tr>${rows.map(row).join("")}${done.length
      ? `<tr class="evdone"><td class="l" colspan="2"><b>${tx("ev.st.done")}</b></td><td class="l" colspan="2"><div class="evrews">${list(sumRewards(done.flatMap(s => s.first)))}</div></td></tr>` : ""}`;
  }).join("");
  const mapBtn = EV_HEX?.[e.code]?.length ? `<button type="button" class="evmisall" data-evhex>${tx("hex.btn")}</button>` : "";
  return `<section class="evcard evrewards evstages" data-pane="stages"><h3 class="evh3btn">${tx("ev.h.stages")}${mapBtn}</h3>
    <div class="evrewscroll"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.stage")}</th><th>${tx("ev.th.cost")}</th><th class="l">${tx("ev.th.first")}</th><th class="l">${tx("ev.th.run")}</th></tr></thead>
      <tbody>${body}</tbody></table></div>
  </section>`;
}

// ---------- Page ----------
const nf = n => Math.round(n).toLocaleString(curLang() === "jp" ? "ja" : curLang() === "sc" ? "zh-CN" : curLang() === "tc" ? "zh-TW" : curLang());
const evWhen = ms => new Date(ms).toLocaleString(document.documentElement.lang, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const num = (key, val, attrs = "") => `<input type="number" min="0" inputmode="numeric" data-ev="${key}" value="${esc(String(val ?? ""))}" ${attrs}>`;
// Touch screens get up and down arrows inside a number box (computers have the browser's own): see the spin code
// at the end of this file.
const spin = input => `<span class="evspin">${input}<span class="evarrows" aria-hidden="true"><button type="button" tabindex="-1" data-spin="1">▲</button><button type="button" tabindex="-1" data-spin="-1">▼</button></span></span>`;
// an icon after the box, for the fields whose label is the icon's name
const iconAfter = (input, icon) => `<span class="evin">${input}<img class="evico" src="img/${icon}.webp" alt=""></span>`;
const field = (label, input, title = "", icon = "") => `<label class="evf"${title ? ` title="${esc(title)}"` : ""}><span>${icon ? `<img class="evico" src="img/${icon}.webp" alt="">` : ""}${label}</span>${input}</label>`;

// Phones show one card at a time, picked from a row of tabs above them (one per card the page has);
// wider screens show every card and hide the tabs (see .evsubtabs in style.css).
let evPane = "energy";
const EV_PANES = ["energy", "points", "targets", "rewards", "items", "shop", "mats", "missions", "stages", "stars"];
function evPanes(cards) {
  const have = EV_PANES.filter(k => cards.includes(`data-pane="${k}"`));
  const on = have.includes(evPane) ? evPane : have[0];
  if (have.length < 2) return `<div class="evgrid">${cards}</div>`;   // a single card needs no tabs
  return `<nav class="evsubtabs" role="tablist">${have.map(k => `<button role="tab" data-evpane="${k}" class="${k === on ? "on" : ""}" aria-selected="${k === on}">${tx("ev.tab." + k)}</button>`).join("")}</nav>
  <div class="evgrid" data-show="${on}">${cards}</div>`;
}

const kindTxt = e => tx("ev.kind." + (evMulti(e) ? "multi" : evKind(e)), { rate: rateTxt(e) });
function evRender() {
  const box = $("evOut"); if (!box || state.view !== "ev") return;
  const st = evLoading ? tx("ev.loading") : evErr ? tx("ev.loadFail") : evCache ? tx("ev.updated", { when: evWhen(evCache.t) }) : "";
  const top = `<div class="row evtop"><span class="muted" id="evStatus">${esc(st)}</span><button type="button" class="evloginbtn" data-evlogins>${tx("login.btn")}</button></div>`;
  const e = evSel();
  if (!e && !evCache) { box.innerHTML = top; return; }
  if (!e) {
    const next = (evCache?.list || []).filter(x => x.type === "point" && x.start > Date.now()).sort((a, b) => a.start - b.start)[0];
    box.innerHTML = top + (evCache ? `<p class="muted">${tx("ev.none")}${next ? " " + tx("ev.next", { name: esc(evName(next)), when: evWhen(next.start) }) : ""}</p>` : "");
    return;
  }
  evTick();
  const o = evOpt(), inv = o.inv, inp = evInputs(e), act = evActive(), hard = evHard(e);
  const lang = curLang() === "ko" ? "kr" : curLang();
  // one banner per running point event (usually up to 3), then the coming ones greyed out; a banner opens that event
  const banners = `<div class="evbanners" role="tablist">${[...evRunning(), ...evUpcoming(), ...evEnded()].map(x => {
    const on = x.code === e.code, name = esc(evName(x)), soon = evSoon(x), over = evOver(x);
    // the game's banner in the page's language, then in English; until the dump has banners, tkfmdata's
    const img = x.banner
      ? `<img src="img/banners/${esc(x.banner)}_${curLang()}.webp" alt="${name}" onerror="if(this.dataset.en)this.replaceWith(this.alt);else{this.dataset.en=1;this.src='img/banners/${esc(x.banner)}_en.webp'}">`
      : `<img src="https://cdn.tkfmdata.com/event/banner/ln3${esc(x.code)}_${lang}.png" alt="${name}" onerror="this.replaceWith(this.alt)">`;
    const tip = soon ? `${name} · ${esc(tx("ev.starts", { when: evWhen(x.start) }))}` : over ? `${name} · ${esc(tx("ev.closes", { when: evWhen(evClose(x)) }))}` : name;
    return `<button role="tab" class="evbanner${on ? " on" : ""}${soon ? " soon" : ""}${over ? " over" : ""}" data-evsel="${esc(x.code)}" aria-selected="${on}" title="${tip}">${img}</button>`;
  }).join("")}</div>`;
  const info = [e.type === "hard" ? "" : kindTxt(e), evSoon(e) ? tx("ev.starts", { when: evWhen(e.start) }) : "", tx(evOver(e) ? "ev.ended" : "ev.ends", { when: evWhen(e.end) }), evOver(e) ? tx("ev.closes", { when: evWhen(evClose(e)) }) : "", hard ? tx(hard.start > Date.now() ? "ev.hardFrom" : "ev.hardOn", { when: evWhen(hard.start) }) : ""].filter(Boolean).join(" · ");
  const prev = evPrev(e);   // a comeback's overlapping point event, for the afterPrev toggle
  if (prev && evSoon(e) && inp.afterPrev == null) { evSave(null, { afterPrev: true }); inp.afterPrev = true; }
  const hasRew = evRewards(e).length > 0;   // with point rewards, their table replaces the targets one
  const milesRows = inp.miles.map((p, i) => `<tr><td class="l"><label><input type="radio" name="evGoal" data-evgoal="${i}"${i === inp.goal ? " checked" : ""}> ${num("mile", p, `data-i="${i}" class="pts" max="999999"`)}<span class="evmileico" id="evMi${i}"></span></label></td><td class="l" id="evMs${i}"></td><td><button class="evx" data-evdelmile="${i}" title="${esc(tx("ev.remove"))}" aria-label="${esc(tx("ev.remove"))}">×</button></td></tr>`).join("");
  // comebacks have no points: what the runs earn is the shop currency, planned in the Targets card
  const pointsCard = evRerun(e) ? "" : `
    <section class="evcard${hasRew ? " evrewards evpts" : ""}" data-pane="points"><h3>${tx("ev.h.points")}</h3>
      <div class="evfields">${field(tx("ev.in.cur"), `<span class="evin evunit">${spin(num("cur", evEstimate(e, inp), 'class="wide" id="evCur"'))}${evUnitIco(e)}<span>${esc(evUnit(e))}</span></span>`, tx("ev.in.cur.title"))}</div>
      <p class="muted evnote" id="evEst"></p>
      ${bonusHtml(e, inp)}
      ${hasRew ? rewardsTable(e) : `<table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.mile")}</th><th class="l">${tx("ev.th.status")}</th><th></th></tr></thead>
        <tbody>${milesRows}</tbody></table>
      <div class="row evadd">${num("newMile", "", `id="evNewMile" class="wide" placeholder="${esc(tx("ev.mile.ph"))}"`)}<button id="evAddMile">${tx("ev.mile.add")}</button></div>`}
    </section>`;
  const head = `<div class="evhead"><strong>${esc(evName(e))}</strong>
    <a href="https://tkfmdata.com/${lang}/event/?code=${encodeURIComponent(e.code)}" target="_blank" rel="noopener">TKFM Data Room ↗</a>
    <div class="muted" data-kind="${esc(e.type === "hard" ? "" : kindTxt(e))}">${esc(info)}</div></div>`;
  // a hard mode: only its star rewards
  if (e.type === "hard") { box.innerHTML = `${top}${banners}${head}${evPanes(starsCard(e) + missionsCard(e) + stagesCard(e))}`; return; }
  box.innerHTML = `${top}
  ${banners}
  ${head}
  ${evAfter(e, inp) ? `<p class="muted evnote">${tx("ev.after", { name: esc(evName(evAfter(e, inp))), end: evWhen(evAfter(e, inp).end) })}</p>`
    : evSoon(e) ? `<p class="muted evnote">${tx("ev.soon", { when: evWhen(e.start) })}</p>` : ""}
  <div class="evsum" id="evSum"></div>
  ${evPanes(`
    <section class="evcard" data-pane="energy"><h3>${tx("ev.h.energy")}</h3>
      <div class="evfields">
        ${field(tx("ev.in.pack"), `<input type="date" data-ev="inv.packEnd" value="${esc(inv.packEnd)}">`, tx("ev.in.pack.title"))}
        ${field(tx("ev.in.spend"), spin(num("inv.spend", inv.spend)), tx("ev.in.spend.title"))}
        ${field(tx("ev.in.energy"), iconAfter(spin(num("inv.energy", inv.energy, 'class="short"')), "energy"))}
        ${field(tx("ev.in.demonite"), iconAfter(spin(num("inv.demonite", inv.demonite, 'step="50" class="wide"')), "demonite"))}
        <div class="evpotrow">
        <fieldset class="evpots"><legend>${tx("ev.h.storage")} <span class="evlegendhint">${tx("ev.h.storage.hint")}</span></legend>
          <span class="evpot">${spin(num("inv.small", inv.small, `data-slow="10" aria-label="${esc(tx("ev.in.small"))}"`))}<button type="button" class="evuse" data-evuse="small" title="${esc(tx("ev.use", { pot: tx("ev.in.small") }))}"><img src="img/potion_small.webp" alt="${esc(tx("ev.use", { pot: tx("ev.in.small") }))}"></button></span>
          <span class="evpot">${spin(num("inv.medium", inv.medium, `data-slow="10" aria-label="${esc(tx("ev.in.medium"))}"`))}<button type="button" class="evuse" data-evuse="medium" title="${esc(tx("ev.use", { pot: tx("ev.in.medium") }))}"><img src="img/potion_medium.webp" alt="${esc(tx("ev.use", { pot: tx("ev.in.medium") }))}"></button></span>
          <span class="evpot">${spin(num("inv.large", inv.large, `data-slow="10" aria-label="${esc(tx("ev.in.large"))}"`))}<button type="button" class="evuse" data-evuse="large" title="${esc(tx("ev.use", { pot: tx("ev.in.large") }))}"><img src="img/potion_large.webp" alt="${esc(tx("ev.use", { pot: tx("ev.in.large") }))}"></button></span>
          <label class="evchk" title="${esc(tx("ev.auto.title"))}"><input type="checkbox" data-ev="inv.autoUse"${inv.autoUse ? " checked" : ""}> ${tx("ev.auto")}</label>
        </fieldset>
        </div>
        <div class="evpotlist" id="evPotList"></div>
        <div class="evpotrow">
        <label class="evpot evevent" title="${esc(tx("ev.in.other.title"))}"><span>${tx("ev.in.other")}</span>${spin(num("potExtra", evPotSplit(e, inp).extra, 'data-slow="10"'))}<img src="img/potion_large.webp" alt=""></label>
        </div>
        ${prev && prev.end > Date.now() ? `<label class="evchk" title="${esc(tx("ev.afterPrev.title", { name: evName(prev), when: evWhen(prev.end) }))}"><input type="checkbox" data-ev="afterPrev"${inp.afterPrev ? " checked" : ""}> ${tx("ev.afterPrev", { name: esc(evName(prev)) })}</label>` : ""}
      </div>
      <table class="putable evtable" id="evEnergy"></table>
    </section>
    ${pointsCard}
    ${!evRerun(e) ? (e.shop?.length ? `<section class="evcard evrewards evitems" data-pane="items"><h3>${tx("ev.h.items")}</h3><div id="evPlanOut"></div></section>` : "")
      : (e.shop || []).some(t => t.items.some(r => r[4])) ? `<section class="evcard evrewards evitems" data-pane="targets"><h3>${tx("ev.h.targets")}</h3>${tgtWallets(e)}<div id="evPlanOut"></div></section>` : ""}
    ${shopCard(e)}
    ${evRerun(e) ? matsCard(e, inp) : ""}
    ${missionsCard(e)}
    ${stagesCard(e)}`)}`;
  evResults();
}

// Only the computed parts, so typing in a box keeps its focus.
// A character reward: reached on the Points card, or bought in a comeback's shop (its stock lowered). A popup offers
// to add them to Obtained, or to raise their bond when they're owned (none at bond V). inp.charAsk: the rewards already
// asked about ("points:id", "shop:currency:row"); the first time, the points rewards reached by then count as asked,
// so an old event doesn't ask about them all at once.
const charQueue = [];
function evCharAsk(e, cur) {
  const inp = evInputs(e), rows = evRewards(e).filter(r => r[1] === 3), key = r => r[0] + ":" + r[2];
  if (!rows.length) return;
  // on a multiplier event, the ones not owned until now count from their points, also once they're in Obtained
  const from = l => evMulti(e) ? { bonusFrom: [...new Set([...inp.bonusFrom, ...l.map(r => r[2]).filter(id => !ownedAny(id))])] } : {};
  if (inp.charAsk == null) { const l = rows.filter(r => r[0] <= cur); return evSave(null, { charAsk: l.map(key), ...from(l) }); }
  const add = rows.filter(r => r[0] <= cur && !inp.charAsk.includes(key(r))); if (!add.length) return;
  evSave(null, { charAsk: [...inp.charAsk, ...add.map(key)], ...from(add) });
  for (const r of add) charQueue.push({ id: r[2], n: r[3], from: tx("ev.char.fromPoints", { p: nf(r[0]) }) });
  charNext();
}
// a comeback's shop row bought (its stock went down): ask once per row
function evCharShop(e, c, i, was, now) {
  const r = (e.shop || []).find(t => t.currency === c)?.items[i], k = `shop:${c}:${i}`, inp = evInputs(e);
  if (!r || r[0] !== 3 || !(now < was) || (inp.charAsk || []).includes(k)) return;
  evSave(null, { charAsk: [...(inp.charAsk || []), k] });
  charQueue.push({ id: r[1], n: (was - now) * (r[2] || 1), from: tx("ev.char.fromShop") });
  charNext();
}
// the next character in the queue, if no popup is open; one already at bond V is skipped
function charNext() {
  let d = $("charDlg"); if (d?.open) return;
  let q, c, owned, b;
  for (;;) {
    q = charQueue.shift(); if (!q) return;
    c = byId.get(q.id); owned = state.sets.some(s => s.ids.includes(q.id)); b = bondOf(q.id);
    if (c && !(owned && b >= 5)) break;
  }
  const n = Math.max(1, q.n || 1), to = Math.min(5, owned ? b + n : n), steps = owned ? to - b : to;
  if (!d) {
    d = document.createElement("dialog"); d.id = "charDlg"; d.className = "misdlg chardlg"; document.body.appendChild(d);
    d.addEventListener("click", ev => {
      if (ev.target === d || ev.target.closest("[data-misclose]")) return d.close();
      const y = ev.target.closest("[data-charyes]"); if (!y) return;
      for (let i = 0; i < +y.dataset.steps; i++) changeBond(+y.dataset.charyes, 1);   // the first adds to Obtained when not owned
      d.close();
    });
    d.addEventListener("close", () => setTimeout(charNext));
  }
  const name = esc(nameOf(c));
  d.innerHTML = `<div class="mishead"><h3>${tx("ev.char.title")}</h3><button type="button" class="evx" data-misclose title="${esc(tx("mis.close"))}" aria-label="${esc(tx("mis.close"))}">×</button></div>
    <div class="charask"><span class="evrew">${rewardHtml([0, 3, q.id, 1])}</span>
    <p>${tx("ev.char.got", { name, from: q.from })} ${tx(owned ? "ev.char.bond" : "ev.char.add", { from: roman(b), to: roman(to) })}</p></div>
    <div class="charbtns"><button type="button" class="charyes" data-charyes="${q.id}" data-steps="${steps}">${tx(owned ? "ev.char.bondYes" : "ev.char.addYes", { to: roman(to) })}</button><button type="button" data-misclose>${tx("ev.char.no")}</button></div>`;
  d.showModal();
}
function evResults() {
  const e = evSel(); if (!e || !$("evSum")) return;
  // potions handed out since: show the new counts, except in the box being typed in
  if (evTick()) {
    const o = evOpt(), inp = evInputs(e);
    for (const [k, v] of [["inv.small", o.inv.small], ["inv.medium", o.inv.medium], ["inv.large", o.inv.large]]) {
      const box = document.querySelector(`#evOut [data-ev="${k}"]`); if (box && box !== document.activeElement) box.value = v;
    }
  }
  const r = evCalc(e);
  setTimeout(() => evCharAsk(e, r.cur));   // a character reward just reached: add them, or raise their bond
  // a potion source: its count per size, each with its icon
  const potsHtml = p => ["small", "medium", "large"].filter(k => p[k]).map(k => `<span class="evpotn"><img class="evico" src="img/potion_${k}.webp" alt="${esc(tx("ev.in." + k))}" title="${esc(tx("ev.in." + k))}">× ${p[k] < 0 ? "−" + nf(-p[k]) : nf(p[k])}</span>`).join("");
  const potRows = r.en.pots.filter(([, v]) => v);
  // the lines that open a popup: the login boards, the All missions popup on its weekly or event tab
  const POT_LINKS = { "ev.src.login": `data-evlogins title="${esc(tx("login.title"))}"`, "ev.src.weekly": `data-evmisall="weekly" title="${esc(tx("mis.title"))}"`,
    "ev.src.missions": `data-evmisall="event" title="${esc(tx("mis.title"))}"`, "ev.src.map": `data-evhex="pot" title="${esc(tx("hex.title"))}"`,
    "ev.src.points": `data-evgo="points" title="${esc(tx("ev.tab.points"))}"` };
  // the weekly missions' line: the day the player claims them
  const wd = weekDay(evOpt().inv), dayName = i => new Date(Date.UTC(2024, 0, 7 + i)).toLocaleDateString(document.documentElement.lang, { weekday: "short", timeZone: "UTC" });
  const weekSel = `<select class="evweekday" data-ev="inv.weekDay" title="${esc(tx("ev.in.weekDay"))}" aria-label="${esc(tx("ev.in.weekDay"))}">${[1, 2, 3, 4, 5, 6, 0].map(i => `<option value="${i}"${i === wd ? " selected" : ""}>${esc(dayName(i))}</option>`).join("")}</select>`;
  // ✓ once this week's are in (the claim day's reset passed, or taken early by "Claim all")
  const weekMark = weekPending(evOpt().inv) ? "" : `<span class="evweekgot" title="${esc(tx("ev.weekGot"))}" aria-label="${esc(tx("ev.weekGot"))}">✓</span>`;
  // the potions still to come, a line per source with its potions (no energy: the table below has the total)
  const canClaim = evClaimable(e);
  $("evPotList").innerHTML = potRows.length ? `<div class="evpothead"><span>${tx("ev.src.coming")}</span>${canClaim.any ? `<button type="button" class="evclaimbtn evclaimall" data-evclaimall title="${esc(tx("ev.claimAll.title"))}">${tx("ev.claimAll")}</button>` : ""}</div>${potRows.map(([k, , p, note]) =>
    `<div class="evpotsrc"${POT_LINKS[k] ? ` role="button" tabindex="0" ${POT_LINKS[k]}` : ""}><span>${tx(k)}${POT_LINKS[k] ? " ↗" : ""}${k === "ev.src.weekly" ? weekSel + weekMark : k === "ev.src.missions" ? `<button type="button" class="evclaimbtn" data-evmisclaim title="${esc(tx("ev.mis.claimAll.title"))}">${tx("ev.mis.claimAll")}</button>` : ""}${note ? `<span class="muted evsub">${esc(note)}</span>` : ""}</span><span class="evpotic">${potsHtml(p)}</span></div>`).join("")}` : "";
  $("evEnergy").innerHTML = r.en.rows.filter(([, v]) => v).map(([k, v, p, note]) => `<tr><td class="l">${tx(k)}${note ? `<div class="muted evsub">${esc(note)}</div>` : ""}</td><td class="evrw">${p ? potsHtml(p) : ""}</td><td>${v < 0 ? "−" + nf(-v) : nf(v)}</td></tr>`).join("")
    + `<tr class="evtot"><td class="l">${tx(r.en.from > Date.now() ? "ev.src.totalSoon" : "ev.src.total", { time: evLeft(r.en.ms) })}</td><td></td><td>${nf(r.free)}</td></tr>`;
  const typed = evTyped(e, r.inp), cur = evCurId(e), v = cur ? "C" : "";   // C: the texts for a comeback's currency
  // a multiplier event's team and rate follow the points and the target
  const bon = document.querySelector("#evOut .evbonus"), hd = document.querySelector("#evOut .evhead [data-kind]");
  if (bon) {
    const d = document.createElement("div"); d.innerHTML = bonusHtml(e, r.inp);
    if (d.firstElementChild.outerHTML !== bon.outerHTML) bon.replaceWith(d.firstElementChild);
    const k = kindTxt(e); if (hd && hd.dataset.kind !== k) { hd.textContent = hd.textContent.replace(hd.dataset.kind, k); hd.dataset.kind = k; }
  }
  // still the estimate: keep the boxes up to date, unless the player is typing in one
  for (const x of document.querySelectorAll(cur ? `#evOut [data-evwallet="${cur}"]` : "#evCur")) if (x !== document.activeElement) x.value = r.est;
  const est = $(cur ? "evCurEst" : "evEst");
  if (est) est.textContent = [typed != null ? tx("ev.estFrom" + v, { p: nf(typed), when: evWhen(r.inp.curT) }) : evFrom(e, r.inp) > Date.now() ? "" : tx("ev.est" + v, { when: evWhen(evFrom(e, r.inp)) }),
    +r.inp.bonus ? tx("ev.estPots" + v, { p: nf(evMulti(e) ? r.est - evEstimate(e, { ...r.inp, bonus: 0 }) : r.inp.bonus) }) : "", tx("ev.final" + v, { p: nf(evAdd(e, r.inp, r.cur, r.free)), rate: rateTxt(e) })].filter(Boolean).join(" ");
  const tot = $("evShopTot"), tab = tot && (e.shop || []).find(t => t.currency === +tot.dataset.cur);
  if (tab) tot.textContent = shopTotal(e, { currency: tab.currency, items: tab.items.map((x, i) => [...x, tab.currency, i]).filter(x => x[4]) });
  r.miles.forEach((m, i) => {
    const ico = $("evMi" + i); if (ico) ico.innerHTML = rewardIconsAt(e, m.p);
    const el = $("evMs" + i); if (!el) return;
    el.innerHTML = m.reached ? `<span class="gain">${tx("ev.ms.reached")}</span>`
      : !m.refills ? `<span class="gain">${tx("ev.ms.free")}</span>`
      : tx("ev.ms.refills", { n: nf(m.refills), d: nf(m.refills * REFILL_D), dico: demoIco() });
  });
  // reward status, worked out like the targets above; reached rewards go to the end of the list, in points order
  const body = document.querySelector("#evOut .evpoints tbody");
  if (body) {
    const rows = [...body.children];
    rows.forEach(tr => {
      const p = +tr.dataset.rewp, n = r.refillsFor(p), done = r.cur >= p;
      tr.classList.toggle("done", done);
      tr.querySelector(".evrewst").innerHTML = done ? `<span class="gain">${tx("ev.ms.reached")}</span>`
        : !n ? `<span class="gain">${tx("ev.ms.free")}</span>` : tx("ev.ms.refills", { n: nf(n), d: nf(n * REFILL_D), dico: demoIco() });
    });
    const sorted = rows.slice().sort((a, b) => a.classList.contains("done") - b.classList.contains("done") || a.dataset.rewp - b.dataset.rewp);
    if (sorted.some((tr, i) => tr !== rows[i])) body.append(...sorted);
  }
  const po = $("evPlanOut"); if (po) po.innerHTML = evRerun(e) ? targetsHtml(e, r) : itemsHtml(e, r);
  const mo = $("evMatOut"); if (mo) mo.innerHTML = matsHtml(e, r);
  // summary: demonite for the goal, then for the target items too
  const kTok = r.k - r.kPts, have = +r.inv.demonite || 0, total = r.k * REFILL_D, sum = [];
  if (r.goal) sum.push(r.goal.reached ? tx("ev.sum.reached", { p: nf(r.goal.p) }) : r.kPts ? tx("ev.sum.goal", { p: nf(r.goal.p), d: nf(r.kPts * REFILL_D), n: nf(r.kPts) }) : tx("ev.sum.goalFree", { p: nf(r.goal.p) }));
  if (kTok) sum.push(tx("ev.sum.items", { d: nf(kTok * REFILL_D), n: nf(kTok) }));   // only when they cost demonite
  if (total) sum.push(total > have ? `<span class="evwarn">${tx("ev.sum.short", { d: nf(total), have: nf(have) })}</span>` : tx("ev.sum.have", { d: nf(total), have: nf(have) }));
  $("evSum").innerHTML = sum.map(s => `<div>${s}</div>`).join("");
  evFitStages();
}
// On wider screens the Event stages and Mission rewards cards are as tall as the Energy card: their list scrolls
// within that height, and a short list keeps the empty room at the card's bottom.
function evFitStages() {
  const en = document.querySelector('#evOut [data-pane="energy"]'); if (!en) return;
  for (const card of document.querySelectorAll("#evOut :is(.evstages, .evmissions)")) {
    const sc = card.querySelector(".evrewscroll"); if (!sc) continue;
    sc.style.maxHeight = sc.style.height = "";
    if (innerWidth <= 700) continue;   // phones show one card at a time
    const rest = card.getBoundingClientRect().height - sc.getBoundingClientRect().height;
    const h = Math.max(150, en.getBoundingClientRect().height - rest) + "px";
    sc.style.maxHeight = h; if (card.matches(".evmissions")) sc.style.height = h;
  }
}
addEventListener("resize", () => evFitStages());
// the Items card: the targets and what they cost, the currency still to get, and the runs that get it
function itemsHtml(e, r) {
  const { targets, curs, noDrop, plan, energy } = r.items;
  if (!targets.length) return `<p class="muted evnote">${tx("ev.tgt.none")}</p>`;
  const ico = id => rewardIco(rewardParts([0, 4, id, 0]), true);
  const label = s => (s.name?.[curLang()] || s.name?.en || [String(s.id), ""]);
  const out = [`<div class="evrewscroll"><table class="putable evtable"><thead><tr><th class="l">${tx("ev.th.item")}</th><th>${tx("ev.th.stock")}</th><th>${tx("ev.th.price")}</th></tr></thead>
    <tbody>${targets.map(t => `<tr><td class="l"><span class="evrew">${tgtBtn(t.key, true)}${rewardHtml([0, t.r[0], t.r[1], t.r[2]])}</span></td><td>${nf(t.left)}</td><td><span class="evprice">${nf(t.r[3] * t.left)}${ico(t.c)}</span></td></tr>`).join("")}</tbody></table></div>`];
  out.push(`<table class="putable evtable evcurs"><thead><tr><th></th><th>${tx("ev.th.need")}</th><th>${tx("ev.shop.have")}</th><th>${tx("ev.th.get")}</th></tr></thead>
    <tbody>${Object.entries(curs).map(([c, x]) => `<tr><td class="l">${ico(+c)}</td><td>${nf(x.cost)}</td><td>${nf(x.have)}</td><td>${x.get ? nf(x.get) : `<span class="gain">✓</span>`}</td></tr>`).join("")}</tbody></table>`);
  for (const [c, x] of Object.entries(curs)) if (x.via) out.push(`<p class="muted evnote">${tx("ev.tgt.via", { n: nf(x.via.n), from: ico(x.via.from), m: nf(x.get), to: ico(+c) })}</p>`);
  for (const c of noDrop) out.push(`<p class="evwarn evnote">${tx("ev.tgt.noDrop", { ico: ico(c) })}</p>`);
  if (!plan.length) { if (!noDrop.length) out.push(`<p class="evnote">${tx("ev.tgt.enough")}</p>`); return out.join(""); }
  out.push(`<table class="putable evtable evruns"><thead><tr><th class="l">${tx("ev.th.stage")}</th><th>${tx("ev.th.runs")}</th><th>${tx("ev.th.cost")}</th></tr></thead>
    <tbody>${plan.map(p => { const [lab, title] = label(p.s); return `<tr><td class="l" title="${esc(title)}"><b>${esc(lab)}</b></td><td>× ${nf(p.n)}</td><td>${nf(p.n * p.e)}<img class="evico" src="img/energy.webp" alt=""></td></tr>`; }).join("")}
    <tr class="evtot"><td class="l">${tx("ev.tgt.total")}</td><td></td><td>${nf(energy)}<img class="evico" src="img/energy.webp" alt=""></td></tr></tbody></table>`);
  const left = r.free - energy;
  out.push(`<p class="muted evnote">${left >= 0 ? tx("ev.plan.left", { n: nf(left) }) : tx("ev.tgt.more", { n: nf(-left) })} ${tx("ev.tgt.only")}</p>`);
  return out.join("");
}
// the runs a plan takes, their energy, and what's left of the energy until the event ends
function runsHtml(plan, energy, free) {
  const label = s => (s.name?.[curLang()] || s.name?.en || [String(s.id), ""]);
  const left = free - energy;
  return `<table class="putable evtable evruns"><thead><tr><th class="l">${tx("ev.th.stage")}</th><th>${tx("ev.th.runs")}</th><th>${tx("ev.th.cost")}</th></tr></thead>
    <tbody>${plan.map(p => { const [lab, title] = label(p.s); return `<tr><td class="l" title="${esc(title)}"><b>${esc(lab)}</b></td><td>× ${nf(p.n)}</td><td>${nf(p.n * p.e)}<img class="evico" src="img/energy.webp" alt=""></td></tr>`; }).join("")}
    <tr class="evtot"><td class="l">${tx("ev.tgt.total")}</td><td></td><td>${nf(energy)}<img class="evico" src="img/energy.webp" alt=""></td></tr></tbody></table>
    <p class="muted evnote">${left >= 0 ? tx("ev.plan.left", { n: nf(left) }) : tx("ev.tgt.more", { n: nf(-left) })} ${tx("ev.tgt.only")}</p>`;
}
// The Targets card: the shop items the player picked, most wanted first. Each one's status counts it together with
// every target above it, so with too little energy the ones on top are the ones reached.
// The Targets card's top: the currency the player has, a box per limited shop's currency (the same as the shop's)
function tgtWallets(e) {
  const inp = evInputs(e), ico = id => rewardIco(rewardParts([0, 4, id, 0]), true);
  const cs = (e.shop || []).filter(t => t.items.some(r => r[4])).map(t => t.currency);
  return `<div class="evtgtcur">${cs.map(c => `<label class="evf evwallet"><span>${tx("ev.shop.have")}</span><span class="evin">${spin(num("wallet", c === evCurId(e) ? evEstimate(e, inp) : inp.wallet[c] ?? "", `data-evwallet="${c}" class="wide"`))}${ico(c)}</span></label>`).join("")}</div>${evCurId(e) ? `<p class="muted evnote" id="evCurEst"></p>` : ""}`;
}
function targetsHtml(e, r) {
  const { targets } = r.items;
  if (!targets.length) return `<p class="muted evnote">${tx("ev.tgt.noneT")}</p>`;
  const ico = id => rewardIco(rewardParts([0, 4, id, 0]), true);
  const keys = targets.map(t => t.key), last = targets.length - 1;
  const btn = (act, label, txt, off) => `<button type="button" class="evx evmv" ${act} title="${esc(tx(label))}" aria-label="${esc(tx(label))}"${off ? " disabled" : ""}>${txt}</button>`;
  const rows = targets.map((t, j) => {
    const p = j === last ? r.items : itemsPlan(e, { ...r.inp, targets: keys.slice(0, j + 1) });
    const own = p.noDrop.includes(t.c) || (p.curs[t.c]?.via && p.noDrop.includes(p.curs[t.c].via.from));
    const n = Math.max(0, Math.ceil((p.energy - r.free) / REFILL_E - 1e-9));
    const st = !t.left ? `<span class="gain">${tx("ev.tgt.sold")}</span>`   // all bought: the ones above don't matter
      : own ? `<span class="evwarn">${tx("ev.tgt.noFarm")}</span>`
      : !n ? `<span class="gain">${tx("ev.ms.free")}</span>` : tx("ev.ms.refills", { n: nf(n), d: nf(n * REFILL_D), dico: demoIco() });
    return `<tr${t.left ? "" : ` class="evtgtdone"`}><td class="evmvs">${btn(`data-evmove="${t.key}|-1"`, "ev.tgt.up", "▲", j === 0)}${btn(`data-evmove="${t.key}|1"`, "ev.tgt.down", "▼", j === last)}</td>
      <td class="l"><span class="evrew">${rewardHtml([0, t.r[0], t.r[1], t.r[2]])}</span><div class="muted evsub">${tx("ev.th.stock")} ${nf(t.left)} · <span class="evprice">${nf(t.r[3] * t.left)}${ico(t.c)}</span></div></td>
      <td class="l">${st}</td><td class="evtgtact"><span><button type="button" class="evx evbuy" data-evbuy="${t.key}" title="${esc(tx("ev.tgt.buy.title"))}" aria-label="${esc(tx("ev.tgt.buy"))}"${t.left ? "" : " disabled"}><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9" cy="19" r="1.6" fill="currentColor"/><circle cx="17" cy="19" r="1.6" fill="currentColor"/></svg></button>${btn(`data-evtarget="${t.key}"`, "ev.remove", "×")}</span></td></tr>`;
  });
  const out = [`<table class="putable evtable evtgts"><thead><tr><th></th><th class="l">${tx("ev.th.item")}</th><th class="l">${tx("ev.th.status")}</th><th></th></tr></thead><tbody>${[...rows.filter((_, j) => targets[j].left), ...rows.filter((_, j) => !targets[j].left)].join("")}</tbody></table>`,
    `<p class="muted evnote">${tx("ev.tgt.order")}</p>`];
  return out.join("");
}
// The materials card: what the comeback's stages drop besides its currency (discipline materials on Demon Rice),
// one line per element as the stages give them: the ones one stage drops together, lowest tier first. Each has a box
// for how many the player wants; then the runs that drop them for the least energy, worked out like the shop currency.
function matGroups(e) {
  const ids = matIds(e), groups = [];
  for (const x of evStages(e)) {
    const got = ids.filter(id => x.g[id]);
    if (!got.length) continue;
    const g = groups.find(g => got.some(id => g.includes(id)));
    if (g) { for (const id of got) if (!g.includes(id)) g.push(id); } else groups.push(got);
  }
  // potential materials come 3 to an element (30001-30003 wind...), evolution crystals 10 apart (31001-31003 fire...):
  // stages give those one or two at a time, so their lines go by element instead
  const elem = id => id >= 30001 && id <= 30015 ? "p" + Math.floor((id - 30001) / 3) : id >= 31000 && id < 32000 ? "c" + Math.floor(id / 10) : null;
  // the line a material goes in: its element where it has one, else its stage group
  const lines = new Map();
  groups.forEach((g, n) => { for (const id of g) { const k = elem(id) ?? "g" + n; lines.set(k, [...(lines.get(k) || []), id]); } });
  const byElem = [...lines.values()];
  return byElem.map(g => g.sort((a, b) => Math.floor(a / 100) - Math.floor(b / 100) || a - b));
}
// named for what they are: discipline (35xxx), potential (30xxx) or evolution (31xxx) materials
const matTitle = ids => ids.every(id => id >= 35000 && id < 36000) ? tx("res.h.disc") : ids.every(id => id >= 30000 && id < 31000) ? tx("res.h.pot")
  : ids.every(id => id >= 31000 && id < 32000) ? tx("res.h.evo") : tx("ev.h.mats");
// Discipline materials (35xxx) are planned by the exp they give: one box per element line, for the discipline exp the
// player wants from it. The tier is the id's hundreds (351xx, 352xx...), each giving the Resources planner's exp
// (100, 200, 500, 2000: the game's Item_C, checked by Dumper).
const isDisc = id => id >= 35000 && id < 36000;
const discExp = id => DISC_EXP[Math.floor(id / 100) % 10 - 1] || 0;
const heartIco = () => `<img class="evico evheart" src="img/heart.webp" alt="" title="${esc(tx("res.h.disc"))}">`;
// a reminder of what the 3 discipline rooms cost by rarity, and all 3 together (the Resources planner's figures)
const discRooms = () => `<div class="muted evnote evrooms"><div>${tx("ev.mat.rooms")}</div>${Object.entries(DISC_COST).map(([r, c]) =>
  `<div><img class="resrar" src="${rarIcon(r)}" alt="${r}" title="${r}"> ${c.map(nf).join(" / ")} · ${tx("res.all")}: ${nf(c.reduce((a, b) => a + b, 0))}</div>`).join("")}</div>`;
function matsCard(e, inp) {
  const groups = matGroups(e);
  if (!groups.length) return "";
  const name = id => rewardParts([0, 4, id, 0]).name.replace(/ × \S+$/, "");
  const ico = id => rewardIco(rewardParts([0, 4, id, 0]), true);
  const disc = groups.flat().every(isDisc);
  const rows = disc
    ? groups.map(g => `<tr><td class="l"><span class="evmatico">${g.map(ico).join("")}</span></td>
        <td><span class="evin">${spin(num("disc", inp.disc[g[0]] ?? "", `data-evdisc="${g[0]}" class="wide" step="100" aria-label="${esc(g.map(name).join(", "))}"`))}${heartIco()}</span></td></tr>`)
    : groups.map(g => `<tr>${g.map(id => `<td><div class="evmat">${ico(id)}${spin(num("mat", inp.mats[id] ?? "", `data-evmat="${id}" aria-label="${esc(name(id))}"`))}</div></td>`).join("")}</tr>`);
  return `<section class="evcard evrewards evmats" data-pane="mats"><h3>${matTitle(groups.flat())}</h3>
    <table class="putable evtable evmattable${disc ? " evdisc" : ""}"><tbody>${rows.join("")}</tbody></table>
    ${disc ? discRooms() : ""}
    <div id="evMatOut"></div>
  </section>`;
}
function matsHtml(e, r) {
  const groups = matGroups(e);
  let C, need, stages = evStages(e);
  if (groups.flat().every(isDisc)) {
    // each stage as the discipline exp it gives per element line
    const want = groups.filter(g => +r.inp.disc[g[0]] > 0);
    C = want.map(g => g[0]); need = want.map(g => +r.inp.disc[g[0]]);
    stages = stages.map(x => ({ ...x, g: Object.fromEntries(want.map(g => [g[0], g.reduce((t, id) => t + (x.g[id] || 0) * discExp(id), 0)])) }));
  } else {
    C = matIds(e).filter(id => +r.inp.mats[id] > 0); need = C.map(id => +r.inp.mats[id]);
  }
  if (!C.length) return `<p class="muted evnote">${tx(groups.flat().every(isDisc) ? "ev.mat.noneD" : "ev.mat.none")}</p>`;
  const plan = stageRuns(stages, C, need) || [];
  return runsHtml(plan, plan.reduce((t, p) => t + p.n * p.e, 0), r.free) + `<p class="muted evnote">${tx("ev.mat.apart")}</p>`;
}
const demoIco = () => `<img class="evico" src="img/demonite.webp" alt="${esc(tx("ev.in.demonite"))}" title="${esc(tx("ev.in.demonite"))}">`;
const evLeft = ms => { const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5); return tx("ev.left", { d, h }); };

// ---------- Inputs ----------
document.addEventListener("input", e => {
  const k = e.target.dataset?.ev; if (!k || !e.target.closest("#evOut")) return;
  const v = e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" ? (e.target.value === "" ? "" : +e.target.value) : e.target.value;
  if (k === "newMile") return;
  if (k === "stock" || k === "wallet") {   // the shop: stock left, currency owned
    const ev = evSel(), inp = evInputs(ev), d = e.target.dataset;
    if (k === "stock") {
      const [c, i] = d.evstock.split(":").map(Number), row = (ev.shop || []).find(t => t.currency === c)?.items[i];
      const was = row ? shopLeft(inp, c, i, [...row, c, i]) : 0;
      evShopMove(ev, inp, d.evstock, v);
      if (v !== "") evCharShop(ev, c, i, was, +v);   // a character bought: add them, or raise their bond
    }
    else {
      // a comeback's own currency is typed like the points: the estimate goes on from here
      const paid = Object.fromEntries(Object.entries(inp.paid || {}).filter(([key]) => !key.startsWith(d.evwallet + ":")));   // counted in what was typed
      evSave(null, { wallet: { ...inp.wallet, [d.evwallet]: v }, paid, ...(+d.evwallet === evCurId(ev) ? { curT: Date.now(), bonus: 0, early: 0 } : {}) });
      for (const x of document.querySelectorAll(`#evOut [data-evwallet="${d.evwallet}"]`)) if (x !== e.target) x.value = v;   // the shop's and the Targets card's
    }
    return evResults();   // the Items card's plan
  }
  if (k === "disc") { const ev = evSel(), m = { ...evInputs(ev).disc, [e.target.dataset.evdisc]: v }; if (!v) delete m[e.target.dataset.evdisc]; evSave(null, { disc: m }); return evResults(); }
  if (k === "mat") { const ev = evSel(), m = { ...evInputs(ev).mats, [e.target.dataset.evmat]: v }; if (!v) delete m[e.target.dataset.evmat]; evSave(null, { mats: m }); return evResults(); }
  if (k.startsWith("inv.")) { const f = k.slice(4), inv = { ...evOpt().inv, [f]: v }; if (POT[f]) potStamp(inv, "potT", [f]); evSave({ inv }); }
  else if (k === "mile") { const ev = evSel(), m = evInputs(ev).miles.slice(); m[+e.target.dataset.i] = +v || 0; evSave(null, { miles: m }); }
  else if (k === "afterPrev") {   // the potions used by themselves during the overlap went to the other event, or to this one too
    const inp = evInputs(evSel()), early = v ? Math.min(+inp.early || 0, Math.max(0, +inp.bonus || 0)) : +inp.early || 0;
    if (v !== !!inp.afterPrev) evSave(null, { afterPrev: v, early, bonus: (+inp.bonus || 0) + (v ? -early : early) });
    return evRender();
  }   // the note above the cards changes too
  else if (k === "cur") evSave(null, { cur: v, curT: Date.now(), bonus: 0 });   // typed points already count the potions used
  else if (k === "potExtra") evSave(null, { potExtra: +v || 0 });   // potions the player adds (or takes off) by hand   // the rest of the box is what the player added
  else evSave(null, { [k]: v });
  evResults();
});
document.addEventListener("change", e => {
  if (e.target.dataset?.evgoal !== undefined) { evSave(null, { goal: +e.target.dataset.evgoal }); evResults(); }
  if (e.target.dataset?.evgoalp !== undefined) {   // a new Points target: its reward potions count as still to earn
    const ev = evSel(); evSave(null, { goalP: +e.target.dataset.evgoalp });
    evResults();
  }
});
document.addEventListener("click", e => {
  if (e.target.closest("#evOut select")) return;   // a dropdown inside a line that's a link
  const b = e.target.closest('button, [role="button"]'); if (!b || !b.closest("#evOut")) return;
  const ev = evSel();
  if (b.dataset.evpane) {   // a section tab (phones): show that card only
    evPane = b.dataset.evpane;
    const grid = document.querySelector("#evOut .evgrid"); grid.dataset.show = evPane;
    for (const t of b.parentNode.children) { t.classList.toggle("on", t === b); t.setAttribute("aria-selected", t === b); }
    if (b.parentNode.getBoundingClientRect().top < 0) b.parentNode.scrollIntoView({ block: "start" });
    return;
  }
  if (b.dataset.evgo) {   // a link to a card: its tab on phones; on wider screens, scrolled to and lit up briefly
    const tab = document.querySelector(`#evOut .evsubtabs [data-evpane="${b.dataset.evgo}"]`);
    if (tab && getComputedStyle(tab.parentNode).display !== "none") return tab.click();
    const card = document.querySelector(`#evOut [data-pane="${b.dataset.evgo}"]`); if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    card.classList.remove("evflash"); void card.offsetWidth; card.classList.add("evflash");
    return;
  }
  if (b.dataset.evsel) { evSave({ sel: b.dataset.evsel }); return evRender(); }
  if (!ev) return;
  const inp = evInputs(ev);
  if (b.id === "evAddMile") {
    const p = +$("evNewMile").value; if (!(p > 0)) return $("evNewMile").focus();
    const miles = [...inp.miles, p].sort((a, b) => a - b), goalP = inp.miles[inp.goal];
    evSave(null, { miles, goal: goalP === undefined ? miles.indexOf(p) : miles.indexOf(goalP) }); return evRender();
  }
  if (b.dataset.evmisall !== undefined) return misShow(b.dataset.evmisall || undefined);   // the All missions popup (on a tab)
  if (b.dataset.evlogins !== undefined) return loginShow();   // the Login rewards popup
  if (b.dataset.evhex !== undefined) return hexShow(evSel(), b.dataset.evhex === "pot");   // the Map popup (from the potions: on the first one)
  if (b.dataset.evmis) {   // the Mission rewards card's event or hard mode tab
    evMisTab[ev.code] = b.dataset.evmis;
    b.closest(".evmissions").outerHTML = missionsCard(ev);
    return evFitStages();
  }
  if (b.dataset.evshop) {   // a shop tab: only the shop card changes
    evShopTab[ev.code] = b.dataset.evshop;
    b.closest(".evshop").outerHTML = shopCard(ev);
    return;
  }
  if (b.dataset.evclaimall !== undefined) {   // the event missions and open map cells with potions, all claimed into storage
    const c = evClaimable(ev); if (!c.any) return;
    potBurst(b);
    return claimPots(ev, c.p, false, { ...(c.mis.length ? { misGot: [...(evOpt().inv.misGot || []), ...c.mis.map(m => m.id)] } : {}), ...(c.week ? { weekGot: weekOf(lastReset()) } : {}) },
      c.cells.length ? { mapGot: [...(evInputs(ev).mapGot || []), ...c.cells.map(x => x.id)] } : null);
  }
  if (b.dataset.evmisclaim !== undefined) {   // the event missions' potions claimed into storage: one at once, several picked in a popup
    const inv = evOpt().inv, open = evMisOpen(ev, inv); if (!open.length) return;
    if (open.length > 1) return misClaimShow(ev);
    const p = { small: 0, medium: 0, large: 0 }; for (const m of open) { const q = misPots(m); for (const k in p) p[k] += q[k]; }
    potBurst(b);
    return claimPots(ev, p, false, { misGot: [...(inv.misGot || []), ...open.map(m => m.id)] });
  }
  if (b.dataset.evmisgot) {   // a mission's potions claimed into storage, or taken back
    const id = +b.dataset.evmisgot, list = evOpt().inv.misGot || [], had = list.includes(id), m = EV_MISSIONS.find(x => x.id === id);
    return claimPots(ev, misPots(m), had, { misGot: had ? list.filter(x => x !== id) : [...list, id] });
  }
  if (b.dataset.evstar !== undefined) {   // a hard mode's potion reward, into storage or back out
    const s = +b.dataset.evstar, claimed = inp.claimed || [], had = claimed.includes(s);
    const n = (ev.stars || []).filter(r => r[0] === s && r[1] === 4 && r[2] === POT_REWARD).reduce((t, r) => t + r[3], 0);
    const inv = evOpt().inv, large = Math.max(0, (+inv.large || 0) + (had ? -n : n));
    const next = { ...inv, large }; potStamp(next, "potC", ["large"]);
    evSave({ inv: next }, { claimed: had ? claimed.filter(x => x !== s) : [...claimed, s] });
    return evRender();
  }
  if (b.dataset.evmove) {   // a target up or down the list: the ones on top are planned first
    const [key, d] = b.dataset.evmove.split("|"), t = inp.targets.slice(), i = t.indexOf(key), j = i + +d;
    if (i < 0 || j < 0 || j >= t.length) return;
    [t[i], t[j]] = [t[j], t[i]];
    evSave(null, { targets: t }); evResults();
    const again = document.querySelector(`#evOut [data-evmove="${b.dataset.evmove}"]`);
    return (again && !again.disabled ? again : document.querySelector(`#evOut [data-evmove="${key}|${-d}"]`))?.focus();
  }
  if (b.dataset.evbonus) {   // a bonus character on or off the team; kept only where it differs from Obtained and the rewards
    const id = +b.dataset.evbonus, at = evJoin(ev, inp, id), drop = l => l.filter(x => x !== id);
    let on = drop(inp.bonusOn), off = drop(inp.bonusOff);
    // off, a character owned or still to come from the rewards goes back to that; otherwise she's switched on
    if (at === 0) { if (evJoin(ev, { ...inp, bonusOn: on }, id) < Infinity) off = [...off, id]; }
    else if (at < Infinity || evJoin(ev, { ...inp, bonusOff: off }, id) === Infinity) on = [...on, id];
    evSave(null, { bonusOn: on, bonusOff: off });
    evRender(); return document.querySelector(`#evOut [data-evbonus="${id}"]`)?.focus({ preventScroll: true });
  }
  if (b.dataset.evstars) { evSave(null, { starsGot: +b.dataset.evstars }); evRender(); return document.querySelector(`#evOut [data-evstars="${b.dataset.evstars}"]`)?.focus({ preventScroll: true }); }
  if (b.dataset.evbuy) {   // a target bought once: one less in stock, its price off the currency the player has
    const key = b.dataset.evbuy, [c, i] = key.split(":").map(Number), row = (ev.shop || []).find(t => t.currency === c)?.items[i];
    if (!row) return;
    const was = shopLeft(inp, c, i, row); if (!was) return;
    evShopMove(ev, inp, key, was - 1, true);
    for (const x of document.querySelectorAll(`#evOut [data-evstock="${key}"]`)) x.value = was - 1;
    evCharShop(ev, c, i, was, was - 1);   // a character: add them, or raise their bond
    return evResults();
  }
  if (b.dataset.evtarget) {   // make a shop item a target, or stop (from the shop or the Targets card)
    const key = b.dataset.evtarget, had = inp.targets.includes(key);
    evSave(null, { targets: had ? inp.targets.filter(x => x !== key) : [...inp.targets, key] });
    for (const x of document.querySelectorAll(`#evOut .evshop [data-evtarget="${key}"]`)) x.outerHTML = tgtBtn(key, !had);
    return evResults();
  }
  if (b.dataset.evuse) {   // use one potion from storage: its energy goes into this event's points
    const k = b.dataset.evuse, inv = evOpt().inv, have = +inv[k] || 0;
    if (!have) return b.querySelector("img")?.animate([{ transform: "translateX(0)" }, { transform: "translateX(-3px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }], { duration: 250 });   // none left: a shake
    potBurst(b);
    const next = { ...inv, [k]: have - 1 }; potStamp(next, "potC", [k]);
    evSave({ inv: next }, { bonus: (+inp.bonus || 0) + POT[k] * evBonRate(ev), bonT: Date.now() });
    const box = document.querySelector(`#evOut [data-ev="inv.${k}"]`); if (box) box.value = have - 1;
    return evResults();
  }
  if (b.dataset.evdelmile !== undefined) {
    const i = +b.dataset.evdelmile, miles = inp.miles.filter((_, k) => k !== i);
    evSave(null, { miles, goal: inp.goal === i ? miles.length - 1 : inp.goal > i ? inp.goal - 1 : inp.goal }); return evRender();
  }
});
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "evNewMile") $("evAddMile").click(); });

function evShow() { evRender(); evLoad(); }
// a cleared points (or comeback currency) box goes back to the estimate once the player leaves it
document.addEventListener("focusout", e => { if (e.target.id === "evCur" || e.target.dataset?.evwallet) setTimeout(evResults); });

// The arrows of a number box (spin, above), working like a computer's: a tap steps once, holding repeats, and
// pressing an arrow then sliding up or down raises or lowers the number, faster the further it goes.
(() => {
  let sp = null;
  const set = v => {
    const { box } = sp, min = box.min === "" ? -Infinity : +box.min, max = box.max === "" ? Infinity : +box.max;
    v = Math.max(min, Math.min(max, v));
    if (v !== +box.value) { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); }
  };
  const stop = () => { if (sp) { clearTimeout(sp.hold); clearInterval(sp.rep); } sp = null; };
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest?.(".evarrows button"); if (!b || e.button !== 0) return;
    e.preventDefault();   // no keyboard, no focus change
    const box = b.closest(".evspin").querySelector("input"), d = +b.dataset.spin * (+box.step || 1);
    stop();
    // data-slow: boxes with small counts repeat and slide that many times slower (potions and summon contracts 10, materials 5)
    sp = { box, d, slow: +box.dataset.slow || 1, id: e.pointerId, y: e.clientY, v: +box.value || 0, moved: false, stepped: false };
    try { b.setPointerCapture(e.pointerId); } catch {}
    sp.hold = setTimeout(() => { sp.stepped = true; sp.rep = setInterval(() => set((+sp.box.value || 0) + sp.d), 80 * sp.slow); }, 400);
  });
  document.addEventListener("pointermove", e => {
    if (!sp || e.pointerId !== sp.id) return;
    const dy = sp.y - e.clientY;   // up raises
    if (!sp.moved && Math.abs(dy) < 8) return;
    if (!sp.moved) { sp.moved = true; clearTimeout(sp.hold); clearInterval(sp.rep); sp.v = +sp.box.value || 0; sp.y = e.clientY; return; }
    set(sp.v + Math.sign(dy) * Math.round(Math.pow(Math.abs(dy) / 10, 1.6) / sp.slow) * Math.abs(sp.d));
  });
  const end = e => {
    if (!sp || e.pointerId !== sp.id) return;
    if (e.type === "pointerup" && !sp.moved && !sp.stepped) set((+sp.box.value || 0) + sp.d);   // a tap: one step
    stop();
  };
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
})();
// a line that acts as a button (the Login reward line of the potions still to come): Enter or Space presses it
document.addEventListener("keydown", e => {
  const b = e.target.closest?.('#evOut [role="button"]'); if (b && b === e.target && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); b.click(); }
});
