// TenkaPlanner: Drawing the sets, filters and character grid.
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Rendering ----------
const $ = id => document.getElementById(id);
const roman = n => ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"][n] || "Ⅴ";
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

function renderSets() {
  $("sets").innerHTML = state.sets.map((s, i) => `
    <div class="set" style="${cssVars(s, i)}" data-set="${i}">
      <button class="setstyle" data-style="${i}" title="${tx("set.style.title")}" aria-label="${tx("set.style.title")}"></button>
      <div class="top">
        <input class="name" value="${esc(setLabel(s))}" data-rename="${i}">
        <span class="count">${s.ids.length}</span>
        ${state.sets.length > 1 ? `<button class="grip" data-grip="${i}" title="${tx("set.move.title")}" aria-label="${tx("set.move.title")}">⠿</button>` : ""}
      </div>
      <div class="btns">
        <button data-copy="${i}" title="${tx("set.copy.title")}">${tx("set.copy")}</button>
        <button data-import="${i}" title="${tx("set.import.title")}">${tx("set.import")}</button>
        <button data-teams="${i}" title="${tx("set.teams.title")}">${tx("set.teams")}</button>
        <button data-clear="${i}" title="${tx("set.clear.title")}">${tx("set.clear")}</button>
        ${state.sets.length > 1 ? `<button data-del="${i}" title="${tx("set.del.title")}">✕</button>` : ""}
      </div>
    </div>`).join("") + `<button class="addset" data-addset title="${tx("set.add.title")}" aria-label="${tx("set.add.title")}">+</button>`;
}

function renderFilters() {
  const setChips = state.sets.map((s, i) => {
    const m = filter.sets[i];
    const label = `${esc(tagOf(s))} ${esc(m === "out" ? tx("f.not", { name: setLabel(s) }) : setLabel(s))}`;
    return `<button class="chip ${m || ""} ${m === "in" ? "" : "ring"}" style="${cssVars(s, i)}" data-fset="${i}" title="${tx("f.set.title")}">${m === "in" ? label : `<span class="gt">${label}</span>`}</button>`;
  }).join("");
  const rarChips = [3, 2, 1, 0].map(r => { const R = RARITY[r].toUpperCase(); return `<button class="chip ${filter.rar === r ? "on" : ""}" data-frar="${r}" title="${R}" aria-pressed="${filter.rar === r}"><img class="frar" src="${rarIcon(R)}" alt="${R}"></button>`; }).join("");
  const elChips = ELEMENTS.map((e, i) => `<button class="chip ${filter.el === i ? "on" : ""}" data-fel="${i}" title="${tx("el." + e)}"><img src="${elIcon(i)}" style="width:16px;vertical-align:-3px"></button>`).join("");
  const roChips = ROLES.map((r, i) => `<button class="chip ${filter.ro === i ? "on" : ""}" data-fro="${i}" title="${tx("ro." + i)}"><img src="${roIcon(i)}" style="width:16px;vertical-align:-3px"></button>`).join("");
  const bondChips = [1, 2, 3, 4, 5].map(b => `<button class="chip ${filter.bond === b ? "on" : ""}" data-fbond="${b}" title="${tx("f.bond", { n: b })}">${roman(b)}</button>`).join("");
  // one group per category, so a line break never splits a category
  $("filters").innerHTML = `
    <span class="fgroup"><span class="muted">${tx("f.label")}</span> ${setChips}</span>
    <span class="fgroup">${rarChips}</span>
    <span class="fgroup">${elChips}</span>
    <span class="fgroup">${roChips}</span>
    <span class="fgroup">${bondChips}</span>
    <span class="fgroup"><input type="text" id="q" placeholder="${tx("f.search")}" value="${esc(filter.q)}" style="width:150px">
    <button class="chip" data-freset="1">${tx("f.reset")}</button></span>
    <span class="fgroup"><button class="chip on" data-sort="1" title="${tx("f.sort.title")}">${tx("f.sort", { by: tx(state.sort === "element" ? "f.sort.element" : "f.sort.default") })}</button></span>`;
}

function passes(c) {
  for (const [i, m] of Object.entries(filter.sets)) {
    if (!state.sets[i]) continue;
    if (m === "in" && !inSet(+i, c.id)) return false;
    if (m === "out" && inSet(+i, c.id)) return false;
  }
  if (filter.rar !== null && c.rarity !== undefined && c.rarity !== filter.rar) return false;   // a character too new to have one always shows
  if (filter.el !== null && c.element !== filter.el) return false;
  if (filter.ro !== null && c.role !== filter.ro) return false;
  if (filter.bond !== null && (!state.sets.some((_, i) => inSet(i, c.id)) || bondOf(c.id) !== filter.bond)) return false;
  if (filter.q) {
    const q = filter.q.toLowerCase();
    const tr = typeof translate !== "undefined" ? translate[c.name] : null;
    const hay = [c.name, c.fullname, tr && tr.en, tr && tr.jp, tr && tr.sc, tr && tr.tc, ...Object.entries(nameCache.names[c.id] || {}).filter(([k]) => k !== "code").map(([, v]) => v), ...gameNamesAll(c.id)].filter(Boolean).join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

// Card size, kept apart for phones and wider screens since one account can be used on both:
// phones pick cards per row (state.cols, 1-8; past CONDENSE_AFTER the cards turn condensed); wider screens keep a card width (state.cardW, px;
// under CONDENSE_W the cards turn condensed), so the row
// fills up or empties as the window is resized. Each click adds or removes one card per row.
// Unset means the automatic layout (2 per row on a phone, 150px cards elsewhere).
const COLS_MIN = 1, COLS_MAX = 8, CONDENSE_AFTER = 4, CONDENSE_W = 100, CARD_MIN = 50, CARD_MAX = 400, GRID_GAP = 8;
const phone = matchMedia("(max-width: 600px)");
const autoCols = () => getComputedStyle($("grid")).gridTemplateColumns.split(" ").filter(Boolean).length || 2;
const widthFor = n => Math.floor(($("grid").clientWidth - (n - 1) * GRID_GAP) / n);   // card width with n per row
// step: +1 = bigger cards (one fewer per row), -1 = smaller cards (one more per row)
function resizeCards(step) {
  if (phone.matches) state.cols = Math.min(COLS_MAX, Math.max(COLS_MIN, (state.cols || autoCols()) - step));
  else {
    const n = Math.max(1, autoCols() - step);
    if (widthFor(n) < CARD_MIN || (step > 0 && widthFor(n) > CARD_MAX)) return;
    state.cardW = widthFor(n) - 1;   // a pixel under, so rounding never drops a card from the row
  }
  save(); renderCols();
}
function renderCols() {
  const g = $("grid");
  if (state.cols) g.dataset.cols = state.cols; else delete g.dataset.cols;
  // hidden (another tab is open): it measures 0 wide and would turn condensed; the observer below redoes it once shown
  if (!g.clientWidth) return;
  if (phone.matches) {
    g.style.removeProperty("--cardw");   // the desktop width doesn't apply here
    const n = state.cols || autoCols();
    g.classList.toggle("small", n >= 3); g.classList.toggle("tiny", n >= 4); g.classList.toggle("condensed", n > CONDENSE_AFTER);
    $("colsMinus").disabled = n >= COLS_MAX; $("colsPlus").disabled = n <= COLS_MIN;
  } else {
    if (state.cardW) g.style.setProperty("--cardw", state.cardW + "px"); else g.style.removeProperty("--cardw");
    const n = autoCols(), w = widthFor(n);
    g.classList.toggle("small", w < 140); g.classList.toggle("tiny", w < 120); g.classList.toggle("condensed", w < CONDENSE_W);
    $("colsMinus").disabled = widthFor(n + 1) < CARD_MIN; $("colsPlus").disabled = n <= 1 || widthFor(n - 1) > CARD_MAX;
  }
}
// phone or not, and the desktop button limits, depend on the grid's width: redone when the window is resized and when
// the grid is shown again after another tab (a resize while it was hidden couldn't measure it)
addEventListener("resize", renderCols);
new ResizeObserver(() => renderCols()).observe($("grid"));

function renderGrid() {
  // characters only present in imported codes but unknown to the site data still get a card
  const known = new Set(allChars.map(c => c.id));
  const extra = [...new Set(state.sets.flatMap(s => s.ids))].filter(id => !known.has(id))
    .map(id => byId.get(id) || { id, name: "#" + id, fullname: "", element: -1, role: -1 });
  const list = [...allChars, ...extra].filter(passes);
  sortChars(list);
  $("summary").textContent = tx("grid.shown", { n: list.length }) + (nameStatus ? ` · ${nameStatus}` : "");
  renderCols();
  $("grid").innerHTML = list.map(cardHtml).join("");
  if ($("cardDlg").open) { $("bigCtl").innerHTML = cardCtl(cardOpen); $("bigBond").innerHTML = bigBondHtml(cardOpen); }   // the popup follows the change made in it (portrait left alone)
}

// One character card. Condensed cards (many per row on a phone) show only the portrait, the bond inside it (.cb)
// and a colored bar per set it is in (.dots); the rest is hidden by CSS and edited in the popup (openCard).
function cardCtl(c) {
    const n = state.sets.length;
    const member = state.sets.some((_, i) => inSet(i, c.id));
    const marks = state.sets.map((s, i) =>
      inSet(i, c.id)
        ? `<button class="mark on" style="${cssVars(s, i)}" data-mark="${i}" data-id="${c.id}" title="${esc(setLabel(s))}">${esc(tagOf(s))}</button>`
        : `<button class="mark ring" style="${cssVars(s, i)}" data-mark="${i}" data-id="${c.id}" title="${esc(setLabel(s))}"><span class="gt">${esc(tagOf(s))}</span></button>`).join("");
    return `
        <div class="bond">
          <button data-bond="-1" data-id="${c.id}" ${member ? "" : "disabled"}>−</button>
          <span class="v">${member ? roman(bondOf(c.id)) : "—"}</span>
          <button data-bond="1" data-id="${c.id}">+</button>
        </div>
        <div class="marks" style="--n:${n}">${marks}</div>`;
}


function cardHtml(c) {
    const n = state.sets.length;
    const member = state.sets.some((_, i) => inSet(i, c.id));
    return `
      <div class="card ${member ? "" : "none"}" data-card="${c.id}">
        <div class="pic e${c.element}">
          ${faceImg(c.id, "p")}
          ${c.role >= 0 ? `<img class="ro" src="${roIcon(c.role)}">` : ""}
          ${c.element >= 0 ? `<img class="el" src="${elIcon(c.element)}">` : ""}
          ${member ? `<span class="cb">${roman(bondOf(c.id))}</span>` : ""}
        </div>
        <div class="nm" title="${esc(fullNameOf(c))}">${esc(nameOf(c))}</div>${cardCtl(c)}
        <div class="dots" style="--n:${n}">${state.sets.map((s, i) => `<i class="${inSet(i, c.id) ? "" : "off"}" style="${cssVars(s, i)}"></i>`).join("")}</div>
      </div>`;
}

// Tapping a condensed card, or the portrait of a regular one, opens an expanded card in a modal: rarity, full name, the portrait
// and the bond and set controls. The page behind is dimmed and can't be clicked; a tap on it closes the popup.
// The portrait is put together like the game's roster card, from layers in img/card taken from the game files: the element
// background, the character, the rarity frame, then the element icon in the top diamond and the role icon in the bottom one.
// Characters with no game portrait yet show TenkaAssist's square icon inside the frame instead.
const RARITY = ["n", "r", "sr", "ssr"];   // rarity icons: rarIcon(x)
let cardOpen = null;
// the game's bond gauge (a star of 5 shards, one lit per bond level) under the rarity badge, for characters in a set
const bigBondHtml = c => state.sets.some((_, i) => inSet(i, c.id))
  ? `<img src="img/bond${bondOf(c.id)}.webp" alt="${roman(bondOf(c.id))}" title="${roman(bondOf(c.id))}">` : "";
// The portrait opens the character in TenkaPlayer when the player has its model (the player's own list of models, read once),
// otherwise its tkfmdata page. The arrow after the name always opens the tkfmdata page. The player opens inside the page (openPlayer).
const PLAYER = "https://player.tenkaplanner.com/";
let playerIds = null, playerLoad = null;
const loadPlayerIds = () => playerLoad || (playerLoad = fetch("https://assets.tenkaplanner.com/models/index.json")
  .then(r => r.ok ? r.json() : Promise.reject(r.status)).then(j => { playerIds = new Set(Object.keys(j)); })
  .catch(() => { playerLoad = null; }));   // offline or failed: tkfmdata links for now, try again next time
const portraitLink = c => playerIds?.has(String(c.id))
  ? { href: `${PLAYER}?id=${c.id}&lang=${curLang()}`, title: tx("card.player") }
  : tkfmUrl(c.id) ? { href: tkfmUrl(c.id), title: "TKFM Data Room" } : null;
function bigCardHtml(c) {
  const small = faceFallback(c.id), link = portraitLink(c);
  const el = c.element >= 0 && c.element < 5 ? c.element : 5;   // bg5 is the game's neutral background
  const portrait = `
        <img class="bg" src="img/card/bg${el}.webp" alt="">
        <img class="ch" src="${facePortrait(c.id)}" alt="" onerror="this.onerror=null;this.src='${small}';this.classList.add('sq')">
        <img class="fr" src="img/card/frame_${RARITY[c.rarity] || "n"}.webp" alt="">
        ${c.element >= 0 ? `<img class="ic el" src="img/card/el${c.element}.webp" alt="">` : ""}
        ${c.role >= 0 ? `<img class="ic ro" src="img/card/ro${c.role}.webp" alt="">` : ""}`;
  return `
    <div class="card big">
      <div class="bigpic">
        ${link ? `<a class="tkfm" href="${esc(link.href)}" target="_blank" rel="noopener" title="${esc(link.title)}">${portrait}</a>` : portrait}
      </div>
      ${RARITY[c.rarity] ? `<img class="rar" src="${rarIcon(RARITY[c.rarity])}" alt="${RARITY[c.rarity].toUpperCase()}">` : ""}
      <span class="bond" id="bigBond">${bigBondHtml(c)}</span>
      <div class="bignm">${esc(fullNameOf(c) || nameOf(c))}${tkfmUrl(c.id) ? ` <a class="dr" href="${esc(tkfmUrl(c.id))}" target="_blank" rel="noopener" title="TKFM Data Room">↗</a>` : ""}</div>
      <div id="bigCtl">${cardCtl(c)}</div>
    </div>`;
}
function openCard(c) {
  cardOpen = c; $("cardBody").innerHTML = bigCardHtml(c); $("cardDlg").showModal();
  // the first time, the player's list arrives after the card is open: redraw it then if it gains the player link
  if (!playerIds) loadPlayerIds().then(() => { if (playerIds && cardOpen === c && $("cardDlg").open) $("cardBody").innerHTML = bigCardHtml(c); });
}
$("grid").addEventListener("click", e => {
  // condensed cards open from anywhere on them; regular cards from the portrait (their buttons work in place)
  const card = e.target.closest(".card");
  if (!card || !($("grid").classList.contains("condensed") || e.target.closest(".pic"))) return;
  const c = byId.get(+card.dataset.card);
  if (c) openCard(c);
});
$("cardDlg").addEventListener("click", e => { if (e.target === $("cardDlg")) $("cardDlg").close(); });

// TenkaPlayer opens inside the page, on a full-screen layer over the card. Back (its button, Escape or the phone's back
// gesture, through a history entry) closes it and returns to the card. Ctrl/middle-click on the portrait still opens a new tab.
// A fresh frame each time: changing the address of one already in the page would add browser history entries of its own.
function openPlayer(href) {
  const f = Object.assign(document.createElement("iframe"), { id: "playerFrame", title: "TenkaPlayer", src: href });
  f.allow = "autoplay; fullscreen";
  $("playerDlg").prepend(f);
  document.documentElement.classList.add("playeropen");   // the page's own scroll bar would show over the layer
  $("playerDlg").showModal();
  history.pushState({ player: true }, "");
}
function closePlayer() {
  if (!$("playerDlg").open) return;
  $("playerDlg").close();
  document.documentElement.classList.remove("playeropen");
  $("playerFrame")?.remove();   // stops its voice lines and frees the WebGL context
}
$("cardBody").addEventListener("click", e => {
  const a = e.target.closest("a.tkfm");
  if (!a || !a.href.startsWith(PLAYER) || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  openPlayer(a.href);
});
const playerBack = () => history.state?.player ? history.back() : closePlayer();
$("playerBack").onclick = playerBack;
$("playerDlg").addEventListener("cancel", e => { e.preventDefault(); playerBack(); });   // Escape
addEventListener("popstate", closePlayer);

function renderFooter() {
  const a = (href, text, blank = true) => `<a href="${href}"${blank ? ' target="_blank"' : ""} style="color:var(--accent)">${text}</a>`;
  $("footer").innerHTML = tx("footer", { ta: a("https://inittt.github.io/tenkaassist/", "TenkaAssist"), tkfm: a("https://tkfmdata.com/", "TKFM Data Room"), privacy: a("privacy.html", tx("privacy"), false) });
}

function render() {
  $("nested").checked = !!state.nested;
  $("lang").value = state.lang;
  applyI18n(); renderFooter();
  renderSets(); renderFilters(); renderGrid();
  if (!$("planner").hidden) {   // keep planner in step with set/bond edits
    plUI();
    plRefresh();
  }
  if (!$("evplan").hidden) evRender();
  if (!$("resplan").hidden) resRender();   // its tables are drawn in the page's language too
}
