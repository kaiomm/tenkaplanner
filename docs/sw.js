// Service worker: lets the page be installed as an app and open without a connection.
// Network first, so updates show up right away; the saved copy is only used when the network fails. The page's own files
// (not the pictures) are always checked with the server: GitHub Pages lets the browser reuse its copies for 10 minutes.
// Only the page's own files and TenkaAssist's scripts are kept; sign-in, sync and the team list are left alone.
const CACHE = "tkfm-app-v1";
// the game data, saved as soon as the worker installs, so every tab works offline even if it was never opened online
const DATA = ["events", "items", "chars", "meta", "missions/event", "logins", "hexmaps", "hexart", "summons"].map(n => `data/${n}.json`);
const KEEP = url => url.origin === location.origin || url.href.startsWith("https://inittt.github.io/tenkaassist/js/");

async function load(req, url) {
  if (url.origin !== location.origin || req.destination === "image") return fetch(req);
  if (req.mode !== "navigate") return fetch(req, { cache: "no-cache" });
  const res = await fetch(req.url, { cache: "no-cache" });   // a navigation can't be repeated with options, only its address
  return res.redirected ? fetch(req) : res;
}

self.addEventListener("install", e => e.waitUntil((async () => {
  await (await caches.open(CACHE)).addAll(DATA).catch(() => {});   // offline at install: saved on first use instead
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("tkfm-app-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || !KEEP(url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await load(req, url);
      if (res.ok || res.type === "opaque") cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req) || (req.mode === "navigate" && await cache.match(req, { ignoreSearch: true }));
      if (hit) return hit;
      throw err;
    }
  })());
});
