// TenkaPlanner: loading a new version of the site by itself.
// Plain script, loaded in order by index.html; all files share one global scope.

// An installed app stays open in the background for days, so opening it again shows the old page without loading anything.
// GitHub Pages stamps every file with the time it was published, so the date of index.html tells whether there is
// something newer than this page (code or game data). It is checked only when the page opens (or is reloaded) and when it
// is brought back from the background. The page then reloads right away; if something is open or running, a button offers
// it instead, and it reloads once the page goes to the background or comes back.
(() => {
  const GAP_MS = 60 * 1000, SAME_MS = 30 * 1000, DONE = "tkfm-updated", FILTER = "tkfm-filter";
  const mine = Date.parse(document.lastModified) || 0;
  let found = 0, last = 0, going = false;
  const stored = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k, v); } catch { return null; } };

  // the filters of My Harem survive the reload
  try { const f = JSON.parse(stored(FILTER)); if (f) { sessionStorage.removeItem(FILTER); filter = { ...noFilter(), ...f }; render(); } } catch { /* start without filters */ }

  const btn = document.createElement("button");
  btn.id = "newVer"; btn.hidden = true; btn.onclick = () => go();
  document.body.append(btn);
  const label = () => { btn.textContent = tx("new.version"); };
  document.addEventListener("tk-lang", label);

  // not in the middle of something: a dialog, a box being typed in, or a running calculation
  const idle = () => !document.querySelector("dialog[open]") && !document.activeElement?.matches?.("input:not([type=checkbox]), textarea") && !plBusy;

  async function go() {
    if (going) return;
    going = true;
    try {
      // the new files first, past the browser's own copies; if they can't be read, the page stays as it is
      const own = [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map(x => x.src || x.href).filter(u => new URL(u).origin === location.origin);
      const all = await Promise.all(own.map(u => fetch(u, { cache: "reload" })));
      if (all.some(r => !r.ok)) return;
      stored(DONE, String(found)); stored(FILTER, JSON.stringify(filter));
      location.reload();
    } catch { /* no connection: at the next check */ }
    finally { going = false; }
  }

  async function check() {
    if (!found && Date.now() - last >= GAP_MS) {
      last = Date.now();
      try {
        const r = await fetch(`./?check=${last}`, { method: "HEAD", cache: "no-store" });
        const t = r.ok ? Date.parse(r.headers.get("last-modified")) : 0;
        // their servers stamp the same version a few seconds apart; and only once per version, so it can never reload in a loop
        if (t > Math.max(mine, +stored(DONE) || 0) + SAME_MS) found = t;
      } catch { return; }
    }
    if (!found) return;
    if (idle()) return go();
    label(); btn.hidden = false;
  }
  check();
  document.addEventListener("visibilitychange", () => { if (!document.hidden || found) check(); });
})();
