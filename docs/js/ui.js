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
// the starting solid colour circles (the star gradient follows them); once the player saves the editor, their own list (state.palette) is used instead
const SWATCHES = ["#5aa7ff", "#57c785", "#e8b04a", "#e0679b", "#a98bff", "#4fd1c5", "#ff7a59", "#a3a8b3"];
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

// A random light gradient for the dice button. Tags are drawn in near-black (#111) on top of it, so every stop must be
// light enough to read against: relative luminance of at least 0.4 (a contrast of about 8:1 with #111).
const lumOf = ([r, g, b]) => { const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
function randomGradient() {
  const rnd = (a, b) => a + Math.random() * (b - a);
  const n = Math.random() < .5 ? 2 : 3, h0 = rnd(0, 360), step = rnd(40, 140) * (Math.random() < .5 ? -1 : 1);
  const stops = [];
  for (let k = 0; k < n; k++) {
    const h = (h0 + step * k + 360) % 360;
    let hex;
    // lighten until it is easy to read on
    for (let v = rnd(.9, 1), s = rnd(.35, .7); ; s -= .05) { hex = hsvToHex(h, Math.max(s, 0), v); if (lumOf(hsvToRgb(h, Math.max(s, 0), v)) >= .4 || s <= 0) break; }
    stops.push(hex);
  }
  return `linear-gradient(${Math.round(rnd(0, 180))}deg, ${stops.join(", ")})`;
}

// The colour circles (state.palette) hold any colour or gradient; they start from SWATCHES and the star gradient.
// Selecting a circle uses it for the set and opens the wheel on it; the wheel, the hex box, the Custom CSS box and the dice
// all edit the selected circle. "+" adds a circle with the look the set has now. A circle another set uses can't be deleted.
// Circle changes, like the rest of the editor, are kept only on OK.
const nv = v => { v = String(v || "").trim(); return HEX.test(v) ? v.toLowerCase() : v; };
// a set's own look as a circle value: s.css and s.color "ssr" come from earlier versions
const setVal = o => cssLook(o.css) ? nv(o.css) : o.color === "ssr" ? SSR_STAR : cssLook(o.color) ? nv(o.color) : "";
const firstHex = v => HEX.test(v) ? v : (/#[0-9a-f]{6}/i.exec(v) || [toHex(v)])[0].toLowerCase();

function openStyle(i) {
  const s = state.sets[i], d = $("styleDlg");
  let color = setVal(s), tag = s.tag || "";
  // (state.colors held only the added circles in an earlier version; they are kept after the starting ones)
  const colors = (Array.isArray(state.palette) ? state.palette : [...SWATCHES, SSR_STAR, ...(state.colors || [])])
    .filter(cssLook).map(nv).filter((c, k, a) => a.indexOf(c) === k);
  // every look a set uses has a circle, so editing or deleting a circle never loses another set's look
  for (const o of state.sets) { const v = setVal(o); if (v && !colors.includes(v)) colors.push(v); }
  let sel = color ? colors.indexOf(color) : -1, start = "";
  let hsv = { h: 210, s: .65, v: 1 };
  const cv = $("styCanvas"), R = cv.width / 2;
  const look = () => ({ ...s, color, tag, css: "" });
  const keyOf = st => st.g ? nv(st.g) : toHex(st.c);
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
  const setWheel = v => { const hex = firstHex(v); hsv = hexToHsv(hex); $("styHex").value = hex; drawWheel(); drawDot(); };
  // the selected circle takes value v (from the wheel, the boxes or the dice); box: also show it in the Custom CSS box
  const put = (v, box = true) => { colors[sel] = color = v; if (box) $("styCss").value = v; };
  const select = k => { sel = k; start = colors[k]; color = colors[k]; setWheel(colors[k]); $("styCss").value = colors[k]; };
  const add = v => { colors.push(v); select(colors.length - 1); };
  const usedElsewhere = c => state.sets.some((o, j) => j !== i && setVal(o) === c);
  const draw = () => {
    const l = look(), cur = styleOf(l, i);
    $("styPrev").style.cssText = cssVars(l, i); $("styPrev").textContent = tagOf(l);
    $("styTag").placeholder = baseTag(s);
    const now = sel >= 0 ? "" : keyOf(cur);
    $("stySw").innerHTML = colors.map((c, k) => `<button class="swatch ${k === sel || c === now ? "on" : ""}" data-cw="${k}" style="background:${c}" title="${esc(c === SSR_STAR ? "SSR" : c)}"></button>`).join("")
      + `<button class="swatch custom" data-add title="${tx("sty.custom")}" aria-label="${tx("sty.custom")}">+</button>`;
    $("styWheel").hidden = sel < 0;
    if (sel >= 0) {
      const used = usedElsewhere(colors[sel]), del = $("styDel");
      del.disabled = used; del.title = used ? tx("sty.delUsed") : tx("sty.del");
      $("styWReset").disabled = colors[sel] === start;
    }
    const v = $("styCss").value.trim();
    $("styCss").classList.toggle("bad", !!v && !cssLook(v));
  };
  const fromWheel = () => { const hex = hsvToHex(hsv.h, hsv.s, hsv.v); $("styHex").value = hex; drawDot(); put(hex); draw(); };
  const aim = e => {
    const b = cv.getBoundingClientRect(), dx = (e.clientX - b.left) / b.width * 2 - 1, dy = (e.clientY - b.top) / b.height * 2 - 1;
    hsv.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; hsv.s = Math.min(1, Math.hypot(dx, dy)); fromWheel();
  };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); aim(e); };
  cv.onpointermove = e => { if (cv.hasPointerCapture(e.pointerId)) aim(e); };
  $("styVal").oninput = e => { hsv.v = e.target.value / 100; drawWheel(); fromWheel(); };
  $("styHex").oninput = e => { const v = nv(e.target.value); if (HEX.test(v)) { hsv = hexToHsv(v); drawWheel(); drawDot(); put(v); draw(); } };
  $("styWReset").onclick = () => { put(start); setWheel(start); draw(); };
  $("styDel").onclick = () => {
    if (sel < 0 || usedElsewhere(colors[sel])) return;
    colors.splice(sel, 1); sel = -1; color = ""; $("styCss").value = ""; draw();   // the set goes back to its own colour
  };
  $("styTag").value = tag;
  $("styTag").oninput = e => { tag = Array.from(e.target.value.trim()).slice(0, 3).join(""); draw(); };
  // typing a valid colour or gradient changes the selected circle, or adds one when none is selected
  $("styCss").oninput = e => {
    const v = nv(e.target.value);
    if (cssLook(v)) { if (sel < 0) { add(v); $("styCss").value = e.target.value; } else { put(v, false); setWheel(v); } }
    draw();
  };
  $("styDice").onclick = () => { const g = randomGradient(); if (sel < 0) add(g); else { put(g); setWheel(g); } draw(); };
  $("stySw").onclick = e => {
    if (e.target.closest("[data-add]")) { add(keyOf(styleOf(look(), i))); return draw(); }
    const w = e.target.closest("[data-cw]"); if (w) { select(+w.dataset.cw); draw(); }
  };
  $("styReset").onclick = () => { color = tag = ""; sel = -1; $("styTag").value = $("styCss").value = ""; draw(); };
  $("styCancel").onclick = () => d.close();
  $("styOk").onclick = () => {
    if (color) s.color = color; else delete s.color;
    delete s.css;
    if (tag) s.tag = tag; else delete s.tag;
    state.palette = colors; delete state.colors;
    d.close(); save(); render();
  };
  $("styCss").value = "";
  if (sel >= 0) select(sel);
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
    if (cur && cur !== b) (b > cur ? raised : lower).push({ name: nameById(id), txt: `${nameById(id)} ${roman(cur)}→${roman(Math.max(b, cur))}` });
    state.bonds[id] = Math.max(b, cur || 0);
  });
  // A code made on TenkaAssist can't hold the characters it doesn't offer (most SR, R and N), so one without any says
  // nothing about them: the set keeps those it has.
  const offered = id => byId.get(id)?.ok, kept = r.ids.every(offered) ? state.sets[i].ids.filter(id => !offered(id)) : [];
  state.sets[i].ids = [...new Set([...r.ids, ...kept])];
  save(); render();
  let msg = tx("msg.imported", { n: r.ids.length, name: setLabel(state.sets[i]) });
  if (raised.length) msg += "\n" + tx("msg.bondRaised", { list: raised.map(x => x.txt).join(", ") });
  if (lower.length) msg += "\n" + tx("msg.bondLower", { list: lower.map(x => x.name).join(", ") });
  if (raised.length || lower.length) alert(msg); else toast(msg);
}
