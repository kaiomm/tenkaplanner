// TenkaPlanner: Clicks and inputs on the main page (bonds, sets, filters, import / export, backup).
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Events ----------
document.addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.mark !== undefined) return toggleMember(+d.mark, +d.id);
  if (d.addset !== undefined) {
    state.sets.push({ name: "New set", ids: [] }); save(); render();
    const names = document.querySelectorAll("#sets .name"); names[names.length - 1]?.select();   // ready to rename
    return;
  }
  if (d.bond !== undefined) return changeBond(+d.id, +d.bond);
  if (d.copy !== undefined) {
    const code = codeFor(+d.copy);
    if (!code) return toast("Set is empty");
    try { await navigator.clipboard.writeText(code); toast(`Copied “${state.sets[+d.copy].name}” code`); }
    catch { ask("Copy this code", "Clipboard access was blocked; copy it manually.", code); }
    return;
  }
  if (d.import !== undefined) return importInto(+d.import);
  if (d.teams !== undefined) {
    const ids = sortedIds(state.sets[+d.teams].ids);
    if (!ids.length) return toast("Set is empty");
    const url = `${BASE}/make/?hpUp=30&fit13t=-1&list=${ids}&bond=${ids.map(bondOf)}&bossEl=none&options=0,0,0,0,0,0,0,0&hitAll=true&elv=false`;
    return window.open(url, "_blank");
  }
  if (d.clear !== undefined) {
    const s = state.sets[+d.clear];
    if (s.ids.length && confirm(`Remove all ${s.ids.length} characters from “${s.name}”?`)) { s.ids = []; save(); render(); }
    return;
  }
  if (d.del !== undefined) {
    const i = +d.del;
    if (!confirm(`Delete set “${state.sets[i].name}”?`)) return;
    state.sets.splice(i, 1); filter.sets = {}; save(); render(); return;
  }
  if (d.fset !== undefined) { const i = d.fset, m = filter.sets[i]; if (!m) filter.sets[i] = "in"; else if (m === "in") filter.sets[i] = "out"; else delete filter.sets[i]; return render(); }
  if (d.fel !== undefined) { filter.el = filter.el === +d.fel ? null : +d.fel; return render(); }
  if (d.fro !== undefined) { filter.ro = filter.ro === +d.fro ? null : +d.fro; return render(); }
  if (d.fbond !== undefined) { filter.bond = filter.bond === +d.fbond ? null : +d.fbond; return render(); }
  if (d.sort) { state.sort = state.sort === "element" ? "default" : "element"; save(); return render(); }
  if (d.freset) { filter = { sets: {}, el: null, ro: null, bond: null, q: "" }; return render(); }
});

document.addEventListener("input", e => {
  if (e.target.id === "q") {
    filter.q = e.target.value; renderGrid();
  }
});
document.addEventListener("change", e => {
  if (e.target.dataset.rename !== undefined) {
    state.sets[+e.target.dataset.rename].name = e.target.value.trim() || "Set"; save(); render();
  }
});
$("nested").onchange = e => { state.nested = e.target.checked; save(); };
$("lang").onchange = e => { state.lang = e.target.value; save(); render(); };
$("backup").onclick = async () => {
  const out = backupJson();
  const v = await ask("Backup", "Copy this JSON to keep a backup. To restore, paste a backup here and press OK.", out);
  if (v == null || v === out) return;
  try {
    applyData(JSON.parse(v)); save(); render(); toast("Backup restored");
  } catch (e) { alert("Invalid backup: " + e.message); }
};
