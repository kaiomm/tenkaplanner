// TenkaPlanner: Clicks and inputs on the main page (bonds, sets, filters, import / export, backup).
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Events ----------
document.addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.mark !== undefined) return toggleMember(+d.mark, +d.id);
  if (d.style !== undefined) return openStyle(+d.style);
  if (d.addset !== undefined) {
    state.sets.push({ name: "New set", ids: [] }); save(); render();   // stored in English, shown translated
    const names = document.querySelectorAll("#sets .name"); names[names.length - 1]?.select();   // ready to rename
    return;
  }
  if (d.bond !== undefined) return changeBond(+d.id, +d.bond);
  if (d.cols !== undefined) return resizeCards(-d.cols);   // "+" (data-cols -1) = bigger cards, "−" = smaller
  if (d.copy !== undefined) {
    const code = codeFor(+d.copy);
    if (!code) return toast(tx("msg.setEmpty"));
    try { await navigator.clipboard.writeText(code); toast(tx("msg.copied", { name: setLabel(state.sets[+d.copy]) })); }
    catch { ask(tx("msg.copyTitle"), tx("msg.copyBlocked"), code); }
    return;
  }
  if (d.import !== undefined) return importInto(+d.import);
  if (d.teams !== undefined) {
    const ids = teamIds(+d.teams);
    if (!ids.length) return toast(tx("msg.setEmpty"));
    const url = `${BASE}/make/?hpUp=30&fit13t=-1&list=${ids}&bond=${ids.map(bondOf)}&bossEl=none&options=0,0,0,0,0,0,0,0&hitAll=true&elv=false`;
    return window.open(url, "_blank");
  }
  if (d.clear !== undefined) {
    const s = state.sets[+d.clear];
    if (s.ids.length && confirm(tx("msg.clearConfirm", { n: s.ids.length, name: setLabel(s) }))) { s.ids = []; save(); render(); }
    return;
  }
  if (d.del !== undefined) {
    const i = +d.del;
    if (!confirm(tx("msg.delConfirm", { name: setLabel(state.sets[i]) }))) return;
    state.sets.splice(i, 1); filter.sets = {}; save(); render(); return;
  }
  if (d.fset !== undefined) { const i = d.fset, m = filter.sets[i]; if (!m) filter.sets[i] = "in"; else if (m === "in") filter.sets[i] = "out"; else delete filter.sets[i]; return render(); }
  if (d.frar !== undefined) { filter.rar = filter.rar === +d.frar ? null : +d.frar; return render(); }
  if (d.fel !== undefined) { filter.el = filter.el === +d.fel ? null : +d.fel; return render(); }
  if (d.fro !== undefined) { filter.ro = filter.ro === +d.fro ? null : +d.fro; return render(); }
  if (d.fbond !== undefined) { filter.bond = filter.bond === +d.fbond ? null : +d.fbond; return render(); }
  if (d.sort) { const all = Object.keys(SORTS); state.sort = all[(all.indexOf(sortNow()) + 1) % all.length]; save(); return render(); }
  if (d.freset) { filter = noFilter(); return render(); }
});

// ---------- Moving sets ----------
// Drag a set by its grip to another place; the cards move while dragging and the new order is kept on release.
// With the keyboard, the arrow keys on a grip move that set one place. The order matters for nested stages.
function moveSets(order) {   // order: old indexes in their new order
  if (order.every((o, k) => o === k)) return render();
  const old = filter.sets;
  state.sets = order.map(o => state.sets[o]);
  filter.sets = Object.fromEntries(order.map((o, k) => [k, old[o]]).filter(([, m]) => m));
  save(); render();
}
let setDrag = null;
document.addEventListener("pointerdown", e => {
  const g = e.target.closest("[data-grip]"); if (!g || e.button) return;
  e.preventDefault();
  setDrag = { card: g.closest(".set"), x: e.clientX, y: e.clientY };
  setDrag.card.classList.add("dragging");
});
document.addEventListener("pointermove", e => {
  if (!setDrag) return;
  const { card } = setDrag;
  card.style.transform = `translate(${e.clientX - setDrag.x}px, ${e.clientY - setDrag.y}px)`;
  card.style.pointerEvents = "none";
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("#sets .set");
  card.style.pointerEvents = "";
  if (!over || over === card) return;
  // move the card in the page now, before or after the one under the pointer, and keep it under the pointer
  const list = [...$("sets").querySelectorAll(".set")], after = list.indexOf(over) > list.indexOf(card);
  card.style.transform = "";
  const was = card.getBoundingClientRect();
  over.parentNode.insertBefore(card, after ? over.nextSibling : over);
  const now = card.getBoundingClientRect();
  setDrag.x += now.left - was.left; setDrag.y += now.top - was.top;
  card.style.transform = `translate(${e.clientX - setDrag.x}px, ${e.clientY - setDrag.y}px)`;
});
const endDrag = () => {
  if (!setDrag) return;
  setDrag.card.classList.remove("dragging"); setDrag.card.style.transform = "";
  setDrag = null;
  moveSets([...$("sets").querySelectorAll(".set")].map(c => +c.dataset.set));
};
document.addEventListener("pointerup", endDrag);
document.addEventListener("pointercancel", endDrag);
document.addEventListener("keydown", e => {
  const g = e.target.closest?.("[data-grip]"); if (!g) return;
  const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (!d) return;
  e.preventDefault();
  const i = +g.dataset.grip, j = i + d; if (j < 0 || j >= state.sets.length) return;
  const order = state.sets.map((_, k) => k); [order[i], order[j]] = [order[j], order[i]];
  moveSets(order);
  document.querySelector(`[data-grip="${j}"]`)?.focus();
});

document.addEventListener("input", e => {
  if (e.target.id === "q") {
    filter.q = e.target.value; renderGrid();
  }
});
document.addEventListener("change", e => {
  if (e.target.dataset.rename !== undefined) {
    const s = state.sets[+e.target.dataset.rename], v = e.target.value.trim();
    if (v === setLabel(s)) return;   // still the translated starting name: keep the stored one
    s.name = v || "Set"; save(); render();
  }
});
$("nested").onchange = e => { state.nested = e.target.checked; save(); };
$("lang").onchange = e => { state.lang = e.target.value; save(); render(); document.dispatchEvent(new Event("tk-lang")); };   // sync.js redraws its button
$("backup").onclick = async () => {
  const out = backupJson();
  const v = await ask(tx("backup"), tx("msg.backupText"), out, true);
  if (v == null || v === out) return;
  try {
    applyData(JSON.parse(v)); save(); render(); toast(tx("msg.backupRestored"));
  } catch (e) { alert(tx("msg.backupInvalid", { err: e.message })); }
};
