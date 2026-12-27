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
//    whichever side changed a part wins it. Settings changed on both sides: merged value by value (merge3), so the
//    event planner's claims, choices and storage changed on one device aren't lost to another's.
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

// page text in the chosen language (js/i18n.js)
const T = (k, v) => (window.tx ? window.tx(k, v) : k);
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

// the button keeps its text as keys, so a language change can redraw it
let shown = null;
function status(key, titleKey = "", vars) {
  shown = [key, titleKey, vars];
  btn.hidden = false; btn.disabled = false; btn.textContent = T(key, vars); btn.title = titleKey ? T(titleKey, vars) : "";
}
document.addEventListener("tk-lang", () => { if (shown) status(...shown); });
const synced = () => status("sy.synced", "sy.synced.title", { who: backend.label });
const signedOutStatus = () => status("sy.signIn", "sy.signIn.title");

function attach(b) {
  detach();
  backend = b;
  status("sy.connecting");
  window.tkSync = { changed: schedule };
  stopWatch = b.watch(onRemote, err => {
    if (err && err.signedOut) { signedOut(T("sy.ended")); return; }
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
  status("sy.offline", "sy.offline.title");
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
  status("sy.saving");
  timer = setTimeout(upload, 1500);
}

async function upload() {
  if (!backend || busy || choosing) return;
  if (!dirty() && base() != null) return synced();
  const b = backend;
  busy = true; status("sy.saving");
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
    if (e && e.signedOut) return signedOut(T("sy.ended"));
    offline(e);
  }
}
window.addEventListener("online", () => { if (backend && dirty()) upload(); });

// The cloud copy is newer than the last sync: combine it with this device's state.
async function reconcile(remote) {
  if (remote.data == null) { remember(remote.rev, null); return upload(); }
  if (dirty() && base() != null && window.evReady) {   // both may have changed: merging needs the event data
    const b = backend;
    try { await window.evReady(); } catch (e) { if (backend === b) offline(e); return; }
    if (backend !== b || busy || choosing || remote.rev === knownRev()) return;   // changed meanwhile: that sync goes on
  }
  const R = parts(remote.data), L = parts(local()), B = base() != null ? parts(base()) : null;
  if (R.all === L.all) { remember(remote.rev, R.all); return synced(); }
  if (!dirty()) { page.apply(R.all); remember(remote.rev, R.all); page.toast(T("sy.updated")); return synced(); }
  // who changed what since the last sync (no last sync: treat both as changed)
  const side = k => L[k] === R[k] ? "same" : B && L[k] === B[k] ? "cloud" : B && R[k] === B[k] ? "local" : "both";
  let data = side("data"), settings = side("settings");
  if (!B && data !== "both") settings = "cloud";   // first sync here with the same data: use the account's settings
  let dataOut = data === "local" ? L.dataObj : R.dataObj;
  if (data === "both") {
    choosing = true;
    status("sy.waiting");
    const c = await chooseVersion(remote, R, L);
    choosing = false;
    dataOut = c === "cloud" ? R.dataObj : c === "local" ? L.dataObj : merge(R.dataObj, L.dataObj);
    if (!B) settings = c === "cloud" ? "cloud" : "local";   // first sync on this device: settings follow the choice
  }
  const settingsOut = settings === "cloud" || settings === "same" ? R.settingsObj : settings === "local" || !B ? L.settingsObj
    : mergeSettings(B.settingsObj, L.settingsObj, R.settingsObj);   // both changed: value by value
  const out = canon(JSON.stringify({ ...settingsOut, ...dataOut }));
  if (out !== local()) page.apply(out);
  remember(remote.rev, R.all);        // based on the cloud copy now, so an upload goes through
  if (out !== R.all) upload(); else synced();
}

function chooseVersion(remote, R, L) {
  const label = n => (window.nameLabel ? window.nameLabel(n) : n);
  const sum = d => d.sets.map(x => `${label(x.name)} ${x.ids.length}`).join(" · ");
  const when = remote.updatedAt ? new Date(remote.updatedAt).toLocaleString() : T("sy.unknownTime");
  return new Promise(res => {
    const d = dialog(`<h3 style="margin-top:0">${T("sy.ch.title")}</h3>
      <p class="muted" style="margin-top:0">${T("sy.ch.text")}</p>
      <p><b>${T("sy.ch.cloud")}</b> (${T("sy.ch.saved", { when: esc(when) })}${remote.device ? T("sy.ch.from", { device: esc(remote.device) }) : ""})<br><span class="muted">${esc(sum(R.dataObj))}</span></p>
      <p><b>${T("sy.ch.local")}</b><br><span class="muted">${esc(sum(L.dataObj))}</span></p>
      <p class="muted">${T("sy.ch.merge")}</p>
      <div class="row" style="justify-content:flex-end; gap:8px">
        <button data-c="cloud">${T("sy.ch.useCloud")}</button><button data-c="local">${T("sy.ch.useLocal")}</button><button data-c="merge">${T("sy.ch.doMerge")}</button></div>`,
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
    if (e.code === "auth/popup-blocked") { page.toast(T("sy.popup")); return false; }
    console.error(e);
    page.toast(e.code ? T("sy.gFail", { code: e.code }) : T("sy.gUnreachable"));
    return false;
  }
}

// ---------------------------------------------------------------- username accounts (our server)

// server error codes with a message of their own (i18n keys "err.<code>")
const ERRORS = ["username_taken", "bad_username", "bad_password", "bad_password_current", "bad_email", "bad_login", "bad_reset",
  "too_many", "mail_unavailable", "mail_failed", "signed_out"];
class ApiError extends Error {
  constructor(code, status) { super(ERRORS.includes(code) ? T("err." + code) : T("err.server", { code: code || status })); this.code = code; this.signedOut = status === 401 && code === "signed_out"; }
}
async function api(method, path, body, token) {
  let r;
  try {
    r = await fetch(accountApi + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw Object.assign(new Error(T("err.network")), { network: true }); }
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
    <h3 style="margin-top:0">${T(create ? "ac.create.h" : "ac.signin.h")}</h3>
    <p class="muted" style="margin-top:0">${T("ac.intro")}</p>
    ${hasGoogle ? `<button class="acct-g" data-a="google">${T("ac.google")}</button>${hasUser ? `<div class="acct-or">${T("ac.or")}</div>` : ""}` : ""}
    ${hasUser ? `<form>
      ${field("username", T("ac.username"), "text", `autocomplete="username" maxlength="20" required`)}
      ${field("password", T("ac.password"), "password", `autocomplete="${create ? "new-password" : "current-password"}" minlength="8" maxlength="64" required`)}
      ${create ? field("password2", T("ac.password2"), "password", `autocomplete="new-password" required`) +
        field("email", T("ac.email"), "email", `autocomplete="email" placeholder="${esc(T("ac.email.ph"))}"`) +
        `<p class="muted" style="font-size:12px; margin:4px 0">${T("ac.noEmail")} <a href="privacy.html" target="_blank" style="color:var(--accent)">${T("privacy")}</a></p>` : ""}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:space-between">
        <span>${create ? `<button type="button" class="acct-link" data-a="login">${T("ac.haveAccount")}</button>`
          : `<button type="button" class="acct-link" data-a="create">${T("ac.create")}</button> · <button type="button" class="acct-link" data-a="forgot">${T("ac.forgot")}</button>`}</span>
        <span class="row"><button type="button" data-a="cancel">${T("dlg.cancel")}</button><button type="submit">${T(create ? "ac.create" : "ac.signin")}</button></span>
      </div></form>` : `<div class="row" style="justify-content:flex-end; margin-top:8px"><button data-a="cancel">${T("dlg.cancel")}</button></div>`}`);
  const form = d.querySelector("form");
  if (form) {
    form.onsubmit = e => {
      e.preventDefault();
      busyForm(d, async () => {
        const username = val(d, "username").trim(), password = val(d, "password");
        if (create && password !== val(d, "password2")) throw new Error(T("err.mismatch"));
        const r = await api("POST", create ? "/auth/register" : "/auth/login", create ? { username, password, email: val(d, "email").trim() } : { username, password });
        d.close();
        startUser(r);
        page.toast(T(create ? "ac.created" : "ac.signedInAs", { name: r.user.username }));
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
    <h3 style="margin-top:0">${T("ac.recover.h")}</h3>
    <p class="muted" style="margin-top:0">${T("ac.recover.text")}</p>
    <form data-f="pw">${field("username", T("ac.forgotPw"), "text", `autocomplete="username" required`)}
      <div class="row" style="justify-content:flex-end"><button type="submit">${T("ac.sendReset")}</button></div></form>
    <div class="acct-sec"><form data-f="name">${field("email", T("ac.forgotName"), "email", `autocomplete="email" required`)}
      <div class="row" style="justify-content:flex-end"><button type="submit">${T("ac.sendName")}</button></div></form></div>
    <div class="acct-err"></div>
    <div class="row" style="justify-content:space-between; margin-top:8px">
      <button type="button" class="acct-link" data-a="back">${T("ac.back")}</button><button type="button" data-a="cancel">${T("ac.close")}</button></div>`);
  d.querySelectorAll("form").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      if (f.dataset.f === "pw") {
        await api("POST", "/recover/password", { username: val(d, "username").trim(), lang: lang() });
        d.querySelector(".acct-err").textContent = "";
        page.toast(T("ac.resetSent"));
      } else {
        await api("POST", "/recover/username", { email: val(d, "email").trim(), lang: lang() });
        page.toast(T("ac.nameSent"));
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
    <h3 style="margin-top:0">${T("ac.newPw.h")}</h3>
    <form>${field("password", T("ac.newPw"), "password", `autocomplete="new-password" minlength="8" maxlength="64" required`)}
      ${field("password2", T("ac.newPw2"), "password", `autocomplete="new-password" required`)}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" data-a="cancel">${T("dlg.cancel")}</button><button type="submit">${T("ac.savePw")}</button></div></form>`);
  d.querySelector("[data-a=cancel]").onclick = () => d.close();
  d.querySelector("form").onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      if (val(d, "password") !== val(d, "password2")) throw new Error(T("err.mismatch"));
      await api("POST", "/recover/reset", { token, newPassword: val(d, "password") });
      d.close();
      page.toast(T("ac.pwChangedSignIn"));
      if (backend && backend.kind === "user") signedOut();
      openSignIn("login");
    });
  };
}

function openAccount() {
  const b = backend;
  if (b.kind === "google") {
    const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">${T("ac.account.h")}</h3>
      <p>${T("ac.googleAs", { email: esc(b.email) })}</p>
      <p class="muted">${T("ac.signOutKeeps")}</p>
      <div class="row" style="justify-content:flex-end"><button data-a="close">${T("ac.close")}</button><button data-a="out">${T("ac.signOut")}</button></div>`);
    d.onclick = async e => {
      const a = e.target.closest("[data-a]"); if (!a) return;
      d.close();
      if (a.dataset.a === "out") { await b.signOut(); signedOut(T("ac.signedOut")); }
    };
    return;
  }
  const u = b.user;
  const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">${T("ac.account.h")}</h3>
    <p style="margin-top:0">${T("ac.userAs", { name: esc(u.username) })}</p>
    <div class="acct-sec"><b>${T("ac.recEmail")}</b>
      <p class="muted" style="margin:4px 0">${u.email ? T("ac.currently", { email: esc(u.email) }) : T("ac.noneSet")}</p>
      <form data-f="email">${field("email", T("ac.newEmail"), "email", `value="${esc(u.email || "")}" autocomplete="email"`)}
        ${field("password", T("ac.curPw"), "password", `autocomplete="current-password" required`)}
        <div class="row" style="justify-content:flex-end"><button type="submit">${T("ac.saveEmail")}</button></div></form></div>
    <div class="acct-sec"><b>${T("ac.changePw")}</b>
      <form data-f="pw">${field("password", T("ac.curPw"), "password", `autocomplete="current-password" required`)}
        ${field("newPassword", T("ac.newPw"), "password", `autocomplete="new-password" minlength="8" maxlength="64" required`)}
        <div class="row" style="justify-content:flex-end"><button type="submit">${T("ac.changePw")}</button></div></form></div>
    <div class="acct-err"></div>
    <div class="acct-sec row" style="justify-content:space-between">
      <button type="button" class="acct-link" data-a="delete" style="color:#ff8a8a">${T("ac.delete")}</button>
      <span class="row"><button type="button" data-a="close">${T("ac.close")}</button><button type="button" data-a="out">${T("ac.signOut")}</button></span></div>`);
  d.querySelectorAll("form").forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const v = n => f.querySelector(`[name="${n}"]`).value;
    busyForm(d, async () => {
      if (f.dataset.f === "email") {
        const r = await b.call("POST", "/account/email", { email: v("email").trim(), password: v("password") });
        b.user = r.user; saveJSON(ACCOUNT, { ...loadJSON(ACCOUNT), user: r.user });
        d.close(); page.toast(T(r.user.email ? "ac.emailSaved" : "ac.emailRemoved"));
      } else {
        const r = await b.call("POST", "/account/password", { password: v("password"), newPassword: v("newPassword") });
        d.close(); startUser({ token: r.token, user: b.user });
        page.toast(T("ac.pwChanged"));
      }
    });
  });
  d.onclick = async e => {
    const a = e.target.closest("[data-a]"); if (!a) return;
    if (a.dataset.a === "close") d.close();
    if (a.dataset.a === "out") { d.close(); await b.signOut(); signedOut(T("ac.signedOut")); }
    if (a.dataset.a === "delete") { d.close(); openDelete(b); }
  };
}

function openDelete(b) {
  const d = dialog(`${ACCT_CSS}<h3 style="margin-top:0">${T("ac.del.h", { name: esc(b.user.username) })}</h3>
    <p class="muted" style="margin-top:0">${T("ac.del.text")}</p>
    <form>${field("password", T("ac.password"), "password", `autocomplete="current-password" required`)}
      <div class="acct-err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" data-a="cancel">${T("dlg.cancel")}</button><button type="submit" style="border-color:#ff8a8a">${T("ac.del.do")}</button></div></form>`);
  d.querySelector("[data-a=cancel]").onclick = () => d.close();
  d.querySelector("form").onsubmit = e => {
    e.preventDefault();
    busyForm(d, async () => {
      await b.call("POST", "/account/delete", { password: val(d, "password") });
      d.close(); signedOut(T("ac.deleted"));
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
    status("sy.connecting");
    startGoogle().catch(e => { console.warn("Google sign-in unavailable:", e); signedOutStatus(); page.toast(T("sy.gResume")); });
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

// Three-way merge of settings (b: the last synced copy, l: this device, r: the cloud): a value only one side changed
// takes that side's; one both changed: objects merge key by key; lists of plain values keep what's in all three plus
// what each side added (so a claim on one device and another claim elsewhere both stay, and an undo stays undone);
// the last reset handed out is the later one; anything else: this device's. The potions in storage, the contracts and
// the points from used potions are then worked out by evMergeFix (js/eventplan.js).
function merge3(b, l, r, path = "") {
  const same = (x, y) => (x === undefined || y === undefined) ? x === y : canon(JSON.stringify(x)) === canon(JSON.stringify(y));
  if (same(l, r)) return l;
  if (same(l, b)) return r;
  if (same(r, b)) return l;
  const obj = v => v && typeof v === "object" && !Array.isArray(v);
  if (obj(l) && obj(r)) {
    const out = {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
      const v = merge3(obj(b) ? b[k] : undefined, l[k], r[k], path + "." + k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  const plain = a => Array.isArray(a) && a.every(x => x === null || typeof x !== "object");
  if (plain(l) && plain(r)) {
    const B = plain(b) ? b : [];
    return [...new Set([...B.filter(x => l.includes(x) && r.includes(x)), ...l.filter(x => !B.includes(x)), ...r.filter(x => !B.includes(x))])];
  }
  if (typeof l === "number" && typeof r === "number") {
    if (/\.evplan\.inv\.resetT$/.test(path)) return Math.max(l, r);
  }
  return l;
}

function mergeSettings(b, l, r) {
  const out = merge3(b, l, r);
  try { window.evMergeFix?.(b, l, r, out); } catch (e) { console.warn("evMergeFix:", e); }   // potions, contracts and their points
  return out;
}

// the page language, for recovery emails
function lang() { return window.curLang ? window.curLang() : "en"; }

function deviceName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "device";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${br} on ${os}`;
}
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
