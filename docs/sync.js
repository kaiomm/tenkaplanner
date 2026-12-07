// Cloud sync for TenkaPlanner: Google sign-in (Firebase Auth) + one Firestore document per user.
//
// What syncs: everything the page saves: bonds, sets and page settings (language, sort, nested stages, planner
// options). (A Backup, by contrast, holds only bonds and sets.)
// Document users/{uid}: { data: "<page state JSON>", rev: <number, +1 per upload>, updatedAt, device }.
// Each browser remembers the rev and state it last synced (localStorage "tkfm-sync-v1"). When the cloud copy is newer:
//  - nothing changed here since the last sync          -> take the cloud copy
//  - something changed here too: bonds + sets and settings are compared separately with the last synced copy;
//    whichever side changed a part wins it. Settings changed on both sides: this device wins (no question).
//    Bonds + sets changed on both sides: ask (cloud / this device / merge).
// Uploads run in a transaction that checks rev, so two devices can never silently overwrite each other.
import { firebaseConfig } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const META = "tkfm-sync-v1";
const page = window.tkPage;
const btn = document.getElementById("syncBtn");

if (page && btn && firebaseConfig && firebaseConfig.apiKey) start().catch(err => {
  console.error("Sync unavailable:", err);
  btn.hidden = false; btn.disabled = true; btn.textContent = "Sync unavailable";
  btn.title = String(err && err.message || err);
});

async function start() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app), db = F.getFirestore(app);

  let user = null, unsub = null, timer = null, busy = false, choosing = false;
  const loadMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
  const saveMeta = m => localStorage.setItem(META, JSON.stringify(m));
  let meta = loadMeta();
  const ref = () => F.doc(db, "users", user.uid);
  const local = () => canon(page.data());
  const base = () => meta.uid === user.uid ? meta.base : null;
  // something changed here since this browser last synced with this account
  const dirty = () => base() == null ? !page.isEmpty() : local() !== base();

  const status = (text, title = "") => { btn.hidden = false; btn.disabled = false; btn.textContent = text; btn.title = title; };
  const synced = () => status("☁ Synced", `Signed in as ${user.email}. Click to sign out.`);

  btn.onclick = async () => {
    if (!user) {
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); }
      catch (e) {
        if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") return;
        if (e.code === "auth/popup-blocked") return page.toast("Allow pop-ups for this page to sign in");
        console.error(e); page.toast("Sign-in failed: " + (e.code || e.message));
      }
      return;
    }
    if (confirm(`Signed in as ${user.email}.\nSign out? Your data stays on this device.`)) await A.signOut(auth);
  };

  A.onAuthStateChanged(auth, u => {
    if (unsub) { unsub(); unsub = null; }
    clearTimeout(timer);
    user = u;
    if (!user) { window.tkSync = null; status("Sign in to sync", "Sign in with Google to keep your sets and settings in sync across devices"); return; }
    status("☁ Connecting…");
    window.tkSync = { changed: schedule };
    unsub = F.onSnapshot(ref(), snap => onRemote(snap), err => { console.error(err); status("☁ Sync error", err.message); });
  });

  // Called for every cloud update (including the first read and our own uploads).
  async function onRemote(snap) {
    if (snap.metadata.hasPendingWrites || choosing) return;
    if (!snap.exists()) { if (page.isEmpty()) synced(); else upload(); return; }
    const remote = snap.data();
    if (meta.uid === user.uid && remote.rev === meta.rev) { if (dirty()) schedule(); else synced(); return; }
    await reconcile(remote);   // the cloud copy is newer than what we last synced
  }

  function remember(rev, data) { meta = { uid: user.uid, rev, base: data }; saveMeta(meta); }

  function schedule() {
    if (!user) return;
    clearTimeout(timer);
    status("☁ Saving…");
    timer = setTimeout(upload, 1500);
  }

  async function upload() {
    if (!user || busy || choosing) return;
    if (!dirty() && base() != null) return synced();
    busy = true; status("☁ Saving…");
    const data = local(), baseRev = meta.uid === user.uid ? meta.rev || 0 : 0;
    try {
      const res = await F.runTransaction(db, async tx => {
        const cur = await tx.get(ref());
        const rev = cur.exists() ? cur.data().rev || 0 : baseRev;   // no cloud copy (new, or deleted): just write
        if (rev !== baseRev) return { conflict: cur.data() };       // another device uploaded first
        tx.set(ref(), { data, rev: rev + 1, updatedAt: F.serverTimestamp(), device: deviceName() });
        return { rev: rev + 1 };
      });
      busy = false;
      if (res.conflict) { await reconcile(res.conflict); return; }
      remember(res.rev, data);
      if (local() !== data) schedule(); else synced();   // edited again while uploading
    } catch (e) {
      busy = false;
      console.warn("Upload failed, will retry:", e);
      status("☁ Offline", "Changes are saved on this device and will upload when the connection is back");
      clearTimeout(timer); timer = setTimeout(upload, 30000);
    }
  }
  window.addEventListener("online", () => { if (user && dirty()) upload(); });

  // The cloud copy is newer than the last sync: combine it with this device's state.
  async function reconcile(remote) {
    const R = parts(remote.data), L = parts(local()), B = base() != null ? parts(base()) : null;
    if (R.all === L.all) { remember(remote.rev, R.all); return synced(); }
    if (!dirty()) { page.apply(R.all); remember(remote.rev, R.all); page.toast("Updated from the cloud"); return synced(); }
    // who changed what since the last sync (no last sync: treat both as changed)
    const side = k => L[k] === R[k] ? "same" : B && L[k] === B[k] ? "cloud" : B && R[k] === B[k] ? "local" : "both";
    let data = side("data"), settings = side("settings");
    if (!B && data !== "both") settings = "cloud";   // first sync here with the same data: use the account's settings
    let dataOut = data === "local" ? L.dataObj : R.dataObj;
    if (data === "both") {
      choosing = true;
      const c = await choose(remote, R, L);
      choosing = false;
      dataOut = c === "cloud" ? R.dataObj : c === "local" ? L.dataObj : merge(R.dataObj, L.dataObj);
      if (!B) settings = c === "cloud" ? "cloud" : "local";   // first sync on this device: settings follow the choice
    }
    const settingsOut = settings === "cloud" || settings === "same" ? R.settingsObj : L.settingsObj;   // both changed: this device
    const out = canon(JSON.stringify({ ...settingsOut, ...dataOut }));
    if (out !== local()) page.apply(out);
    remember(remote.rev, R.all);        // based on the cloud copy now, so an upload goes through
    if (out !== R.all) upload(); else synced();
  }

  function choose(remote, R, L) {
    const sum = d => d.sets.map(x => `${x.name} ${x.ids.length}`).join(" · ");
    const when = remote.updatedAt && remote.updatedAt.toDate ? remote.updatedAt.toDate().toLocaleString() : "unknown time";
    return new Promise(res => {
      const d = document.createElement("dialog");
      d.innerHTML = `<h3 style="margin-top:0">Your sets changed on two devices</h3>
        <p class="muted" style="margin-top:0">Pick which version of your bonds and sets to keep.</p>
        <p><b>Cloud</b> (saved ${esc(when)}${remote.device ? ` from ${esc(remote.device)}` : ""})<br><span class="muted">${esc(sum(R.dataObj))}</span></p>
        <p><b>This device</b><br><span class="muted">${esc(sum(L.dataObj))}</span></p>
        <p class="muted"><b>Merge</b> keeps the higher bond of each character and everyone from both versions in each set
          (characters removed on one device come back).</p>
        <div class="row" style="justify-content:flex-end; gap:8px">
          <button data-c="cloud">Use cloud</button><button data-c="local">Use this device</button><button data-c="merge">Merge</button></div>`;
      d.addEventListener("cancel", e => e.preventDefault());
      d.onclick = e => { const c = e.target.closest("[data-c]"); if (c) { d.close(); d.remove(); res(c.dataset.c); } };
      document.body.appendChild(d); d.showModal();
    });
  }
}

// Split a state into its data (bonds + sets) and settings (everything else), each in a canonical string.
function parts(json) {
  const s = JSON.parse(json);
  const { bonds, sets, ...settingsObj } = s;
  const dataObj = { bonds, sets };
  return { all: canon(json), dataObj, settingsObj, data: canon(JSON.stringify(dataObj)), settings: canon(JSON.stringify(settingsObj)) };
}
// JSON with object keys sorted, so equal states always compare equal whatever order their keys were written in.
function canon(json) {
  const sort = v => Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  return JSON.stringify(sort(JSON.parse(json)));
}
// Combine two versions of bonds + sets: highest bond per character; sets matched by name, members of both (cloud order first).
function merge(a, b) {
  const bonds = { ...a.bonds };
  for (const [id, v] of Object.entries(b.bonds || {})) bonds[id] = Math.max(v, bonds[id] || 0);
  const sets = a.sets.map(s => ({ ...s, ids: [...s.ids] }));
  for (const s of b.sets) {
    const t = sets.find(x => x.name.trim().toLowerCase() === s.name.trim().toLowerCase());
    if (!t) sets.push({ ...s, ids: [...s.ids] });
    else for (const id of s.ids) if (!t.ids.includes(id)) t.ids.push(id);
  }
  return { bonds, sets };
}

function deviceName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "device";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${br} on ${os}`;
}
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
