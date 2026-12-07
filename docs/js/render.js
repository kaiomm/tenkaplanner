// TenkaPlanner: Drawing the sets, filters and character grid.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Rendering ----------
const $ = id => document.getElementById(id);
const roman = n => ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"][n] || "Ⅴ";
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

function renderSets() {
  $("sets").innerHTML = state.sets.map((s, i) => `
    <div class="set" style="${cssVars(s, i)}">
      <div class="top">
        <input class="name" value="${esc(s.name)}" data-rename="${i}">
        <span class="count">${s.ids.length}</span>
      </div>
      <div class="btns">
        <button data-copy="${i}" title="Copy TenkaAssist code to clipboard">Copy code</button>
        <button data-import="${i}" title="Paste a TenkaAssist code into this set">Import</button>
        <button data-teams="${i}" title="Open TenkaAssist team search with this set">Find teams ↗</button>
        <button data-clear="${i}" title="Remove everyone from this set">Clear</button>
        ${state.sets.length > 1 ? `<button data-del="${i}" title="Delete this set">✕</button>` : ""}
      </div>
    </div>`).join("") + `<button class="addset" data-addset title="Add another set" aria-label="Add another set">+</button>`;
}

function renderFilters() {
  const setChips = state.sets.map((s, i) => {
    const m = filter.sets[i];
    const label = `${esc(tagOf(s))} ${m === "out" ? "not " : ""}${esc(s.name)}`;
    return `<button class="chip ${m || ""} ${m === "in" ? "" : "ring"}" style="${cssVars(s, i)}" data-fset="${i}" title="Click: in set → not in set → any">${m === "in" ? label : `<span class="gt">${label}</span>`}</button>`;
  }).join("");
  const elChips = ELEMENTS.map((e, i) => `<button class="chip ${filter.el === i ? "on" : ""}" data-fel="${i}" title="${e}"><img src="${elIcon(i)}" style="width:16px;vertical-align:-3px"></button>`).join("");
  const roChips = ROLES.map((r, i) => `<button class="chip ${filter.ro === i ? "on" : ""}" data-fro="${i}" title="${r}"><img src="${roIcon(i)}" style="width:16px;vertical-align:-3px"></button>`).join("");
  const bondChips = [1, 2, 3, 4, 5].map(b => `<button class="chip ${filter.bond === b ? "on" : ""}" data-fbond="${b}" title="Bond ${b}">${roman(b)}</button>`).join("");
  // one group per category, so a line break never splits a category
  $("filters").innerHTML = `
    <span class="fgroup"><span class="muted">Filter:</span> ${setChips}</span>
    <span class="fgroup">${elChips}</span>
    <span class="fgroup">${roChips}</span>
    <span class="fgroup">${bondChips}</span>
    <span class="fgroup"><input type="text" id="q" placeholder="Search name…" value="${esc(filter.q)}" style="width:150px">
    <button class="chip" data-freset="1">Reset</button></span>
    <span class="fgroup"><button class="chip on" data-sort="1" title="Toggle order: default (game order) or by element, then role">Sort: ${state.sort === "element" ? "Element" : "Default"}</button></span>`;
}

function passes(c) {
  for (const [i, m] of Object.entries(filter.sets)) {
    if (!state.sets[i]) continue;
    if (m === "in" && !inSet(+i, c.id)) return false;
    if (m === "out" && inSet(+i, c.id)) return false;
  }
  if (filter.el !== null && c.element !== filter.el) return false;
  if (filter.ro !== null && c.role !== filter.ro) return false;
  if (filter.bond !== null && (!state.sets.some((_, i) => inSet(i, c.id)) || bondOf(c.id) !== filter.bond)) return false;
  if (filter.q) {
    const q = filter.q.toLowerCase();
    const tr = typeof translate !== "undefined" ? translate[c.name] : null;
    const hay = [c.name, c.fullname, tr && tr.en, tr && tr.jp, tr && tr.sc, tr && tr.tc, ...Object.values(fullRec(c.id) || {})].filter(Boolean).join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function renderGrid() {
  // characters only present in imported codes but unknown to the site data still get a card
  const known = new Set(chars.map(c => c.id));
  const extra = [...new Set(state.sets.flatMap(s => s.ids))].filter(id => !known.has(id))
    .map(id => byId.get(id) || { id, name: "#" + id, fullname: "", element: -1, role: -1 });
  const list = [...chars, ...extra].filter(passes);
  sortChars(list);
  const n = state.sets.length;
  $("summary").textContent = `${list.length} characters shown` + (nameStatus ? ` · ${nameStatus}` : "");
  $("grid").innerHTML = list.map(c => {
    const member = state.sets.some((_, i) => inSet(i, c.id));
    const marks = state.sets.map((s, i) =>
      inSet(i, c.id)
        ? `<button class="mark on" style="${cssVars(s, i)}" data-mark="${i}" data-id="${c.id}" title="${esc(s.name)}">${esc(tagOf(s))}</button>`
        : `<button class="mark ring" style="${cssVars(s, i)}" data-mark="${i}" data-id="${c.id}" title="${esc(s.name)}"><span class="gt">${esc(tagOf(s))}</span></button>`).join("");
    return `
      <div class="card ${member ? "" : "none"}">
        <div class="pic e${c.element}">
          <img class="p" loading="lazy" src="${BASE}/images/characters/cs${c.id}_0_0.webp" onerror="this.src='${BASE}/images/default.jpg'">
          ${c.role >= 0 ? `<img class="ro" src="${roIcon(c.role)}">` : ""}
          ${c.element >= 0 ? `<img class="el" src="${elIcon(c.element)}">` : ""}
        </div>
        <div class="nm" title="${esc(fullNameOf(c))}">${esc(nameOf(c))}</div>
        <div class="bond">
          <button data-bond="-1" data-id="${c.id}" ${member ? "" : "disabled"}>−</button>
          <span class="v">${member ? roman(bondOf(c.id)) : "—"}</span>
          <button data-bond="1" data-id="${c.id}">+</button>
        </div>
        <div class="marks" style="--n:${n}">${marks}</div>
      </div>`;
  }).join("");
}

function render() {
  $("nested").checked = !!state.nested;
  $("lang").value = state.lang;
  renderSets(); renderFilters(); renderGrid();
  if (!$("planner").hidden) {   // keep planner in step with set/bond edits
    plUI();
    plRefresh();
  }
}
