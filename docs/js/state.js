// TenkaPlanner: Saved state (localStorage), backup, sync bridge, characters, bonds and set membership.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- State ----------
// bonds: global {id: 1..5}; sets: [{name, ids:[...] }] in order from lowest stage to highest.
// Empty starting sets, used when nothing is saved yet.
const defaultState = () => ({ bonds: {}, nested: false, lang: "en",
  sets: ["Obtained", "Max lvl", "Max discipline", "Max potential", "Max stars"].map(name => ({ name, ids: [] })) });
let state;
try { state = JSON.parse(localStorage.getItem(STORE)); } catch { state = null; }
// nothing saved yet -> start with empty sets (saved empty sets are kept, with their names and settings)
if (!state || !Array.isArray(state.sets) || !state.sets.length) state = defaultState();
// renamed sets: "All max" -> "Max stars", "All obtained" -> "Obtained"
const RENAMED = { "all max": "Max stars", "all obtained": "Obtained" };
for (const s of state.sets) s.name = RENAMED[s.name.trim().toLowerCase()] || s.name;
// Page settings are left out of backups (a backup is just bonds + sets) and a restore keeps the current ones.
// Cloud sync, when signed in, carries everything, settings included.
const LOCAL_ONLY = ["nested", "lang", "sort", "planner", "pulls", "strength", "view", "cols", "cardW", "evplan", "res"];
const backupJson = () => JSON.stringify(Object.fromEntries(Object.entries(state).filter(([k]) => !LOCAL_ONLY.includes(k))));
const store = () => localStorage.setItem(STORE, JSON.stringify(state));
// every change goes through save(); the sync module (sync.js), when signed in, is told so it can upload
const save = () => { store(); if (window.tkSync) window.tkSync.changed(); };
// Replace the data (bonds + sets) with a backup or the cloud copy, keeping this browser's page settings.
function applyData(s) {
  if (!s || !Array.isArray(s.sets) || typeof s.bonds !== "object") throw new Error("missing sets/bonds");
  s = { ...s };
  for (const k of LOCAL_ONLY) delete s[k];   // older backups may still carry them
  const keep = Object.fromEntries(LOCAL_ONLY.filter(k => k in state).map(k => [k, state[k]]));
  state = { ...defaultState(), ...s, ...keep };
}
// Bridge for sync.js (a module, loaded at the end of the page)
window.tkPage = {
  data: () => JSON.stringify(state),   // everything: bonds, sets and page settings
  isEmpty: () => state.sets.every(s => !s.ids.length) && !Object.keys(state.bonds).length,
  apply: json => {
    const s = JSON.parse(json);
    if (!Array.isArray(s.sets) || typeof s.bonds !== "object") throw new Error("missing sets/bonds");
    // settings missing from the cloud copy keep this browser's value
    const keep = Object.fromEntries(LOCAL_ONLY.filter(k => k in state).map(k => [k, state[k]]));
    state = { ...defaultState(), ...keep, ...s };
    store(); render();
  },
  toast: msg => toast(msg),
};

const noFilter = () => ({ sets: {}, rar: null, el: null, ro: null, bond: null, q: "" });   // sets[i]: "in" | "out"
let filter = noFilter();

// TenkaAssist's list also holds the SR, R and N characters its simulator doesn't have (ok: false), which it never offers.
// allChars is everyone, for the harem page; chars only those it offers, for everything about teams and summons.
const allChars = chJSON.data.filter(c => Math.floor(c.id / 10000) !== 9);   // 9xxxx = "any character" placeholders
const chars = allChars.filter(c => c.ok);
const order = new Map(chJSON.data.map((c, i) => [c.id, i]));
const byId = new Map(chJSON.data.map(c => [c.id, c]));

// Short name of a character by id, whether or not TenkaAssist has it yet
const nameById = id => nameOf(byId.get(id) || { id });
function nameOf(c) {
  if (!c) return "?";
  if (!byId.has(c.id)) return newName(c.id) || c.name || "#" + c.id;
  const tr = typeof translate !== "undefined" ? translate[c.name] : null;
  if (state.lang === "ko" || !tr) return c.name;
  return tr[state.lang] || tr.en || c.name;
}
// Per-set look, keyed by set name. Other sets fall back to their initials and a palette colour.
// the in-game SSR star: pink-lavender at the bottom left, almost white in the middle, pale gold at the top right
const SSR_STAR = "linear-gradient(45deg, #d08ed8 0%, #e6b0e6 22%, #f6cfe7 42%, #fbe4dd 55%, #f6e3c4 70%, #f4e0ad 88%, #efd18a 100%)";
const STYLES = {
  "obtained":       { tag: "✓",  c: "#a3a8b3" },
  "max lvl":        { tag: "60", c: "var(--s1)" },
  "max discipline": { tag: "♥",  c: "var(--s3)" },
  "max potential":  { tag: "12", c: "var(--s0)" },
  "max stars":      { tag: "★",  g: SSR_STAR },
};
// The starting set names are stored in English and shown in the page's language (renamed sets show as typed).
const DEFAULT_SETS = ["obtained", "max lvl", "max discipline", "max potential", "max stars", "new set"];
const setLabel = s => { const k = s.name.trim().toLowerCase(); return DEFAULT_SETS.includes(k) ? tx("set." + k) : s.name; };
const nameLabel = name => setLabel({ name });
window.nameLabel = nameLabel;   // for sync.js
// A set can also carry its own look, picked in the color and tag editor: s.color (a colour or a gradient) and s.tag.
// Earlier versions also stored s.css (a typed look, which wins over s.color) and s.color "ssr" (the star gradient).
// Anything that could break out of the style attribute, or load something from elsewhere, is refused.
const HEX = /^#[0-9a-f]{6}$/i;
const cssLook = v => {
  v = String(v || "").trim();
  if (!v || v.length > 400 || /[;{}<>"\\@]|url\(|image-set|image\(|expression/i.test(v)) return null;
  if (CSS.supports("color", v)) return { c: v };
  if (CSS.supports("background-image", v)) return { g: v };
  return null;
};
const baseStyle = (s, i) => STYLES[s.name.trim().toLowerCase()] || { c: COLORS[i % COLORS.length] };
const styleOf = (s, i) => cssLook(s.css) || (s.color === "ssr" ? { g: SSR_STAR } : cssLook(s.color)) || baseStyle(s, i);
const baseTag = s => (STYLES[s.name.trim().toLowerCase()] || {}).tag || s.name.split(/\s+/).map(w => w[0]).join("").slice(0, 3);
const tagOf = s => s.tag || baseTag(s);
const cssVars = (s, i) => { const st = styleOf(s, i); return `--g:${st.g || `linear-gradient(${st.c}, ${st.c})`}`; };
// Page codes and full names fetched at runtime for characters newer than the built-in CODES table (see fillMissingCodes)
const NAMES_STORE = "tkfm-fullnames-v1";
let nameCache;
try { nameCache = JSON.parse(localStorage.getItem(NAMES_STORE)) || {}; } catch { nameCache = {}; }
nameCache.names = nameCache.names || {};
const codeOf = id => CODES[id] || (nameCache.names[id] || {}).code || "";
// tkfmdata unit page for a character, in the site language (tkfmdata calls Korean "kr"), or "" when unknown
const tkfmUrl = id => { const code = codeOf(id); return code ? `https://tkfmdata.com/${curLang() === "ko" ? "kr" : curLang()}/unit/?code=${encodeURIComponent(code)}` : ""; };
// Full names come from the game files first (data/chars.json), then tkfmdata (the runtime cache), then
// TenkaAssist. Short names stay TenkaAssist's: the game's short name drops the variant ("Ba'al" for every Ba'al), while
// TenkaAssist's tells them apart (F.Baal, X.Baal).
// Game data written by the dump script, in data/*.json. chars.json: character id -> {lang: [full name, short name]};
// it loads at start-up and the page draws again when it arrives (TenkaAssist's names until then).
const gameJson = name => fetch(`data/${name}.json`).then(r => { if (!r.ok) throw new Error(`${name}.json: ${r.status}`); return r.json(); });
let GAME_CHARS = null;
const gameNamesOf = id => (GAME_CHARS && GAME_CHARS[id]) || null;
// A new character TenkaAssist doesn't have yet: the game's short name with an asterisk, "*Clover" (the full name in Korean,
// where the game files don't tell the short name apart)
const newName = id => { const g = gameNamesOf(id), n = g && ((g[state.lang] || []).filter(Boolean).pop() || (g.en || [])[1]); return n ? "*" + n : ""; };
const gameFullName = (id, lang) => { const g = gameNamesOf(id); return (g && g[lang] && g[lang][0]) || ""; };
const fullNameOf = c => {
  const g = gameFullName(c.id, state.lang); if (g) return g;
  if (state.lang === "ko") return c.fullname || c.name;
  const f = nameCache.names[c.id];
  return (f && (f[state.lang] || f.en)) || nameOf(c);
};
// every name the game gives a character, in all languages, for searching
const gameNamesAll = id => Object.values(gameNamesOf(id) || {}).flat().filter(Boolean);
const bondOf = id => state.bonds[id] || 1;
const inSet = (i, id) => state.sets[i].ids.includes(id);
// One ordering for the grid, copied codes and the team-search link. Element sort matches TenkaAssist: element, role, id.
const byDefault = (a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9);
const byElement = (a, b) => (a.element ?? 9) - (b.element ?? 9) || (a.role ?? 9) - (b.role ?? 9) || a.id - b.id;
// newest first, with the rarities kept apart: SSR, SR, R, then N (a character too new to have a rarity goes on top)
const byReverse = (a, b) => (b.rarity ?? 9) - (a.rarity ?? 9) || byDefault(b, a);
const SORTS = { default: byDefault, reverse: byReverse, element: byElement };   // in the order the button goes through them
const sortNow = () => state.sort in SORTS ? state.sort : "default";
const sortChars = list => list.sort(SORTS[sortNow()]);
const sortedIds = ids => sortChars(ids.map(id => byId.get(id) || { id })).map(c => c.id);
// what TenkaAssist can be given: its pages stop working on a character missing from its list, and its team search has no
// use for those it doesn't offer
const codeFor = i => { const ids = sortedIds(state.sets[i].ids).filter(id => byId.has(id)); return encode(ids, ids.map(bondOf)); };
const teamIds = i => sortedIds(state.sets[i].ids).filter(id => byId.get(id)?.ok);

function toggleMember(i, id) {
  const on = !inSet(i, id);
  const apply = (k, val) => {
    const s = state.sets[k];
    if (val && !s.ids.includes(id)) s.ids.push(id);
    if (!val) s.ids = s.ids.filter(x => x !== id);
  };
  apply(i, on);
  if (state.nested) {
    // stages are ordered: being in a later set implies being in every earlier one
    if (on) for (let k = 0; k < i; k++) apply(k, true);
    else for (let k = i + 1; k < state.sets.length; k++) apply(k, false);
  }
  if (on && !state.bonds[id]) state.bonds[id] = 1;
  save(); render();
}
function changeBond(id, d) {
  const member = state.sets.some(s => s.ids.includes(id));
  if (!member) {
    // raising the bond of a not-yet-owned character marks it as obtained, starting at bond I
    if (d < 0) return;
    const obtained = state.sets.find(s => s.name.trim().toLowerCase() === "obtained") || state.sets[0];
    obtained.ids.push(id);
    state.bonds[id] = 1;
    save(); render(); return;
  }
  if (d < 0 && bondOf(id) <= 1) {
    // going below bond I means not obtained: drop the character from every set (asks first if that loses higher stages)
    const others = state.sets.filter(s => s.ids.includes(id) && s.name.trim().toLowerCase() !== "obtained").map(s => s.name);
    if (others.length && !confirm(tx("msg.removeObtained", { name: nameById(id), sets: others.map(nameLabel).join(", ") }))) return;
    for (const s of state.sets) s.ids = s.ids.filter(x => x !== id);
    delete state.bonds[id];
    save(); render(); return;
  }
  state.bonds[id] = Math.min(5, Math.max(1, bondOf(id) + d));
  save(); render();
}
