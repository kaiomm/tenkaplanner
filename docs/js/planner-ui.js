// TenkaPlanner: Page tabs (My Harem and the planners) and shared planner controls.
// Plain script, loaded in order by index.html; all files share one global scope.

function plRefresh() {
  const m = state.planner.mode;
  if (m === "pull") { puPickRender(); puRender(); }
  else if (m === "str") { strUI(); strRun(); }
  else plRender();
}
function plSetMode(mode) {
  if (state.planner.mode !== mode) { state.planner.mode = mode; save(); }
  $("planner").dataset.mode = mode;
  plRefresh();
}
// Tabs: "harem" is the sets + character grid; the others are the planner panel in one of its modes.
const VIEWS = ["harem", "str", "up", "pull", "ev", "res"];
function setView(v) {
  if (!VIEWS.includes(v)) v = "harem";
  if (state.view !== v) { state.view = v; save(); }
  document.body.dataset.view = v;
  for (const b of document.querySelectorAll("#tabs [data-view]")) {
    const on = b.dataset.view === v;
    b.classList.toggle("on", on); b.setAttribute("aria-selected", on);
  }
  $("planner").hidden = v === "harem" || v === "ev" || v === "res";
  $("evplan").hidden = v !== "ev";
  $("resplan").hidden = v !== "res";
  if (v === "ev") evShow();
  else if (v === "res") resRender();
  else if (v !== "harem") { plUI(); plSetMode(v); }
}
$("tabs").onclick = e => { const b = e.target.closest("[data-view]"); if (b) setView(b.dataset.view); };
$("puN").onchange = e => { state.pulls = { ...(state.pulls || {}), n: +e.target.value }; save(); puRender(); };
// generic contracts in storage: only the cost estimates depend on them. Ten single ones become a 10-summon one once the
// player is done with the box (typing over, arrow let go), not while the number is still changing.
for (const [id, key] of [["puC1", "c1"], ["puC10", "c10"]]) $(id).oninput = e => {
  state.pulls = { ...(state.pulls || {}), [key]: Math.min(9999, Math.max(0, Math.floor(+e.target.value) || 0)),
    typedT: { ...(state.pulls?.typedT || {}), [key]: Date.now() } }; save(); puRender();   // typedT: when, for sync (evMergeFix)
};
function puExchange() {
  if (!((state.pulls?.c1 || 0) >= 10)) return;
  state.pulls = { ...state.pulls, ...ticketSplit(ticketSum(state.pulls)) }; save();
  $("puC1").value = state.pulls.c1 || ""; $("puC10").value = state.pulls.c10 || "";
}
$("puC1").addEventListener("change", puExchange);
for (const t of ["pointerup", "pointercancel"]) $("puC1").closest(".evspin").querySelector(".evarrows").addEventListener(t, () => setTimeout(puExchange));
$("plRun").onclick = () => (state.planner.mode === "pull" ? puRun() : plRun());
for (const id of ["plPool", "plTarget", "plHp", "plDecks"]) $(id).onchange = () => {
  state.planner = { ...state.planner, pool: $("plPool").value, target: $("plTarget").value, hp: +$("plHp").value, decks: +$("plDecks").value };
  save();
  // a different pool needs a new ranking; target / leader HP only re-read the existing one
  if (id === "plPool") { ranked = null; txSet($("plStatus"), "pl.pressRun"); }
  plRefresh();
};
// boss element: a different one needs a new ranking too
$("plEl").onclick = e => {
  e.stopPropagation();   // the picker redraws itself, so the click-outside check below couldn't tell it was inside
  const o = e.target.closest("[data-el]");
  if (!o) return plElUI($("plEl").querySelector(".elpickmenu").hidden);
  const v = +o.dataset.el;
  if (v !== simEl()) { state.planner = { ...state.planner, el: v }; save(); ranked = null; txSet($("plStatus"), "pl.pressRun"); plRefresh(); }
  plElUI();
};
document.addEventListener("click", e => { if (!e.target.closest("#plEl") && !$("plEl").querySelector(".elpickmenu")?.hidden) plElUI(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("plEl").querySelector(".elpickmenu")?.hidden) plElUI(); });
document.addEventListener("click", e => {
  const b = e.target.closest("[data-pldone]"); if (!b) return;
  const ti = setIdx(state.planner.target); if (ti < 0) return;
  toggleMember(ti, +b.dataset.pldone);   // respects "Nested stages"
});
