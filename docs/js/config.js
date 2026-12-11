// TenkaPlanner: constants (URLs, storage key, elements, roles, colour palette) and the check that TenkaAssist's character data loaded.
// Plain script, loaded in order by index.html; all files share one global scope.

const BASE = "https://inittt.github.io/tenkaassist";
const STORE = "tkfm-sets-v1";
const ELEMENTS = ["fire", "water", "wind", "light", "dark"];
const ROLES = ["Attacker", "Healer", "Defender", "Support", "Disruptor"];
// Element / role / rarity icons from the game files, kept in img (the same element and role icons the expanded card uses)
const elIcon = i => `img/card/el${i}.webp`;
const roIcon = i => `img/card/ro${i}.webp`;
const rarIcon = r => `img/rarity_${r.toLowerCase()}.webp`;   // "n", "r", "sr", "ssr"
// Character faces everywhere: the game's borderless portraits (img/portraits, 167x512), cropped to the face by the .face
// class. TenkaAssist's square icon is only the fallback for characters with no local portrait yet, then its placeholder.
const facePortrait = id => `img/portraits/cs${id}.webp`;
const faceFallback = id => `${BASE}/images/characters/cs${id}_0_0.webp`;
function faceFail(img) {
  if (img.dataset.fb) { img.onerror = null; img.src = `${BASE}/images/default.jpg`; return; }
  img.dataset.fb = 1; img.classList.remove("face"); img.src = faceFallback(img.dataset.id);
}
const faceImg = (id, cls = "", extra = "") => `<img class="face ${cls}" data-id="${id}" loading="lazy" src="${facePortrait(id)}" alt="" onerror="faceFail(this)" ${extra}>`;
const COLORS = ["var(--s0)", "var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)"];

if (typeof chJSON === "undefined") {
  document.body.innerHTML = `<div class="err">${tx("msg.dataFail")}</div>`;
  throw new Error("chJSON missing");
}
