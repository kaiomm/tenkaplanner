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
const COLORS = ["var(--s0)", "var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)"];

if (typeof chJSON === "undefined") {
  document.body.innerHTML = `<div class="err">${tx("msg.dataFail")}</div>`;
  throw new Error("chJSON missing");
}
