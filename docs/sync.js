// Cloud sync for TenkaPlanner. Two independent kinds of account, each with its own copy of the data:
//  - Google: Firebase Auth + one Firestore document per user (users/{uid}). The Firebase SDK is only downloaded
//    when someone signs in with Google (or was signed in with Google before), so where Google is blocked the rest
//    of the page, including username accounts, still works.
//  - Username + password: our own account server (server/, a Cloudflare Worker), with an optional recovery email.
//
// What syncs: everything the page saves: bonds, sets and page settings. (A Backup holds only bonds and sets.)
// Each browser remembers the rev and state it last synced (localStorage "tkfm-sync-v1"). When the cloud copy is newer:
//  - nothing changed here since the last sync          -> take the cloud copy
//  - something changed here too: bonds + sets and settings are compared separately with the last synced copy;
//    whichever side changed a part wins it. Settings changed on both sides: this device wins (no question).
//    Bonds + sets changed on both sides: ask (cloud / this device / merge).
// Uploads only go through if nobody uploaded since our last sync (rev check), so devices never silently overwrite each other.
import { firebaseConfig, accountApi } from "./sync-config.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const META = "tkfm-sync-v1";       // {uid, rev, base}: last synced state, per account
const ACCOUNT = "tkfm-account-v1"; // {kind: "google"} | {kind: "user", token, user}
const POLL_MS = 120000;            // username accounts: check for changes from other devices this often (while visible)
const page = window.tkPage;
const btn = document.getElementById("syncBtn");
const hasGoogle = !!(firebaseConfig && firebaseConfig.apiKey), hasUser = !!accountApi;

const loadJSON = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const saveJSON = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// ---------------------------------------------------------------- sync engine (the same for both kinds of account)

let backend = null;   // {uid, label, get(), put(data, baseRev), watch(cb) -> stop, signOut(), poke?()}
let meta = loadJSON(META), stopWatch = null, timer = null, busy = false, choosing = false;

const local = () => canon(page.data());
const base = () => backend && meta.uid === backend.uid ? meta.base : null;
const knownRev = () => backend && meta.uid === backend.uid ? meta.rev : -1;
// something changed here since this browser last synced with this account
const dirty = () => base() == null ? !page.isEmpty() : local() !== base();

function status(text, title = "") { btn.hidden = false; btn.disabled = false; btn.textContent = text; btn.title = title; }
const synced = () => status("☁ Synced", `Signed in as ${backend.label}. Click for account options.`);
const signedOutStatus = () => status("Sign in to sync", "Sign in to keep your sets and settings in sync across devices");

function attach(b) {
  detach();
  backend = b;
  status("☁ Connecting…");
  window.tkSync = { changed: schedule };
  stopWatch = b.watch(onRemote, err => {
    if (err && err.signedOut) { signedOut("Your session ended. Sign in again to keep syncing."); return; }
    offline(err);
  });
}
function detach() {
  if (stopWatch) stopWatch();
  stopWatch = null; backend = null; window.tkSync = null;
  clearTimeout(timer);
}
function signedOut(msg) {
  detach(); saveJSON(ACCOUNT, { kind: "none" }); signedOutStatus();
  if (msg) page.toast(msg);
}
function offline(err) {
  if (err) console.warn("Sync:", err);
  status("☁ Offline", "Changes are saved on this device and will upload when the connection is back");
  clearTimeout(timer); timer = setTimeout(upload, 30000);
}

// Called with the cloud copy: {rev, data, updatedAt, device}, {rev, same: true} when unchanged, or null when empty.
async function onRemote(remote) {
  if (!backend || choosing || busy) return;
  if (!remote) { if (page.isEmpty()) synced(); else upload(); return; }
  if (remote.same || remote.rev === knownRev()) { if (dirty()) schedule(); else synced(); return; }
  await reconcile(remote);   // the cloud copy is newer than what we last synced
}

function remember(rev, data) { meta = { uid: backend.uid, rev, base: data }; saveJSON(META, meta); }

function schedule() {
  if (!backend) return;
  clearTimeout(timer);
  status("☁ Saving…");
  timer = setTimeout(upload, 1500);
}

async function upload() {
  if (!backend || busy || choosing) return;
  if (!dirty() && base() != null) return synced();
  const b = backend;
  busy = true; status("☁ Saving…");
  const data = local(), baseRev = Math.max(knownRev(), 0);
  try {
    const res = await b.put(data, baseRev);
    busy = false;
    if (backend !== b) return;
    if (res.conflict) { await reconcile(res.conflict); return; }
    remember(res.rev, data);
    if (local() !== data) schedule(); else synced();   // edited again while uploading
  } catch (e) {
    busy = false;
    if (backend !== b) return;
    if (e && e.signedOut) return signedOut("Your session ended. Sign in again to keep syncing.");
    offline(e);
  }
}
window.addEventListener("online", () => { if (backend && dirty()) upload(); });

// The cloud copy is newer than the last sync: combine it with this device's state.
async function reconcile(remote) {
  if (remote.data == null) { remember(remote.rev, null); return upload(); }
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
    status("☁ Waiting for your choice…");
    const c = await chooseVersion(remote, R, L);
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

function chooseVersion(remote, R, L) {
  const sum = d => d.sets.map(x => `${x.name} ${x.ids.length}`).join(" · ");
  const when = remote.updatedAt ? new Date(remote.updatedAt).toLocaleString() : "unknown time";
  return new Promise(res => {
    const d = dialog(`<h3 style="margin-top:0">Your sets changed on two devices</h3>
      <p class="muted" style="margin-top:0">Pick which version of your bonds and sets to keep.</p>
      <p><b>Cloud</b> (saved ${esc(when)}${remote.device ? ` from ${esc(remote.device)}` : ""})<br><span class="muted">${esc(sum(R.dataObj))}</span></p>
      <p><b>This device</b><br><span class="muted">${esc(sum(L.dataObj))}</span></p>
      <p class="muted"><b>Merge</b> keeps the higher bond of each character and everyone from both versions in each set
        (characters removed on one device come back).</p>
      <div class="row" style="justify-content:flex-end; gap:8px">
        <button data-c="cloud">Use cloud</button><button data-c="local">Use this device</button><button data-c="merge">Merge</button></div>`,
      { locked: true });
    d.onclick = e => { const c = e.target.closest("[data-c]"); if (c) { d.close(); res(c.dataset.c); } };
  });
}

// ---------------------------------------------------------------- Google (Firebase), loaded on demand

let fb = null;
async function firebase() {
  if (!fb) fb = (async () => {
    const [{ initializeApp }, A, F] = await Promise.all([
      import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)]);
    const app = initializeApp(firebaseConfig);
    return { A, F, auth: A.getAuth(app), db: F.getFirestore(app) };
  })().catch(e => { fb = null; throw e; });
  return fb;
}

function googleBackend({ A, F, auth, db }, user) {
  const ref = () => F.doc(db, "users", user.uid);
  const toRemote = d => ({ rev: d.rev || 0, data: d.data, device: d.device, updatedAt: d.updatedAt && d.updatedAt.toMillis ? d.updatedAt.toMillis() : null });
  return {
    uid: user.uid, label: `${user.email} (Google)`, kind: "google", email: user.email,
    watch: (cb, onErr) => F.onSnapshot(ref(), snap => {
      if (snap.metadata.hasPendingWrites) return;
      cb(snap.exists() ? toRemote(snap.data()) : null);
    }, onErr),
    put: (data, baseRev) => F.runTransaction(db, async tx => {
      const cur = await tx.get(ref());
      const rev = cur.exists() ? cur.data().rev || 0 : baseRev;   // no cloud copy (new, or deleted): just write
      if (rev !== baseRev) return { conflict: toRemote(cur.data()) };   // another device uploaded first
      tx.set(ref(), { data, rev: rev + 1, updatedAt: F.serverTimestamp(), device: deviceName() });
      return { rev: rev + 1 };
    }),
    signOut: () => A.signOut(auth),
  };
}

let googleListening = false;
async function startGoogle() {
  const f = await firebase();
  if (googleListening) return f;
  googleListening = true;
  f.A.onAuthStateChanged(f.auth, u => {
    if (u) { saveJSON(ACCOUNT, { kind: "google" }); attach(googleBackend(f, u)); }
    else if (backend && backend.kind === "google") signedOut();
    else if (!backend) signedOutStatus();
  });
  return f;
}

async function signInGoogle() {
  try {
    const f = await startGoogle();
    await f.A.signInWithPopup(f.auth, new f.A.GoogleAuthProvider());
    return true;
  } catch (e) {
    if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") return false;
    if (e.code === "auth/popup-blocked") { page.toast("Allow pop-ups for this page to sign in with Google"); return false; }
    console.error(e);
    page.toast(e.code ? "Google sign-in failed: " + e.code : "Google sign-in is not reachable from here. Try a username account.");
    return false;
  }
}

// ---------------------------------------------------------------- username accounts (our server)

const ERRORS = {
  username_taken: "That username is already taken.",
  bad_username: "Usernames are 3–20 letters or numbers (any language), plus _ . -",
  bad_password: "Passwords must be 8–64 characters.",
  bad_password_current: "Your current password is wrong.",
  bad_email: "That doesn't look like an email address.",
  bad_login: "Wrong username or password.",
  bad_reset: "This reset link is invalid or has expired. Ask for a new one.",
  too_many: "Too many attempts. Wait a few minutes and try again.",
  mail_unavailable: "Recovery emails aren't set up on the server yet.",
  mail_failed: "The email could not be sent. Try again later.",
  signed_out: "Your session ended. Sign in again.",
};
class ApiError extends Error {
  constructor(code, status) { super(ERRORS[code] || `Server error (${code || status})`); this.code = code; this.signedOut = status === 401 && code === "signed_out"; }
}
async function api(method, path, body, token) {
  let r;
  try {
    r = await fetch(accountApi + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw Object.assign(new Error("Can't reach the account server. Check your connection."), { network: true }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 409) throw new ApiError(j.error, r.status);
  return j;
}

function userBackend(acct) {
  const token = acct.token;
  let poll = null, stopped = false, lastCb = null, lastErr = null;
  const b = {
    uid: "user:" + acct.user.id, label: acct.user.username, kind: "user", user: acct.user,
    watch(cb, onErr) {
      lastCb = cb; lastErr = onErr;
      const check = async () => {
        if (stopped || document.hidden) return;
        try {
          const r = await api("GET", "/data?rev=" + knownRev(), null, token);
          if (!stopped) cb(r.same ? r : r.data == null ? null : r);
        } catch (e) { if (!stopped) onErr(e); }
      };
      b.poke = check;
      check();
      poll = setInterval(check, POLL_MS);
      document.addEventListener("visibilitychange", check);
      window.addEventListener("focus", check);
      return () => { stopped = true; clearInterval(poll); document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
    },
    async put(data, baseRev) {
      const r = await api("PUT", "/data", { data, baseRev, device: deviceName() }, token);
      return r.conflict ? { conflict: r.conflict } : { rev: r.rev };
    },
    signOut: () => api("POST", "/auth/logout", null, token).catch(() => {}),
    call: (method, path, body) => api(method, path, body, token),
  };
  return b;
}

function startUser(acct) { saveJSON(ACCOUNT, { kind: "user", token: acct.token, user: acct.user }); attach(userBackend(acct)); }

// ---------------------------------------------------------------- dialogs

function dialog(html, { locked = false } = {}) {
  const d = document.createElement("dialog");
  d.innerHTML = html;
  if (locked) d.addEventListener("cancel", e => e.preventDefault());
  d.addEventListener("close", () => d.remove());
  document.body.appendChild(d); d.showModal();
  return d;
}
const field = (name, label, type = "text", extra = "") =>
  `<label class="acct-f"><span class="muted">${label}</span><input name="${name}" type="${type}" ${extra}></label>`;
const ACCT_CSS = `<style>
  .acct-f { display: block; margin: 8px 0; } .acct-f input { display: block; width: 100%; padding: 6px 8px; margin-top: 3px; }
  .acct-err { color: #ff8a8a; min-height: 1.2em; margin: 6px 0; } .acct-link { background: none; border: 0; color: var(--accent); padding: 0; cursor: pointer; }
  .acct-or { display: flex; align-items: center; gap: 8px; margin: 12px 0; color: var(--muted); font-size: 12px; }
  .acct-or::before, .acct-or::after { content: ""; flex: 1; border-top: 1px solid var(--line); }
  .acct-g { width: 100%; padding: 8px; font-weight: 600; }
  .acct-sec { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 10px; }
</style>`;

// run an async action from a form, showing errors inside the dialog and disabling buttons meanwhile
async function busyForm(d, fn) {
  const err = d.querySelector(".acct-err"), btns = [...d.querySelectorAll("button")];
  if (err) err.textContent = "";
  btns.forEach(b => b.disabled = true);
  try { await fn(); }
  catch (e) { if (err) err.textContent = e.message; else page.toast(e.message); }
  finally { btns.forEach(b => b.disabled = false); }
}
const val = (d, n) => (d.querySelector(`[name="${n}"]`) || {}).value || "";

function openSignIn(mode = "login") {
  const create = mode === "create";
  const d = dialog(`${ACCT_CSS}
    <h3 style="margin-top:0">${create ? "Create an account" : "Sign in to sync"}</h3>
    <p class="muted" style="margin-top:0">Keep your sets, bonds and settings in sync across your devices.</p>
    ${hasGoogle ? `<button class="acct-g" data-a="google">Continue with Google</button>${hasUser ? `<div class="acct-or">or with a TenkaPlanner account</div>` : ""}` : ""}
    ${hasUser ? `<form>
      ${field("username", "Username", "text", `autocomplete="username" maxlength="20" required`)}
      ${field("password", "Password", "password", `autocomplete="${create ? "new-password" : "current-password"}" minlength="8" maxlength="64" required`)}
      ${create ? field("password2", "Repeat password", "password", `autocomplete="new-password" required`) +
        field("email", "Recovery email (optional)", "email", `autocomplete="email" placeholder="Only used to recover your username or password"`) +
        `<p class="muted" style="font-size:12px; margin:4px 0">Without a recovery email, a forgotten password can't be reset.
          You can add one later. <a href="privacy.html" target="_blank" style="color:var(--accent)">Privacy policy</a></p>` : ""}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:space-between">
        <span>${create ? `<button type="button" class="acct-link" data-a="login">I already have an account</button>`
          : `<button type="button" class="acct-link" data-a="create">Create account</button> · <button type="button" class="acct-link" data-a="forgot">Forgot username or password?</button>`}</span>
        <span class="row"><button type="button" data-a="cancel">Cancel</button><button type="submit">${create ? "Create account" : "Sign in"}</button></span>
      </div></form>` : `<div class="row" style="justify-content:flex-end; margin-top:8px"><button data-a="cancel">Cancel</button></div>`}`);
  const form = d.querySelector("form");
  if (form) {
    form.onsubmit = e => {
      e.preventDefault();
      busyForm(d, async () => {
        const username = val(d, "username").trim(), password = val(d, "password");
        if (create && password !== val(d, "password2")) throw new Error("The passwords don't match.");
        const r = await api("POST", create ? "/auth/register" : "/auth/login", create ? { username, password, email: val(d, "email").trim() } : { username, password });
        d.close();
        startUser(r);
        page.toast(create ? `Account ${r.user.username} created. Syncing…` : `Signed in as ${r.user.username}`);
      });
    };
    setTimeout(() => d.querySelector('[name="username"]').focus(), 0);
  }
  d.onclick = async e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    const act = a.dataset.a;
    if (act === "cancel") d.close();
    if (act === "create" || act === "login") { d.close(); openSignIn(act); }
    if (act === "forgot") { d.close(); openForgot(); }
    if (act === "google") { d.close(); await signInGoogle(); }
  };
}

function openForgot() {
  const d = dialog(`${ACCT_CSS}
    <h3 style="margin-top:0">Recover your account</h3>
    <p class="muted" style="margin-top:0">This only works if the account has a recovery email.</p>
    <form data-f="pw">${field("username", "Forgot your password? Enter your username", "text", `autocomplete="username" required`)}
      <div class="row" style="justify-content:flex-end"><button type="submit">Email me a reset link</button></div></form>
    <div class="acct-sec"><form data-f="name">${field("email", "Forgot your username? Enter your recovery email", "email", `autocomplete="email" required`)}
      <div class="row" style="justify-content:flex-end"><button type="submit">Email me my username</button></div></form></div>
    <div class="acct-err"></div>
    <div class="row" style="justify-content:space-between; margin-top:8px">
      <button type="button" class="acct-link" data-a="back">← Back to sign in</button><button type="button" data-a="cancel">Close</button></div>`);
  d.querySelectorAll("form").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      if (f.dataset.f === "pw") {
        await api("POST", "/recover/password", { username: val(d, "username").trim() });
        d.querySelector(".acct-err").textContent = "";
        page.toast("If that account has a recovery email, a reset link is on its way (check spam too).");
      } else {
        await api("POST", "/recover/username", { email: val(d, "email").trim() });
        page.toast("If any account uses that email, its username is on its way (check spam too).");
      }
    });
  });
  d.onclick = e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    d.close();
    if (a.dataset.a === "back") openSignIn("login");
  };
}

function openReset(token) {
  const d = dialog(`${ACCT_CSS}
    <h3 style="margin-top:0">Choose a new password</h3>
    <form>${field("password", "New password", "password", `autocomplete="new-password" minlength="8" maxlength="64" required`)}
      ${field("password2", "Repeat new password", "password", `autocomplete="new-password" required`)}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" data-a="cancel">Cancel</button><button type="submit">Save password</button></div></form>`);
  d.querySelector("[data-a=cancel]").onclick = () => d.close();
  d.querySelector("form").onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      if (val(d, "password") !== val(d, "password2")) throw new Error("The passwords don't match.");
      await api("POST", "/recover/reset", { token, newPassword: val(d, "password") });
      d.close();
      page.toast("Password changed. Sign in with your new password.");
      if (backend && backend.kind === "user") signedOut();
      openSignIn("login");
    });
  };
}

function openAccount() {
  const b = backend;
  if (b.kind === "google") {
    const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">Sync account</h3>
      <p>Signed in with Google as <b>${esc(b.email)}</b>.</p>
      <p class="muted">Signing out keeps your data on this device.</p>
      <div class="row" style="justify-content:flex-end"><button data-a="close">Close</button><button data-a="out">Sign out</button></div>`);
    d.onclick = async e => {
      const a = e.target.closest("[data-a]"); if (!a) return;
      d.close();
      if (a.dataset.a === "out") { await b.signOut(); signedOut("Signed out. Your data stays on this device."); }
    };
    return;
  }
  const u = b.user;
  const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">Sync account</h3>
    <p style="margin-top:0">Signed in as <b>${esc(u.username)}</b>.</p>
    <div class="acct-sec"><b>Recovery email</b>
      <p class="muted" style="margin:4px 0">${u.email ? `Currently <b>${esc(u.email)}</b>.` : "None. Without one, a forgotten password can't be reset."}</p>
      <form data-f="email">${field("email", "New recovery email (leave empty to remove it)", "email", `value="${esc(u.email || "")}" autocomplete="email"`)}
        ${field("password", "Current password", "password", `autocomplete="current-password" required`)}
        <div class="row" style="justify-content:flex-end"><button type="submit">Save email</button></div></form></div>
    <div class="acct-sec"><b>Change password</b>
      <form data-f="pw">${field("password", "Current password", "password", `autocomplete="current-password" required`)}
        ${field("newPassword", "New password", "password", `autocomplete="new-password" minlength="8" maxlength="64" required`)}
        <div class="row" style="justify-content:flex-end"><button type="submit">Change password</button></div></form></div>
    <div class="acct-err"></div>
    <div class="acct-sec row" style="justify-content:space-between">
      <button type="button" class="acct-link" data-a="delete" style="color:#ff8a8a">Delete account…</button>
      <span class="row"><button type="button" data-a="close">Close</button><button type="button" data-a="out">Sign out</button></span></div>`);
  d.querySelectorAll("form").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const v = n => f.querySelector(`[name="${n}"]`).value;
    busyForm(d, async () => {
      if (f.dataset.f === "email") {
        const r = await b.call("POST", "/account/email", { email: v("email").trim(), password: v("password") });
        b.user = r.user; saveJSON(ACCOUNT, { ...loadJSON(ACCOUNT), user: r.user });
        d.close(); page.toast(r.user.email ? "Recovery email saved" : "Recovery email removed");
      } else {
        const r = await b.call("POST", "/account/password", { password: v("password"), newPassword: v("newPassword") });
        d.close(); startUser({ token: r.token, user: b.user });
        page.toast("Password changed. Other devices need to sign in again.");
      }
    });
  });
  d.onclick = async e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    if (a.dataset.a === "close") d.close();
    if (a.dataset.a === "out") { d.close(); await b.signOut(); signedOut("Signed out. Your data stays on this device."); }
    if (a.dataset.a === "delete") { d.close(); openDelete(b); }
  };
}

function openDelete(b) {
  const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">Delete account ${esc(b.user.username)}?</h3>
    <p class="muted" style="margin-top:0">This permanently deletes the account and its cloud copy. It can't be undone.
      The data on this device stays.</p>
    <form>${field("password", "Password", "password", `autocomplete="current-password" required`)}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" data-a="cancel">Cancel</button><button type="submit" style="border-color:#ff8a8a">Delete permanently</button></div></form>`);
  d.querySelector("[data-a=cancel]").onclick = () => d.close();
  d.querySelector("form").onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      await b.call("POST", "/account/delete", { password: val(d, "password") });
      d.close(); signedOut("Account deleted. Your data stays on this device.");
    });
  };
}

// ---------------------------------------------------------------- start

if (page && btn && (hasGoogle || hasUser)) {
  btn.onclick = () => backend ? openAccount() : openSignIn("login");
  const acct = loadJSON(ACCOUNT);
  // browsers that synced with Google before username accounts existed: resume Google
  if (!acct.kind && meta.uid && !String(meta.uid).startsWith("user:")) acct.kind = "google";
  if (acct.kind === "user" && acct.token && hasUser) startUser(acct);
  else if (acct.kind === "google" && hasGoogle) {
    status("☁ Connecting…");
    startGoogle().catch(e => { console.warn("Google sign-in unavailable:", e); signedOutStatus(); page.toast("Couldn't reach Google to resume syncing."); });
  } else signedOutStatus();
  const m = /#reset=([\w-]+)/.exec(location.hash);
  if (m && hasUser) { history.replaceState(null, "", location.pathname + location.search); openReset(m[1]); }
}

// ---------------------------------------------------------------- helpers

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
