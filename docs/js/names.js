// TenkaPlanner: Fetching page codes (and full names the game files don't have) missing from fullnames.js from tkfmdata.com, once.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Missing full names -> fetch once from tkfmdata.com ----------
// tkfmdata is a Nuxt app: its character records live in one of the scripts its home page loads,
// as  ID:"10017",metaCode:"f_baal",prefix:{…en:"Festive"…},name:{…en:"Ba'al"…}  (minified helper names vary, so match loosely).
// The bundle is several MB, so it is only downloaded when a character has no full name yet, and at most once a day
// while tkfmdata still lacks that character. Everything found is kept in localStorage.
let nameStatus = "";
const TKFM = "https://tkfmdata.com";
const RETRY_MS = 24 * 3600 * 1000;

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

async function fillMissingFullNames(force = false) {
  // missing: no full name yet, or one saved before page codes were kept (so its tkfmdata link is filled in too)
  const missing = chars.filter(c => !(fullRec(c.id) || {}).code).map(c => c.id);
  if (!missing.length) return;
  // don't re-download every visit for characters tkfmdata simply doesn't have yet
  const sameAsLastTry = (nameCache.lastMissing || []).join() === missing.join();
  if (!force && sameAsLastTry && Date.now() - (nameCache.lastTry || 0) < RETRY_MS) return;

  // names the game files already give are not news: only say something when a full name is actually missing,
  // otherwise just look up the page codes (for the tkfmdata links) quietly
  const noName = missing.filter(id => !gameFullName(id, "en"));
  if (noName.length) { nameStatus = tx("names.fetching", { n: noName.length }); renderGrid(); }
  const found = {};
  try {
    const home = await (await fetch(`${TKFM}/en/`)).text();
    const scripts = [...new Set([...home.matchAll(/src="(\/_nuxt\/[^"]+\.js)"/g)].map(x => x[1]))];
    const wanted = new Set(missing);
    for (const src of scripts) {
      const js = await (await fetch(TKFM + src)).text();
      if (!js.includes('metaCode:"')) continue;
      Object.assign(found, parseTkfmNames(js, wanted));
    }
  } catch (e) {
    console.warn("Full-name lookup on tkfmdata failed:", e);
  }
  Object.assign(nameCache.names, found);
  const still = missing.filter(id => !(fullRec(id) || {}).code);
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
