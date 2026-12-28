// Rebuilds docs/js/codes.js: the TKFM Data Room page code of every character in TenkaAssist's list.
// Run by .github/workflows/update-codes.yml once a month; it can also be run by hand: node tools/update-codes.mjs
// The site still fetches anything missing by itself (docs/js/names.js); this file only spares visitors that download.
// Characters that can't be read keep their old code, so a failed or partial fetch never removes one.
import fs from "node:fs";
import vm from "node:vm";

const OUT = new URL("../docs/js/codes.js", import.meta.url);
const TA = "https://inittt.github.io/tenkaassist/js/characterJson.js";

const r = await fetch(TA);
if (!r.ok) throw new Error(`${TA}: HTTP ${r.status}`);

// one sandbox for both scripts: TenkaAssist's character data, and the site's own Data Room readers (so there is only one copy)
const box = vm.createContext({ console, fetch });
vm.runInContext(await r.text(), box);
vm.runInContext(fs.readFileSync(new URL("../docs/js/names.js", import.meta.url), "utf8"), box);
const ids = vm.runInContext("chJSON.data", box)
  .filter(c => Math.floor(c.id / 10000) !== 9)   // same list as the site (allChars in docs/js/state.js)
  .map(c => c.id);

const src = fs.readFileSync(OUT, "utf8");
const m = src.match(/^const CODES = (\{.*\});\s*$/m);
if (!m) throw new Error("CODES line not found in codes.js");
const old = JSON.parse(m[1]);

// Data Room's repository first; its website for whatever could not be read there
const found = {};
try { await box.namesFromRepo(ids, found); }
catch (e) {
  console.warn("Data Room's repository failed, trying its website:", e.message);
  Object.assign(found, await box.namesFromSite(ids.filter(id => !found[id])));
}
if (!Object.keys(found).length) throw new Error("no characters found on TKFM Data Room (its layout may have changed)");

const next = { ...old };   // never drop a code, even if TenkaAssist renumbers (number-like keys stay in order by themselves)
for (const id of ids) if (found[id]) next[id] = found[id].code;

const added = Object.keys(next).filter(id => !old[id]);
const changed = Object.keys(next).filter(id => old[id] && old[id] !== next[id]);
const missing = ids.filter(id => !next[id]);
fs.writeFileSync(OUT, src.slice(0, m.index) + `const CODES = ${JSON.stringify(next)};` + src.slice(m.index + m[0].trimEnd().length));
const list = a => a.length ? ` (${a.join(", ")})` : "";
console.log(`${Object.keys(next).length} characters: ${added.length} added${list(added)}, ${changed.length} changed${list(changed)}, ${missing.length} not on Data Room yet${list(missing)}`);
