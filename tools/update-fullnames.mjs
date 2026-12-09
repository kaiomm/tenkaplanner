// Rebuilds docs/js/fullnames.js: full names (EN/JP/SC/TC) and tkfmdata page codes for every character in TenkaAssist's list.
// Run by .github/workflows/update-fullnames.yml once a month; it can also be run by hand: node tools/update-fullnames.mjs
// The site still fetches anything missing by itself (docs/js/names.js); this file only spares visitors that download.
// Characters tkfmdata doesn't have yet keep their old record, so a failed or partial fetch never removes names.
import fs from "node:fs";
import vm from "node:vm";

const OUT = new URL("../docs/js/fullnames.js", import.meta.url);
const TA = "https://inittt.github.io/tenkaassist/js/characterJson.js";
const TKFM = "https://tkfmdata.com";

const get = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
};

// one sandbox for both scripts: TenkaAssist's character data, and the site's own tkfmdata parser (so there is only one)
const box = vm.createContext({ console });
vm.runInContext(await get(TA), box);
vm.runInContext(fs.readFileSync(new URL("../docs/js/names.js", import.meta.url), "utf8"), box);
const ids = vm.runInContext("chJSON.data", box)
  .filter(c => c.ok && Math.floor(c.id / 10000) !== 9)   // same list as the site (docs/js/state.js)
  .map(c => c.id);

const src = fs.readFileSync(OUT, "utf8");
const m = src.match(/^const FULLNAMES = (\{.*\});\s*$/m);
if (!m) throw new Error("FULLNAMES line not found in fullnames.js");
const old = JSON.parse(m[1]);

// tkfmdata keeps its unit records inside one of the scripts its home page loads; fetch them one at a time
const home = await get(`${TKFM}/en/`);
const scripts = [...new Set([...home.matchAll(/src="(\/_nuxt\/[^"]+\.js)"/g)].map(x => x[1]))];
const found = {};
for (const s of scripts) {
  const js = await get(TKFM + s);
  if (js.includes('metaCode:"')) Object.assign(found, box.parseTkfmNames(js, new Set(ids)));
}
if (!Object.keys(found).length) throw new Error("no character records found on tkfmdata (its layout may have changed)");

const next = {};
for (const id of ids.slice().sort((a, b) => a - b)) {
  const rec = found[id] || old[id];
  if (rec) next[id] = { en: rec.en, jp: rec.jp, sc: rec.sc, tc: rec.tc, code: rec.code };
}
for (const id of Object.keys(old)) if (!next[id]) next[id] = old[id];   // never drop a name, even if TenkaAssist renumbers

const added = Object.keys(next).filter(id => !old[id]);
const changed = Object.keys(next).filter(id => old[id] && JSON.stringify(old[id]) !== JSON.stringify(next[id]));
const missing = ids.filter(id => !next[id]);
const json = JSON.stringify(next, (k, v) => v === undefined ? undefined : v);
fs.writeFileSync(OUT, src.slice(0, m.index) + `const FULLNAMES = ${json};` + src.slice(m.index + m[0].trimEnd().length));
console.log(`${Object.keys(next).length} characters: ${added.length} added${added.length ? " (" + added.join(", ") + ")" : ""}, ${changed.length} changed, ${missing.length} not on tkfmdata yet${missing.length ? " (" + missing.join(", ") + ")" : ""}`);
