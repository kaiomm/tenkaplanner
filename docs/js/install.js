// Installing the page as an app. No pop-up of our own: a small button in the header shows only while the page
// can be installed and isn't running as the installed app. Browsers that offer their own install prompt (Chrome, Edge,
// Samsung Internet) open it from the button; on iPhone and iPad, where only Safari's Share menu can do it, the button
// shows how.
(() => {
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

  const btn = document.getElementById("installBtn"), tip = document.getElementById("installTip");
  const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let prompt = null;
  const hide = () => { btn.hidden = true; tip.hidden = true; };
  if (installed()) return;

  addEventListener("beforeinstallprompt", e => {
    e.preventDefault();          // no browser banner: the header button is the only way in
    prompt = e; btn.hidden = false;
  });
  addEventListener("appinstalled", () => { prompt = null; hide(); });
  if (ios) btn.hidden = false;

  btn.onclick = async () => {
    if (prompt) {
      prompt.prompt();
      const { outcome } = await prompt.userChoice;
      prompt = null;
      if (outcome === "accepted") hide(); else btn.hidden = true;   // the browser offers it again on a later visit
      return;
    }
    tip.hidden = !tip.hidden;
  };
  document.addEventListener("click", e => { if (!tip.hidden && !tip.contains(e.target) && e.target.closest("#installBtn") !== btn) tip.hidden = true; });
})();
