// TenkaPlanner: Resources planner. What the player's evolution and discipline materials add up to.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Evolution ----------
// Evolution materials come in 4 tiers per element. 4 of tier 1 make a tier 2, 3 of tier 2 a tier 3, 5 of tier 3 a tier 4.
// The totals count everything as tier 3 (3 to 4 stars) and tier 4 (4 to 5 stars).
const EVO_TIERS = 4;
// Data Room's item icons: IP310<element 0-4><tier 1-4>, fire first
const evoIcon = (i, k) => `img/IP310${i}${k + 1}.webp`;   // evolution materials, from the game files
const evo3 = t => t[2] + (t[0] / 4 + t[1]) / 3;
const evo4 = t => t[3] + evo3(t) / 5;

// ---------- Discipline ----------
// Each character has 3 discipline rooms. The materials give 100, 200, 500 or 2000 exp, and a room costs, by rarity,
// SSR 18k / 90k / 300k exp, SR two thirds of that and R two thirds again.
const DISC_EXP = [100, 200, 500, 2000];
// the in-game rarity colours of the four materials: grey, blue, gold and pink
const DISC_COL = ["#b4b9c4", "#5aa7ff", "#f0a95a", "#e07be6"];
const DISC_COST = { SSR: [18000, 90000, 300000] };
DISC_COST.SR = DISC_COST.SSR.map(c => c / 1.5);
DISC_COST.R = DISC_COST.SR.map(c => c / 1.5);

const RES_DEF = () => ({ evo: Object.fromEntries(ELEMENTS.map(e => [e, [0, 0, 0, 0]])), disc: [0, 0, 0, 0] });
function resOpt() {
  const d = RES_DEF(), r = state.res || {};
  for (const e of ELEMENTS) d.evo[e] = d.evo[e].map((v, k) => +(r.evo?.[e]?.[k]) || 0);
  d.disc = d.disc.map((v, k) => +(r.disc?.[k]) || 0);
  return d;
}

const resNum = (key, val, attrs = "") => `<input type="number" min="0" inputmode="numeric" data-res="${key}" value="${val || ""}" placeholder="0" ${attrs}>`;
// The evolution boxes are filled down each column, from the right column to the left one (tier 4 first): Tab, Enter
// and the keyboard's Next key go to the box below, Shift+Tab back up. After the last box comes the discipline calculator.
const EVO_ORDER = [3, 2, 1, 0].flatMap(k => ELEMENTS.map(e => `evo.${e}.${k}`));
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
  return `<div class="resfill" data-pct="${p}" role="img" aria-label="${p}" tabindex="0"><div class="resbar"><i style="width:${(part * 100).toFixed(1)}%; background-size:${part > 0 ? (100 / part).toFixed(1) : 100}% 100%; background-image:linear-gradient(90deg, ${RAR_GRAD[r]})"></i></div><span class="resx">${full ? "x" + full : ""}</span></div>`;
}

function resRender() {
  const box = $("resOut"); if (!box || state.view !== "res") return;
  const o = resOpt();
  const evoRows = ELEMENTS.map((e, i) => `<tr><th class="l"><img src="${elIcon(i)}" alt="${tx("el." + e)}" title="${tx("el." + e)}" class="resel"> <span class="resname">${tx("el." + e)}</span></th>
    ${o.evo[e].map((v, k) => `<td><label class="resitem">${spin(resNum(`evo.${e}.${k}`, v, 'enterkeyhint="next"'))}<img src="${evoIcon(i, k)}" alt=""></label></td>`).join("")}
    ${[3, 4].map(n => `<td class="restot"><span class="resitem"><span id="resE${n}${e}"></span><img src="${evoIcon(i, n - 1)}" alt=""></span></td>`).join("")}</tr>`).join("");
  const discIn = DISC_EXP.map((x, k) => `<label class="resdisc" style="--rc:${DISC_COL[k]}">${spin(resNum(`disc.${k}`, o.disc[k]))}<span class="resexp">+${dec(x, 0)}</span></label>`).join("");
  box.innerHTML = `<div class="evgrid">
    <section class="evcard"><h3>${tx("res.h.evo")}</h3>
      <table class="putable evtable restable" id="resEvo">
        <thead><tr><th></th>${[1, 2, 3, 4].map(n => `<th>${tx("res.tier", { n })}</th>`).join("")}<th>${tx("res.tot", { n: 3 })}</th><th>${tx("res.tot", { n: 4 })}</th></tr></thead>
        <tbody>${evoRows}</tbody>
      </table>
    </section>
    <section class="evcard"><h3>${tx("res.h.disc")}</h3>
      <div class="resdiscs">${discIn}</div>
      <div class="muted" id="resExp" style="margin-top:8px"></div>
      <table class="putable evtable restable" id="resDisc"></table>
    </section>
  </div>`;
  resResults();
}

// only the numbers change while typing, so the box being typed in keeps its focus
function resResults() {
  if (!$("resExp")) return;
  const o = resOpt();
  for (const e of ELEMENTS) { $("resE3" + e).textContent = dec(evo3(o.evo[e])); $("resE4" + e).textContent = dec(evo4(o.evo[e])); }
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
  if (p[0] === "evo") r.evo[p[1]][+p[2]] = v; else r.disc[+p[1]] = v;
  save(); resResults();
});

document.addEventListener("keydown", e => {
  const i = EVO_ORDER.indexOf(e.target.dataset?.res);
  if (i < 0 || !(e.key === "Tab" || e.key === "Enter") || e.altKey || e.ctrlKey || e.metaKey) return;
  const j = i + (e.key === "Tab" && e.shiftKey ? -1 : 1);
  e.preventDefault();
  let next;
  if (j >= EVO_ORDER.length) next = document.querySelector('[data-res="disc.0"]');   // on to the discipline calculator
  else if (j >= 0) next = document.querySelector(`#resEvo [data-res="${EVO_ORDER[j]}"]`);
  else {   // back past the first box: whatever comes before the table
    const table = $("resEvo"), all = [...document.querySelectorAll("button, input, select, a[href], [tabindex]")];
    next = all.filter(x => !x.disabled && x.offsetParent && table.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING && !table.contains(x)).pop();
  }
  if (!next) return e.target.blur();
  next.focus(); next.select?.();
});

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
