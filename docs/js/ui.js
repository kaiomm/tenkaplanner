// TenkaPlanner: Toast, dialogs and small helpers.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- UI helpers ----------
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2200); }
function ask(title, text, value = "") {
  return new Promise(res => {
    $("dlgTitle").textContent = title; $("dlgText").textContent = text; $("dlgArea").value = value;
    const d = $("dlg"); d.showModal(); $("dlgArea").focus(); $("dlgArea").select();
    const done = v => { d.close(); $("dlgOk").onclick = $("dlgCancel").onclick = null; res(v); };
    $("dlgOk").onclick = () => done($("dlgArea").value);
    $("dlgCancel").onclick = () => done(null);
    d.oncancel = () => done(null);
  });
}

async function importInto(i) {
  const code = await ask(`Import into “${state.sets[i].name}”`, "Paste a TenkaAssist character code. This replaces the set's members. Bonds merge into the shared bond list, keeping the higher value when they differ.");
  if (!code || !code.trim()) return;
  let r;
  try { r = decode(code); } catch (e) { return alert("Invalid code: " + e.message); }
  const raised = [], lower = [];
  r.ids.forEach((id, k) => {
    const b = r.bonds[k], cur = state.bonds[id];
    if (cur && cur !== b) (b > cur ? raised : lower).push(nameOf(byId.get(id)) + ` ${roman(cur)}→${roman(Math.max(b, cur))}`);
    state.bonds[id] = Math.max(b, cur || 0);
  });
  state.sets[i].ids = [...new Set(r.ids)];
  save(); render();
  let msg = `Imported ${r.ids.length} characters into “${state.sets[i].name}”.`;
  if (raised.length) msg += `\nBond raised in all sets: ${raised.join(", ")}`;
  if (lower.length) msg += `\nCode had lower bond for (kept higher): ${lower.map(s => s.split(" ")[0]).join(", ")}`;
  if (raised.length || lower.length) alert(msg); else toast(msg);
}
