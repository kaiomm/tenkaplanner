// TenkaPlanner: Fetching page codes (and full names the game files don't have) missing from codes.js from TKFM Data Room (tkfmdata.com), once.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- New characters -> TKFM Data Room's repository ----------
// Each character has a small file there (about 6 KB), and an index (21 KB) tells which file holds which game id:
//   import { General_10221 } from "./SSR-192";
//   ID: "10221", metaCode: "x_shiro", prefix: { [Locale.en]: "Sexmas Silverglow", … }, name: {…}, abbreviation: {…}, …
// If the repository can't be read, the website's own script is searched instead (about 1.2 MB, so at most once a day).
// Everything found is kept in localStorage.
let nameStatus = "";
const TKFM = "https://tkfmdata.com";
const TKFM_REPO = "https://raw.githubusercontent.com/hinorpio/TKFM-Data-Room/main/static/data/unit/general/";
const RETRY_MS = 3 * 3600 * 1000, SITE_RETRY_MS = 24 * 3600 * 1000;

function parseTkfmUnit(ts) {
  const code = (ts.match(/\bmetaCode:\s*["']([^"']+)["']/) || [])[1];
  // the text of one field in one language: prefix: { [Locale.en]: "Sexmas Silverglow", … }
  const field = (key, L) => {
    const block = (ts.match(new RegExp(`\\b${key}:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`)) || [])[1] || "";
    const m = block.match(new RegExp(`\\[Locale\\.${L}\\]:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`));
    return m ? m[2].replace(/\\(.)/g, "$1").trim() : "";
  };
  const rec = {};
  for (const L of ["en", "jp", "sc", "tc"]) {
    const name = field("name", L);
    if (name) rec[L] = [field("prefix", L), name].filter(Boolean).join(L === "en" ? " " : "");
  }
  return code && rec.en ? { ...rec, code } : null;   // code: the unit page, tkfmdata.com/<lang>/unit/?code=<code>
}

// Puts the records of the wanted characters in found. Throws when the repository can't be read or no longer looks as expected;
// a character it simply doesn't have yet is left out.
async function namesFromRepo(wanted, found) {
  const text = async file => { const r = await fetch(TKFM_REPO + file, { cache: "no-cache" }); if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.text(); };
  const files = new Map([...(await text("index.ts")).matchAll(/General_(\d+)\s*\}\s*from\s*["']\.\/([\w-]+)["']/g)].map(m => [+m[1], m[2]]));
  if (!files.size) throw new Error("index.ts: no characters found");
  const queue = wanted.filter(id => files.has(id));
  let bad = null;
  const reader = async () => {
    for (let id; (id = queue.shift()); ) {
      try {
        const rec = parseTkfmUnit(await text(files.get(id) + ".ts"));
        if (!rec) throw new Error(`${files.get(id)}.ts: not understood`);
        found[id] = rec;
      } catch (e) { bad = bad || e; }
    }
  };
  await Promise.all(Array.from({ length: 8 }, reader));   // 8 at a time: the monthly script reads every character
  if (bad) throw bad;
}

// Fallback: tkfmdata is a Nuxt app whose character records live in one of the scripts its home page loads,
// as  ID:"10017",metaCode:"f_baal",prefix:{…en:"Festive"…},name:{…en:"Ba'al"…}  (minified helper names vary, so match loosely).
async function namesFromSite(wanted) {
  const home = await (await fetch(`${TKFM}/en/`)).text();
  const scripts = [...new Set([...home.matchAll(/src="(\/_nuxt\/[^"]+\.js)"/g)].map(x => x[1]))];
  const ids = new Set(wanted), found = {};
  for (const src of scripts) {
    const js = await (await fetch(TKFM + src)).text();
    if (js.includes('metaCode:"')) Object.assign(found, parseTkfmNames(js, ids));
  }
  return found;
}

function parseTkfmNames(js, wanted) {
  const out = {};
  const unq = s => { try { return JSON.parse(`"${s}"`); } catch { return s.replace(/\\(.)/g, "$1"); } };
  const re = /ID:"(\d+)",metaCode:"([^"]*)",prefix:/g;
  let m;
  while ((m = re.exec(js))) {
    if (!wanted.has(+m[1])) continue;
    const seg = js.slice(m.index, m.index + 3000);
    const nmI = seg.indexOf(",name:");
    if (nmI < 0) continue;
    const end = seg.indexOf(",abbreviation:", nmI);
    const pre = seg.slice(0, nmI), nm = seg.slice(nmI, end > 0 ? end : undefined);
    const rec = {};
    for (const L of ["en", "jp", "sc", "tc"]) {
      const R = new RegExp(`\\.${L},"((?:[^"\\\\]|\\\\.)*)"`);
      const p = pre.match(R), n = nm.match(R);
      if (n) rec[L] = [p ? unq(p[1]) : "", unq(n[1])].filter(Boolean).join(L === "en" ? " " : "");
    }
    if (rec.en) out[m[1]] = { ...rec, code: m[2] };   // code: the unit page, tkfmdata.com/<lang>/unit/?code=<code>
  }
  return out;
}

async function fillMissingCodes(force = false) {
  const missing = allChars.filter(c => !codeOf(c.id)).map(c => c.id);
  if (!missing.length) return;
  // don't re-download every visit for characters tkfmdata simply doesn't have yet
  const sameAsLastTry = (nameCache.lastMissing || []).join() === missing.join();
  if (!force && sameAsLastTry && Date.now() - (nameCache.lastTry || 0) < RETRY_MS) return;

  // names the game files already give are not news: only say something when a full name is actually missing,
  // otherwise just look up the page codes (for the tkfmdata links) quietly
  const noName = missing.filter(id => !gameFullName(id, "en"));
  if (noName.length) { nameStatus = tx("names.fetching", { n: noName.length }); renderGrid(); }
  const found = {};
  try { await namesFromRepo(missing, found); }
  catch (e) {
    console.warn("Name lookup in TKFM Data Room's repository failed:", e);
    if (force || !sameAsLastTry || Date.now() - (nameCache.lastSite || 0) >= SITE_RETRY_MS) {
      nameCache.lastSite = Date.now();
      try { Object.assign(found, await namesFromSite(missing.filter(id => !found[id]))); }
      catch (e) { console.warn("Name lookup on tkfmdata.com failed:", e); }
    }
  }
  Object.assign(nameCache.names, found);
  const still = missing.filter(id => !codeOf(id));
  nameCache.lastTry = Date.now();
  nameCache.lastMissing = still;
  localStorage.setItem(NAMES_STORE, JSON.stringify(nameCache));
  render();
  if (!noName.length) return;
  const n = noName.filter(id => found[id]).length, notYet = still.filter(id => !gameFullName(id, "en")).length;
  nameStatus = n ? tx("names.added", { n }) + (notYet ? ", " + tx("names.notYet", { n: notYet }) : "")
                 : tx("names.notYet", { n: notYet });
  renderGrid();
  setTimeout(() => { nameStatus = ""; renderGrid(); }, 6000);
}
