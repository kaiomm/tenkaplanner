// TenkaPlanner: TenkaAssist set codes: encode / decode (identical to TenkaAssist have.js).
// Plain script, loaded in order by index.html; all files share one global scope.

// ---------- Codec (identical to TenkaAssist have.js) ----------
const ALPHA = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_!";
function b64to10(s) { let r = 0n; for (const ch of s) { const v = ALPHA.indexOf(ch); if (v < 0) throw new Error("bad char " + ch); r = r * 64n + BigInt(v); } return r.toString(); }
function b10to64(s) { let d = BigInt(s), r = ""; if (d === 0n) return "0"; while (d > 0n) { r = ALPHA[Number(d % 64n)] + r; d /= 64n; } return r; }
function encode(ids, bonds) {
  if (!ids.length) return "";
  return b10to64("10" + ids.map(n => String(n).slice(-3)).join("")) + ":" + b10to64(bonds.join(""));
}
function decode(code) {
  const parts = code.replace(/\s/g, "").split(":");
  if (parts.length !== 2) throw new Error("Code must have exactly one ':'");
  const a = b64to10(parts[0]).slice(2), b = b64to10(parts[1]);
  if (a.length % 3) throw new Error("Character part has wrong length");
  const ids = []; for (let i = 0; i < a.length; i += 3) ids.push(Number(a.slice(i, i + 3)) + 10000);
  const bonds = b.split("").map(Number);
  if (ids.length !== bonds.length) throw new Error(`Code has ${ids.length} characters but ${bonds.length} bonds`);
  return { ids, bonds };
}
