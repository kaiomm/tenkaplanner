// TenkaPlanner: constants (URLs, storage key, elements, roles, colour palette) and the check that TenkaAssist's character data loaded.
// Plain script, loaded in order by index.html; all files share one global scope.

const BASE = "https://inittt.github.io/tenkaassist";
const STORE = "tkfm-sets-v1";
const ELEMENTS = ["fire", "water", "wind", "light", "dark"];
const ROLES = ["Attacker", "Healer", "Defender", "Support", "Disruptor"];
// Higher-resolution element / role icons from TKFM Data Room
const ICON = "https://cdn.tkfmdata.com/general";
const elIcon = i => `${ICON}/element_${ELEMENTS[i]}.png`;
const roIcon = i => `${ICON}/position_${["attacker", "healer", "protector", "supporter", "obstructer"][i]}.png`;
const COLORS = ["var(--s0)", "var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)"];

if (typeof chJSON === "undefined") {
  document.body.innerHTML = `<div class="err">Couldn't load character data from TenkaAssist. Check your internet connection and reload.</div>`;
  throw new Error("chJSON missing");
}
