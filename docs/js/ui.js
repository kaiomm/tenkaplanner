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
// colour helpers for the wheel: any CSS colour (palette variables included) to hex, and hex <-> hue / saturation / value
const toHex = c => {
  const m = /^var\((--[\w-]+)\)$/.exec(c || "");
  if (m) c = getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim();
  const x = document.createElement("canvas").getContext("2d"); x.fillStyle = "#000"; x.fillStyle = c || "#000";
  return HEX.test(x.fillStyle) ? x.fillStyle : "#5aa7ff";
};
const hexToHsv = hex => {
  const [r, g, b] = [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16) / 255);
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: mx ? d / mx : 0, v: mx };
};
const hsvToRgb = (h, s, v) => [5, 3, 1].map(n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); });
const hsvToHex = (h, s, v) => "#" + hsvToRgb(h, s, v).map(x => x.toString(16).padStart(2, "0")).join("");

function openStyle(i) {
  const s = state.sets[i], d = $("styleDlg");
  let color = s.color || "", tag = s.tag || "", css = s.css || "";
  let hsv = { h: 210, s: .65, v: 1 };
  const cv = $("styCanvas"), R = cv.width / 2;
  const look = () => ({ ...s, color, tag, css });
  const drawWheel = () => {
    const ctx = cv.getContext("2d"), img = ctx.createImageData(cv.width, cv.height);
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      const dx = x - R, dy = y - R, r = Math.hypot(dx, dy) / R;
      if (r > 1) continue;
      const [cr, cg, cb] = hsvToRgb((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, r, hsv.v), p = (y * cv.width + x) * 4;
      img.data.set([cr, cg, cb, 255], p);
    }
    ctx.putImageData(img, 0, 0);
  };
  const drawDot = () => {
    const a = hsv.h * Math.PI / 180, dot = $("styDot");
    dot.style.left = 50 + 50 * hsv.s * Math.cos(a) + "%"; dot.style.top = 50 + 50 * hsv.s * Math.sin(a) + "%";
    dot.style.background = hsvToHex(hsv.h, hsv.s, hsv.v);
    $("styVal").value = Math.round(hsv.v * 100);
    $("styVal").style.background = `linear-gradient(to right, #000, ${hsvToHex(hsv.h, hsv.s, 1)})`;
  };
  // the wheel opens on the colour the set shows now (a gradient starts from its first colour)
  const syncWheel = () => {
    const cur = styleOf(look(), i);
    const hex = cur.c ? toHex(cur.c) : (/#[0-9a-f]{6}/i.exec(cur.g) || ["#5aa7ff"])[0];
    hsv = hexToHsv(hex.toLowerCase()); $("styHex").value = hex.toLowerCase(); drawWheel(); drawDot();
  };
  const draw = () => {
    const l = look(), cur = styleOf(l, i), custom = !cssLook(css) && HEX.test(color) && !SWATCHES.includes(color.toLowerCase()) ? color : "";
    $("styPrev").style.cssText = cssVars(l, i); $("styPrev").textContent = tagOf(l);
    $("styTag").placeholder = baseTag(s);
    const now = cssLook(css) ? "" : cur.g === SSR_STAR ? "ssr" : cur.c ? toHex(cur.c) : "";
    $("stySw").innerHTML = SWATCHES.map(c => `<button class="swatch ${c === now ? "on" : ""}" data-sw="${c}" style="background:${c === "ssr" ? SSR_STAR : c}" title="${c === "ssr" ? "SSR" : c}"></button>`).join("")
      + `<button class="swatch custom ${custom ? "on" : ""} ${$("styWheel").hidden ? "" : "open"}" data-wheel title="${tx("sty.custom")}" style="${custom ? `background:${custom}` : ""}">+</button>`;
    $("styCss").classList.toggle("bad", !!css.trim() && !cssLook(css));
  };
  const pick = hex => { color = hex; css = ""; $("styCss").value = ""; draw(); };
  const fromWheel = () => { const hex = hsvToHex(hsv.h, hsv.s, hsv.v); $("styHex").value = hex; drawDot(); pick(hex); };
  const aim = e => {
    const b = cv.getBoundingClientRect(), dx = (e.clientX - b.left) / b.width * 2 - 1, dy = (e.clientY - b.top) / b.height * 2 - 1;
    hsv.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; hsv.s = Math.min(1, Math.hypot(dx, dy)); fromWheel();
  };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); aim(e); };
  cv.onpointermove = e => { if (cv.hasPointerCapture(e.pointerId)) aim(e); };
  $("styVal").oninput = e => { hsv.v = e.target.value / 100; drawWheel(); fromWheel(); };
  $("styHex").oninput = e => { const v = e.target.value.trim().toLowerCase(); if (HEX.test(v)) { hsv = hexToHsv(v); drawWheel(); drawDot(); pick(v); } };
  $("styTag").value = tag; $("styCss").value = css; $("styWheel").hidden = true;
  $("styTag").oninput = e => { tag = Array.from(e.target.value.trim()).slice(0, 3).join(""); draw(); };
  $("styCss").oninput = e => { css = e.target.value; draw(); };
  $("stySw").onclick = e => {
    if (e.target.closest("[data-wheel]")) { const w = $("styWheel"); w.hidden = !w.hidden; if (!w.hidden) syncWheel(); return draw(); }
    const b = e.target.closest("[data-sw]"); if (b) { pick(b.dataset.sw); if (!$("styWheel").hidden) syncWheel(); }
  };
  $("styReset").onclick = () => { color = tag = css = ""; $("styTag").value = $("styCss").value = ""; if (!$("styWheel").hidden) syncWheel(); draw(); };
  $("styCancel").onclick = () => d.close();
  $("styOk").onclick = () => {
    if (color) s.color = color; else delete s.color;
    if (tag) s.tag = tag; else delete s.tag;
    if (cssLook(css)) s.css = css.trim(); else delete s.css;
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
