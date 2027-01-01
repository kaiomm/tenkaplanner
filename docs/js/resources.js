// TenkaPlanner: Resources planner. What the player's evolution, discipline and potential materials add up to.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Evolution ----------
// Evolution materials come in 4 tiers per element (item ids 310<element 0-4><tier 1-4>, fire first).
// 4 of tier 1 make a tier 2, 3 of tier 2 a tier 3, 5 of tier 3 a tier 4.
const EVO_COST = [4, 3, 5];   // of the tier below, for one of tier 2, 3 and 4
// the totals' colours: the element icons' hues, lightened to read on the dark cards
const EL_COL = { fire: "#ff7f6e", water: "#62b3ff", wind: "#57c785", light: "#f2cf6b", dark: "#bd90f7" };
const evoId = (i, k) => 31000 + i * 10 + k + 1;
// what the player has of each tier, with what the tiers below could make
function evoEq(t) {
  const eq = [t[0]];
  EVO_COST.forEach((n, k) => eq.push(Math.floor(eq[k] / n) + t[k + 1]));
  return eq;
}

// ---------- Discipline ----------
// Each character has 3 discipline rooms. The materials give 100, 200, 500 or 2000 exp, and a room costs, by rarity,
// SSR 18k / 90k / 300k exp, SR 12k / 60k / 200k and R 10k / 40k / 80k (Data Room's stat calculator).
const DISC_EXP = [100, 200, 500, 2000];
// the in-game rarity colours of the four materials: grey, blue, gold and pink
const DISC_COL = ["#b4b9c4", "#5aa7ff", "#f0a95a", "#e07be6"];
const DISC_COST = { SSR: [18000, 90000, 300000], SR: [12000, 60000, 200000], R: [10000, 40000, 80000] };

// ---------- Potential ----------
// Lv1 to Lv3 come in a line per element (item ids IP300xx): 6 of Lv1 make a Lv2, 3 of Lv2 a Lv3. Lv4 and Lv5 are
// crafted from them (recipes from the game's Alchemy_C table): a Lv4 from 4 Lv2 of one line and 4 Lv1 of
// another, a Lv5 from 2 of its Lv4 and 3 Lv2 of a line.
// shown claw, metal, bottles, jar, powder (wind, fire, water, light, dark), as the player sorts them
const POT_ORDER = ["wind", "fire", "water", "light", "dark"];
const POT_LINE = { fire: [30004, 30005, 30006], water: [30007, 30008, 30009], wind: [30001, 30002, 30003], light: [30010, 30011, 30012], dark: [30013, 30014, 30015] };
// [id, [line, Lv2 or Lv1, count] or [Lv4 id, count], ...], in the game's order: the two Lv4 rows, then the Lv5 made from each
const POT_ADV = [
  [[30016, ["wind", 2], ["dark", 1]], [30018, ["fire", 2], ["water", 1]], [30020, ["water", 2], ["light", 1]], [30022, ["dark", 2], ["wind", 1]], [30024, ["wind", 2], ["water", 1]]],
  [[30026, ["fire", 2], ["dark", 1]], [30028, ["light", 2], ["fire", 1]], [30030, ["dark", 2], ["wind", 1]], [30032, ["light", 2], ["light", 1]], [30034, ["water", 2], ["fire", 1]]],
  [[30017, 30016, "dark"], [30019, 30018, "light"], [30021, 30020, "dark"], [30023, 30022, "water"], [30025, 30024, "light"]],
  [[30027, 30026, "wind"], [30029, 30028, "wind"], [30031, 30030, "fire"], [30033, 30032, "water"], [30035, 30034, "fire"]],
];
const isEvo = id => id > 31000 && id < 31050;
const potIcon = id => isEvo(id) ? `img/IP${id}.webp` : `img/items/IP${id}.webp`;
const potName = id => gameName(GAME_ITEMS[id]?.name) || "";
// what the player has of each material, each counted with what it could be crafted into on its own (materials two
// recipes share count for both): Lv2 and Lv3 with the lower levels, Lv4 and Lv5 with their recipes
function potEq(have) {
  const h = id => +have[id] || 0, eq = {};
  for (const e of ELEMENTS) { const [a, b, c] = POT_LINE[e]; eq[b] = Math.floor(h(a) / 6) + h(b); eq[c] = Math.floor(eq[b] / 3) + h(c); }
  for (const row of POT_ADV.slice(0, 2)) for (const [id, [la], [lb]] of row) eq[id] = Math.floor(Math.min(eq[POT_LINE[la][1]] / 4, h(POT_LINE[lb][0]) / 4)) + h(id);
  for (const row of POT_ADV.slice(2)) for (const [id, from, l] of row) eq[id] = Math.floor(Math.min(eq[from] / 2, eq[POT_LINE[l][1]] / 3)) + h(id);
  return eq;
}

const RES_DEF = () => ({ evo: Object.fromEntries(ELEMENTS.map(e => [e, [0, 0, 0, 0]])), disc: [0, 0, 0, 0], pot: {} });
function resOpt() {
  const d = RES_DEF(), r = state.res || {};
  for (const e of ELEMENTS) d.evo[e] = d.evo[e].map((v, k) => +(r.evo?.[e]?.[k]) || 0);
  d.disc = d.disc.map((v, k) => +(r.disc?.[k]) || 0);
  for (const [k, v] of Object.entries(r.pot || {})) if (+v) d.pot[k] = +v;
  return d;
}

const resNum = (key, val, attrs = "") => `<input type="number" min="0" inputmode="numeric" data-res="${key}" value="${val || ""}" placeholder="0" enterkeyhint="${key === RES_ORDER[RES_ORDER.length - 1] ? "done" : "next"}" ${attrs}>`;
// The order the boxes are filled in, down each column: evolution from tier 4 to tier 1, discipline, then potential's
// tiers 3, 2, 1, 5 and 4. Tab, Enter and the keyboard's Next key go to the next box, Shift+Tab to the one before.
const RES_ORDER = [
  ...[3, 2, 1, 0].flatMap(k => ELEMENTS.map(e => `evo.${e}.${k}`)),
  ...DISC_EXP.map((_, k) => `disc.${k}`),
  ...[2, 1, 0].flatMap(k => POT_ORDER.map(e => `pot.${POT_LINE[e][k]}`)),
  ...[[2, 3], [0, 1]].flatMap(rows => rows.flatMap(k => POT_ADV[k].map(x => `pot.${x[0]}`))),
];
const resLocale = () => ({ jp: "ja", sc: "zh-CN", tc: "zh-TW" }[curLang()] || curLang());
const dec = (v, n = 2) => v.toLocaleString(resLocale(), { maximumFractionDigits: n });
const pct = v => dec(v * 100, v < .1 ? 1 : 0) + "%";
// how many times the materials fill a room, as a bar for the part of the last fill and "x2" for the full ones before it:
// 375% is a bar at 75% and x3, 300% a full bar and x2
// The bar is coloured like the rarity icon (light to deep, as on the icon from top to bottom), drawn across the whole
// bar so a short bar shows only its start. The exact percentage shows on hover, on click and while a finger holds it.
const RAR_GRAD = { SSR: "#d9a3ea, #f5d7ee 55%, #f1e8c0", SR: "#ecc66e, #f9f1ba", R: "#8fb0ec, #c0e2f7" };
function resBar(v, r) {
  const full = v > 1 ? Math.ceil(v) - 1 : 0, part = Math.min(1, v - full), p = pct(v);
  return `<div class="resfill" data-pct="${p}" role="img" aria-label="${p}" tabindex="0"><div class="resbar"><i style="width:${(part * 100).toFixed(1)}%; background-size:${part > 0 ? (100 / part).toFixed(1) : 100}% 100%; background-image:linear-gradient(90deg, ${RAR_GRAD[r]})"></i></div><span class="resx">${full ? "x" + full : ""}</span><span class="resbub">${p}</span></div>`;
}

// the icon, with its recipe in a bubble (icons and counts) shown on hover or tap, like the discipline bars
const matImg = (id, right) => { const r = potParts(id), name = esc(potName(id));
  const bub = r.length ? `<span class="resbub${right ? " r" : ""}">${r.map(([x, n]) => `<span class="potpart"><img src="${potIcon(x)}" alt="${esc(potName(x))}">×${n}</span>`).join("")}</span>` : "";
  return `<span class="potico${r.length ? " has" : ""}"${r.length ? ` data-pot="${id}" tabindex="0" role="button" aria-label="${name}: ${esc(tx("res.pot.craft", { r: potRecipe(id) }))}"` : ""}><img src="${potIcon(id)}" alt="${name}" title="${name}">${bub}</span>`; };

// a material of one element: the icon and, in the element's colour, the total above its box
const matCell = (id, key, val, e, right) => `<div class="potc elc" style="--ec:${EL_COL[e]}"><span class="eltop">${matImg(id, right)}<span class="potplus" id="resPq${id}"></span></span>${spin(resNum(key, val, 'data-slow="5"'))}</div>`;

// the evolution card: a box per material for what the player has, with the total the tiers below could bring it to
function evoCard(o) {
  return `<section class="evcard"><h3>${tx("res.h.evo")}</h3>
      <table class="putable evtable restable pottable" id="resEvo">
        <thead><tr>${[1, 2, 3, 4].map(n => `<th>${tx("res.tier", { n })}</th>`).join("")}</tr></thead>
        <tbody>${ELEMENTS.map((e, i) => `<tr>${o.evo[e].map((_, k) => `<td>${matCell(evoId(i, k), `evo.${e}.${k}`, o.evo[e][k], e, k > 1)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
      <p class="muted evnote">${tx("res.pot.note")}</p>
    </section>`;
}

// the potential card: Lv1 to Lv3 by element, like the evolution card; then each Lv4 on a row with the Lv5 it goes
// into, with the total next to the box. These have no element in the game: both take the colour of the line whose
// Lv2 the Lv4 is made from.
function potCard(o) {
  const cell = (id, e) => `<div class="potc" style="--ec:${EL_COL[e]}">${matImg(id)}<span class="potin">${spin(resNum("pot." + id, o.pot[id], 'data-slow="5"'))}<span class="potplus" id="resPq${id}"></span></span></div>`;
  const lines = POT_ORDER.map(e => `<tr>${POT_LINE[e].map((id, k) => `<td>${matCell(id, "pot." + id, o.pot[id], e, k === 2)}</td>`).join("")}</tr>`).join("");
  const chains = k => POT_ADV[k].map((r, i) => `<tr><td>${cell(r[0], r[1][0])}</td><td class="potarrow">→</td><td>${cell(POT_ADV[k + 2][i][0], r[1][0])}</td></tr>`).join("");
  return `<section class="evcard"><h3>${tx("res.h.pot")}</h3>
      <table class="putable evtable restable pottable" id="resPot">
        <thead><tr>${[1, 2, 3].map(n => `<th>${tx("res.tier", { n })}</th>`).join("")}</tr></thead>
        <tbody>${lines}</tbody>
      </table>
      <table class="putable evtable restable pottable" id="resPotAdv">
        <tbody><tr class="evch"><th colspan="3">${tx("res.tier", { n: 4 })} → ${tx("res.tier", { n: 5 })}</th></tr>${chains(0)}${chains(1)}</tbody>
      </table>
      <p class="muted evnote">${tx("res.pot.note")}</p>
    </section>`;
}
// a material's recipe: [[ingredient id, count], ...] (none for Tier 1), and in words for the icon's label
function potParts(id) {
  if (isEvo(id)) { const k = id % 10; return k > 1 ? [[id - 1, EVO_COST[k - 2]]] : []; }
  for (const e of ELEMENTS) { const [a, b, c] = POT_LINE[e]; if (id === b) return [[a, 6]]; if (id === c) return [[b, 3]]; }
  for (const r of POT_ADV.slice(0, 2).flat()) if (r[0] === id) return [[POT_LINE[r[1][0]][1], 4], [POT_LINE[r[2][0]][0], 4]];
  for (const r of POT_ADV.slice(2).flat()) if (r[0] === id) return [[r[1], 2], [POT_LINE[r[2]][1], 3]];
  return [];
}
const potRecipe = id => potParts(id).map(([x, n]) => `${n} ${potName(x) || "#" + x}`).join(" + ");

function resRender() {
  const box = $("resOut"); if (!box || state.view !== "res") return;
  const o = resOpt();
  const discIn = DISC_EXP.map((x, k) => `<label class="resdisc" style="--rc:${DISC_COL[k]}">${spin(resNum(`disc.${k}`, o.disc[k]))}<span class="resexp">+${dec(x, 0)}</span></label>`).join("");
  box.innerHTML = `<div class="evgrid">
    ${evoCard(o)}
    <section class="evcard"><h3>${tx("res.h.disc")}</h3>
      <div class="resdiscs">${discIn}</div>
      <div class="muted" id="resExp" style="margin-top:8px"></div>
      <table class="putable evtable restable" id="resDisc"></table>
    </section>
    ${potCard(o)}
  </div>`;
  resResults();
  if (!Object.keys(GAME_ITEMS).length) evLoad()?.then(() => { if (state.view === "res") resRender(); });   // the material names
}

// only the numbers change while typing, so the box being typed in keeps its focus
function resResults() {
  if (!$("resExp")) return;
  const o = resOpt();
  // what the player has plus what crafting adds, shown when it adds any; Tier 1 always shows what the player has
  const total = (id, n, have) => { const el = $("resPq" + id); if (el) el.textContent = n > have ? dec(n, 0) : ""; };
  ELEMENTS.forEach((e, i) => evoEq(o.evo[e]).forEach((n, k) => total(evoId(i, k), n, k ? o.evo[e][k] : 0)));
  for (const e of ELEMENTS) { const id = POT_LINE[e][0]; total(id, +o.pot[id] || 0, 0); }
  for (const [id, n] of Object.entries(potEq(o.pot))) total(id, n, +o.pot[id] || 0);
  const exp = o.disc.reduce((a, n, k) => a + n * DISC_EXP[k], 0);
  $("resExp").textContent = tx("res.totalExp", { n: dec(exp, 0) });
  $("resDisc").innerHTML = `<thead><tr><th></th>${[1, 2, 3].map(n => `<th>${tx("res.room", { n })}</th>`).join("")}<th>${tx("res.all")}</th></tr></thead><tbody>`
    + Object.entries(DISC_COST).map(([r, c]) => {
      const all = c.reduce((a, b) => a + b, 0);
      return `<tr><th class="l"><img src="${rarIcon(r)}" alt="${r}" title="${r}" class="resrar"></th>${c.map(x => `<td>${resBar(exp / x, r)}</td>`).join("")}<td class="restot">${resBar(exp / all, r)}</td></tr>`;
    }).join("") + "</tbody>";
}

document.addEventListener("input", e => {
  const k = e.target.dataset?.res; if (!k) return;
  const r = state.res = resOpt(), v = Math.max(0, +e.target.value || 0), p = k.split(".");
  if (p[0] === "evo") r.evo[p[1]][+p[2]] = v; else if (p[0] === "pot") { if (v) r.pot[p[1]] = v; else delete r.pot[p[1]]; } else r.disc[+p[1]] = v;
  save(); resResults();
});

// a tap on an evolution or potential material's icon or its total shows the recipe bubble until the next tap (again on it hides it)
document.addEventListener("click", e => {
  const plus = e.target.closest?.(".potplus"), t = plus ? plus.closest(".potc")?.querySelector(".potico.has") : e.target.closest?.(".potico.has");
  for (const o of document.querySelectorAll(".potico.show")) if (o !== t) o.classList.remove("show");
  t?.classList.toggle("show");
});

document.addEventListener("keydown", e => {
  const i = RES_ORDER.indexOf(e.target.dataset?.res);
  if (i < 0 || !(e.key === "Tab" || e.key === "Enter") || e.altKey || e.ctrlKey || e.metaKey) return;
  const j = i + (e.key === "Tab" && e.shiftKey ? -1 : 1);
  e.preventDefault();
  let next = document.querySelector(`#resOut [data-res="${RES_ORDER[j]}"]`);
  if (!next && e.key === "Tab") {   // past either end: whatever comes before or after the calculators
    const box = $("resOut"), way = j < 0 ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const out = [...document.querySelectorAll("button, input, select, a[href], [tabindex]")].filter(x => !x.disabled && x.tabIndex >= 0 && x.offsetParent && !box.contains(x) && box.compareDocumentPosition(x) & way);
    next = j < 0 ? out.pop() : out[0];
  }
  if (!next) return e.target.blur();
  next.focus(); next.select?.();
});

// The phone keyboard's Next key sends no key press: it goes to the next box in tab order. So while one of the boxes has
// the focus, they're numbered in RES_ORDER; otherwise the page keeps its own order.
function resTabs(on) {
  RES_ORDER.forEach((k, i) => { const b = document.querySelector(`#resOut [data-res="${k}"]`); if (b) on ? b.tabIndex = i + 1 : b.removeAttribute("tabindex"); });
}
// In every planner, a box's number is selected when it gets the focus, so typing replaces it. A click puts the cursor in the number
// after that, so the click that brought the focus selects it again; one in a box that already had it is left alone.
let numClick = null;
const isNum = x => x?.matches?.('input[type="number"]');
document.addEventListener("focusin", e => {
  if (e.target.dataset?.res) resTabs(true);
  if (isNum(e.target)) e.target.select();
});
document.addEventListener("focusout", e => { if (e.target.dataset?.res && !e.relatedTarget?.dataset?.res) resTabs(false); });
document.addEventListener("pointerdown", e => { numClick = isNum(e.target) && e.target !== document.activeElement ? e.target : null; });
document.addEventListener("click", e => { if (numClick && e.target === numClick) numClick.select(); numClick = null; });

// the percentage bubble: shown while a bar is pressed; a short click or tap pins it (until the next one elsewhere, or
// on the same bar again), a longer hold hides it when released
let resPress = null;
document.addEventListener("pointerdown", e => {
  const f = e.target.closest?.(".resfill");
  for (const o of document.querySelectorAll(".resfill.show")) if (o !== f) o.classList.remove("show", "pin");
  if (f) { resPress = { f, t: Date.now(), was: f.classList.contains("pin") }; f.classList.add("show"); }
});
const resRelease = e => {
  if (!resPress) return;
  const { f, t, was } = resPress, short = e.type === "pointerup" && Date.now() - t < 350;
  resPress = null;
  const pin = short && !was;   // a short press pins it, or unpins it when it was pinned already
  f.classList.toggle("pin", pin); f.classList.toggle("show", pin);
};
document.addEventListener("pointerup", resRelease);
document.addEventListener("pointercancel", resRelease);
