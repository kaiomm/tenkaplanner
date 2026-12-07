// TenkaPlanner: Planner mode switching and shared planner controls.
// Plain script, loaded in order by index.html; all files share one global scope.

function plRefresh() {
  const m = state.planner.mode;
  if (m === "pull") { puPickRender(); puRender(); }
  else if (m === "str") { strUI(); strRun(); }
  else plRender();
}
function plSetMode(mode) {
  state.planner.mode = mode; save();
  $("planner").dataset.mode = mode;
  $("plModeUp").classList.toggle("on", mode === "up");
  $("plModePull").classList.toggle("on", mode === "pull");
  $("plModeStr").classList.toggle("on", mode === "str");
  plRefresh();
}
$("puN").onchange = e => { state.pulls = { ...(state.pulls || {}), n: +e.target.value }; save(); puRender(); };
$("plModeUp").onclick = () => plSetMode("up");
$("plModePull").onclick = () => plSetMode("pull");
$("plModeStr").onclick = () => plSetMode("str");

$("planBtn").onclick = () => { const p = $("planner"); p.hidden = !p.hidden; if (!p.hidden) { plUI(); plSetMode(state.planner.mode || "up"); } };
$("plRun").onclick = () => (state.planner.mode === "pull" ? puRun() : plRun());
for (const id of ["plPool", "plTarget", "plHp", "plDecks"]) $(id).onchange = () => {
  state.planner = { ...state.planner, pool: $("plPool").value, target: $("plTarget").value, hp: +$("plHp").value, decks: +$("plDecks").value };
  save();
  // a different pool needs a new ranking; target / leader HP only re-read the existing one
  if (id === "plPool") { ranked = null; $("plStatus").textContent = "press Run"; }
  plRefresh();
};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-pldone]"); if (!b) return;
  const ti = setIdx(state.planner.target); if (ti < 0) return;
  toggleMember(ti, +b.dataset.pldone);   // respects "Nested stages"
});
