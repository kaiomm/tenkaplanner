// TenkaPlanner: Toast, dialogs and small helpers.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- UI helpers ----------
function toast(msg) { const t = $("toast"); const host = document.querySelector("dialog[open]") || document.body; if (t.parentNode !== host) host.append(t);   // above an open dialog, not hidden behind it
  t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2200); }
// clip: show Copy / Paste buttons that copy the box to the clipboard or replace it with the clipboard's text
function ask(title, text, value = "", clip = false) {
  return new Promise(res => {
    $("dlgTitle").textContent = title; $("dlgText").textContent = text; $("dlgArea").value = value;
    $("dlgClip").hidden = !clip;
    const d = $("dlg"); d.showModal(); $("dlgArea").focus(); $("dlgArea").select();
    const done = v => { d.close(); $("dlgOk").onclick = $("dlgCancel").onclick = null; res(v); };
    $("dlgOk").onclick = () => done($("dlgArea").value);
    $("dlgCancel").onclick = () => done(null);
    d.oncancel = () => done(null);
  });
}

// Color and tag editor, opened from the colored stripe of a set card. Changes show in the preview and are kept on OK.
const SWATCHES = ["#5aa7ff", "#57c785", "#e8b04a", "#e0679b", "#a98bff", "#4fd1c5", "#ff7a59", "#a3a8b3", "ssr"];
function openStyle(i) {
  const s = state.sets[i], d = $("styleDlg");
  let color = s.color || "", tag = s.tag || "";
  const draw = () => {
    const look = { ...s, color, tag };
    $("styPrev").style.cssText = cssVars(look, i); $("styPrev").textContent = tagOf(look);
    $("styTag").placeholder = baseTag(s);
    const cur = styleOf(look, i), now = cur.g ? "ssr" : cur.c;
    const custom = HEX.test(color) && !SWATCHES.includes(color.toLowerCase()) ? color : "";
    $("stySw").innerHTML = SWATCHES.map(c => `<button class="swatch ${c === now ? "on" : ""}" data-sw="${c}" style="background:${c === "ssr" ? SSR_STAR : c}" title="${c === "ssr" ? "SSR" : c}"></button>`).join("")
      + `<label class="swatch custom ${custom ? "on" : ""}" title="${tx("sty.custom")}" style="${custom ? `background:${custom}` : ""}">+<input type="color" id="styPick" value="${custom || (HEX.test(now) ? now : "#5aa7ff")}"></label>`;
  };
  $("styTag").value = tag;
  $("styTag").oninput = e => { tag = Array.from(e.target.value.trim()).slice(0, 3).join(""); draw(); };
  $("stySw").onclick = e => { const b = e.target.closest("[data-sw]"); if (b) { color = b.dataset.sw; draw(); } };
  $("stySw").oninput = e => { if (e.target.id === "styPick") { color = e.target.value; draw(); } };
  $("styReset").onclick = () => { color = ""; tag = ""; $("styTag").value = ""; draw(); };
  $("styCancel").onclick = () => d.close();
  $("styOk").onclick = () => {
    if (color) s.color = color; else delete s.color;
    if (tag) s.tag = tag; else delete s.tag;
    d.close(); save(); render();
  };
  draw(); d.showModal(); $("styTag").focus();
}

// Feedback stays inside the dialog: the toast would be hidden behind it.
const flash = (btn, key) => { btn.textContent = tx(key); clearTimeout(btn._h); btn._h = setTimeout(() => { btn.textContent = tx(btn.dataset.i18n); }, 1500); };
$("dlgCopy").onclick = async () => {
  try { await navigator.clipboard.writeText($("dlgArea").value); flash($("dlgCopy"), "dlg.copied"); }
  catch { $("dlgArea").select(); $("dlgText").textContent = tx("msg.copyBlocked"); }
};
$("dlgPaste").onclick = async () => {
  try { $("dlgArea").value = await navigator.clipboard.readText(); $("dlgArea").focus(); flash($("dlgPaste"), "dlg.pasted"); }
  catch { $("dlgArea").focus(); $("dlgArea").select(); $("dlgText").textContent = tx("msg.pasteBlocked"); }
};

async function importInto(i) {
  const code = await ask(tx("msg.importTitle", { name: setLabel(state.sets[i]) }), tx("msg.importText"));
  if (!code || !code.trim()) return;
  let r;
  try { r = decode(code); } catch (e) { return alert(tx("msg.codeInvalid", { err: e.message })); }
  const raised = [], lower = [];
  r.ids.forEach((id, k) => {
    const b = r.bonds[k], cur = state.bonds[id];
    if (cur && cur !== b) (b > cur ? raised : lower).push({ name: nameOf(byId.get(id)), txt: `${nameOf(byId.get(id))} ${roman(cur)}→${roman(Math.max(b, cur))}` });
    state.bonds[id] = Math.max(b, cur || 0);
  });
  state.sets[i].ids = [...new Set(r.ids)];
  save(); render();
  let msg = tx("msg.imported", { n: r.ids.length, name: setLabel(state.sets[i]) });
  if (raised.length) msg += "\n" + tx("msg.bondRaised", { list: raised.map(x => x.txt).join(", ") });
  if (lower.length) msg += "\n" + tx("msg.bondLower", { list: lower.map(x => x.name).join(", ") });
  if (raised.length || lower.length) alert(msg); else toast(msg);
}
