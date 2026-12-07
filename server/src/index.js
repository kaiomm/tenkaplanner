// TenkaPlanner account server: username + password accounts that sync the page state, with an optional recovery email.
// Runs on Cloudflare Workers with a D1 database (see schema.sql). No dependencies.
//
// All requests and responses are JSON. Signed-in requests send "Authorization: Bearer <token>".
//   POST   /auth/register      {username, password, email?}  -> {token, user}
//   POST   /auth/login         {username, password}          -> {token, user}
//   POST   /auth/logout                                      -> {ok}
//   GET    /me                                               -> {user}
//   GET    /data[?rev=N]                                     -> {rev, data, updatedAt, device} ({rev, same:true} if rev is unchanged)
//   PUT    /data               {data, baseRev, device}       -> {rev}  or 409 {conflict:{rev, data, updatedAt, device}}
//   POST   /account/email      {email, password}             -> {user}    (email "" removes it)
//   POST   /account/password   {password, newPassword}       -> {token}   (signs out every other browser)
//   POST   /account/delete     {password}                    -> {ok}
//   POST   /recover/username   {email}                       -> {ok}      (emails the usernames using that address)
//   POST   /recover/password   {username}                    -> {ok}      (emails a reset link if the account has an email)
//   POST   /recover/reset      {token, newPassword}          -> {ok}
// Errors: {error: "<code>"} with a 4xx/5xx status. The page turns codes into messages.
//
// Settings (wrangler.toml [vars]): ALLOWED_ORIGINS, SITE_URL, SMTP_USER, MAIL_FROM_NAME.
// Secret: SMTP_PASS (app password of the SMTP_USER Gmail account; recovery emails are sent through it).

const ITERATIONS = 100000;          // PBKDF2-SHA256; the Workers runtime allows at most 100000
const SESSION_DAYS = 365;           // a session unused for this long expires
const MAX_DATA = 500000;            // bytes of synced state per account

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try { res = await route(req, env); }
    catch (e) {
      if (e instanceof HttpError) res = json({ error: e.code }, e.status);
      else { console.error(e); res = json({ error: "server" }, 500); }
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

class HttpError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const fail = (status, code) => { throw new HttpError(status, code); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const now = () => Date.now();

function corsHeaders(req, env) {
  const origin = req.headers.get("origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  const h = { "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400", vary: "origin" };
  if (allowed.includes(origin)) h["access-control-allow-origin"] = origin;
  return h;
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname, m = req.method;
  const db = env.DB;
  if (m === "GET" && p === "/") return json({ ok: true, service: "tenkaplanner" });

  if (m === "POST" && p === "/auth/register") {
    const b = await body(req);
    await limit(env, req, "register", 5, 3600);
    const username = cleanName(b.username), password = cleanPassword(b.password), email = cleanEmail(b.email);
    const key = nameKey(username);
    if (await db.prepare("SELECT 1 FROM users WHERE name_key = ?").bind(key).first()) fail(409, "username_taken");
    const r = await db.prepare("INSERT INTO users (username, name_key, pass_hash, email, email_key, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(username, key, await hashPassword(password), email || null, email ? email.toLowerCase() : null, now()).run();
    const user = await getUser(db, r.meta.last_row_id);
    return json({ token: await newSession(db, user.id), user: publicUser(user) });
  }

  if (m === "POST" && p === "/auth/login") {
    const b = await body(req);
    const key = nameKey(String(b.username || ""));
    await limit(env, req, "login", 20, 600);
    await limit(env, null, "login:" + key, 10, 600);   // per account, from any address
    const user = await db.prepare("SELECT * FROM users WHERE name_key = ?").bind(key).first();
    if (!user || !(await checkPassword(String(b.password || ""), user.pass_hash))) fail(401, "bad_login");
    return json({ token: await newSession(db, user.id), user: publicUser(user) });
  }

  if (m === "POST" && p === "/recover/username") {
    const b = await body(req);
    await limit(env, req, "recover", 5, 3600);
    const email = cleanEmail(b.email);
    if (!email) fail(400, "bad_email");
    const { results } = await db.prepare("SELECT username FROM users WHERE email_key = ?").bind(email.toLowerCase()).all();
    if (results.length) await sendMail(env, email, "Your TenkaPlanner username",
      `The TenkaPlanner account${results.length > 1 ? "s" : ""} using this email:\n\n${results.map(r => "  " + r.username).join("\n")}\n\n` +
      `Sign in at ${env.SITE_URL}\n\nIf you didn't ask for this, you can ignore this email.`);
    return json({ ok: true });   // same answer whether or not the email is known
  }

  if (m === "POST" && p === "/recover/password") {
    const b = await body(req);
    await limit(env, req, "recover", 5, 3600);
    const user = await db.prepare("SELECT * FROM users WHERE name_key = ?").bind(nameKey(String(b.username || ""))).first();
    if (user && user.email) {
      const token = randomToken();
      await db.prepare("DELETE FROM resets WHERE user_id = ? OR expires_at < ?").bind(user.id, now()).run();
      await db.prepare("INSERT INTO resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(token), user.id, now() + 3600e3).run();
      await sendMail(env, user.email, "Reset your TenkaPlanner password",
        `Someone asked to reset the password of the TenkaPlanner account "${user.username}".\n\n` +
        `Open this link within 1 hour to choose a new password:\n${env.SITE_URL}#reset=${token}\n\n` +
        `If you didn't ask for this, you can ignore this email; your password stays the same.`);
    }
    return json({ ok: true });   // same answer whether or not the account exists or has an email
  }

  if (m === "POST" && p === "/recover/reset") {
    const b = await body(req);
    await limit(env, req, "reset", 10, 3600);
    const password = cleanPassword(b.newPassword);
    const row = await db.prepare("SELECT * FROM resets WHERE token_hash = ?").bind(await sha256(String(b.token || ""))).first();
    if (!row || row.expires_at < now()) fail(400, "bad_reset");
    await db.batch([
      db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").bind(await hashPassword(password), row.user_id),
      db.prepare("DELETE FROM resets WHERE user_id = ?").bind(row.user_id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.user_id),
    ]);
    return json({ ok: true });
  }

  // ---- everything below needs a signed-in user
  const { user, tokenHash } = await auth(req, db);

  if (m === "POST" && p === "/auth/logout") {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return json({ ok: true });
  }

  if (m === "GET" && p === "/me") return json({ user: publicUser(user) });

  if (m === "GET" && p === "/data") {
    const since = url.searchParams.get("rev");
    if (since !== null && Number(since) === user.rev) return json({ rev: user.rev, same: true });
    return json({ rev: user.rev, data: user.data, updatedAt: user.updated_at, device: user.device });
  }

  if (m === "PUT" && p === "/data") {
    const b = await body(req);
    if (typeof b.data !== "string" || b.data.length > MAX_DATA) fail(400, "bad_data");
    try { JSON.parse(b.data); } catch { fail(400, "bad_data"); }
    const baseRev = Number(b.baseRev) || 0, device = String(b.device || "").slice(0, 60);
    // only writes if nobody else uploaded since baseRev
    const r = await db.prepare("UPDATE users SET data = ?, rev = rev + 1, updated_at = ?, device = ? WHERE id = ? AND rev = ?")
      .bind(b.data, now(), device, user.id, baseRev).run();
    if (!r.meta.changes) {
      const cur = await getUser(db, user.id);
      return json({ conflict: { rev: cur.rev, data: cur.data, updatedAt: cur.updated_at, device: cur.device } }, 409);
    }
    return json({ rev: baseRev + 1 });
  }

  if (m === "POST" && p === "/account/email") {
    const b = await body(req);
    await needPassword(env, req, user, b.password);
    const email = cleanEmail(b.email);
    await db.prepare("UPDATE users SET email = ?, email_key = ? WHERE id = ?").bind(email || null, email ? email.toLowerCase() : null, user.id).run();
    return json({ user: publicUser(await getUser(db, user.id)) });
  }

  if (m === "POST" && p === "/account/password") {
    const b = await body(req);
    await needPassword(env, req, user, b.password);
    const password = cleanPassword(b.newPassword);
    await db.batch([
      db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").bind(await hashPassword(password), user.id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      db.prepare("DELETE FROM resets WHERE user_id = ?").bind(user.id),
    ]);
    return json({ token: await newSession(db, user.id) });
  }

  if (m === "POST" && p === "/account/delete") {
    const b = await body(req);
    await needPassword(env, req, user, b.password);
    await db.batch([
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      db.prepare("DELETE FROM resets WHERE user_id = ?").bind(user.id),
      db.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
    ]);
    return json({ ok: true });
  }

  fail(404, "not_found");
}

// ---------- helpers

async function body(req) {
  if (!(req.headers.get("content-type") || "").includes("application/json")) fail(415, "json_only");
  try { const b = await req.json(); if (b && typeof b === "object") return b; } catch {}
  fail(400, "bad_json");
}

// usernames: 3-20 letters (any script, so Chinese / Japanese / Korean names work), digits, _ . -
function cleanName(v) {
  const s = String(v || "").normalize("NFKC").trim();
  if (!/^[\p{L}\p{N}_.-]{3,20}$/u.test(s)) fail(400, "bad_username");
  return s;
}
const nameKey = s => s.normalize("NFKC").trim().toLowerCase();
function cleanPassword(v) {
  const s = String(v || "");
  if (s.length < 8 || s.length > 64) fail(400, "bad_password");
  return s;
}
function cleanEmail(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (s.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(400, "bad_email");
  return s;
}

const getUser = (db, id) => db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
const publicUser = u => ({ id: u.id, username: u.username, email: u.email || "" });

async function auth(req, db) {
  const m = /^Bearer (\S+)$/.exec(req.headers.get("authorization") || "");
  if (!m) fail(401, "signed_out");
  const tokenHash = await sha256(m[1]);
  const s = await db.prepare("SELECT * FROM sessions WHERE token_hash = ?").bind(tokenHash).first();
  if (!s || s.last_used < now() - SESSION_DAYS * 864e5) fail(401, "signed_out");
  const user = await getUser(db, s.user_id);
  if (!user) fail(401, "signed_out");
  if (s.last_used < now() - 864e5)   // refresh at most once a day
    await db.prepare("UPDATE sessions SET last_used = ? WHERE token_hash = ?").bind(now(), tokenHash).run();
  return { user, tokenHash };
}

async function needPassword(env, req, user, password) {
  await limit(env, null, "pw:" + user.id, 10, 600);
  if (!(await checkPassword(String(password || ""), user.pass_hash))) fail(403, "bad_password_current");
}

async function newSession(db, userId) {
  const token = randomToken();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, last_used) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, now(), now()).run();
  return token;
}

async function limit(env, req, action, max, seconds) {
  const ip = req ? req.headers.get("cf-connecting-ip") || "local" : "";
  const k = req ? `${action}:${ip}` : action, t = now();
  const row = await env.DB.prepare(
    `INSERT INTO limits (k, n, window_end) VALUES (?1, 1, ?2)
     ON CONFLICT(k) DO UPDATE SET n = CASE WHEN window_end < ?3 THEN 1 ELSE n + 1 END,
                                  window_end = CASE WHEN window_end < ?3 THEN ?2 ELSE window_end END
     RETURNING n`).bind(k, t + seconds * 1000, t).first();
  if (row.n > max) fail(429, "too_many");
  if (Math.random() < 0.01) await env.DB.prepare("DELETE FROM limits WHERE window_end < ?").bind(t).run();
}

// ---------- crypto

const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function randomToken() {
  return b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256(s) { return b64(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(await pbkdf2(password, salt, ITERATIONS))}`;
}
async function checkPassword(password, stored) {
  const [kind, it, salt, hash] = String(stored).split("$");
  if (kind !== "pbkdf2") return false;
  const a = new Uint8Array(await pbkdf2(password, unb64(salt), Number(it))), b = unb64(hash);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];   // constant time
  return diff === 0;
}

// ---------- email: SMTP (a Gmail account with an app password) over Cloudflare TCP sockets

async function sendMail(env, to, subject, text) {
  if (!env.SMTP_USER || !env.SMTP_PASS) {
    if (env.DEV_LOG_MAIL) { console.log(`[mail to ${to}] ${subject}\n${text}`); return; }
    fail(503, "mail_unavailable");
  }
  let mailer;
  try {
    const { WorkerMailer } = await import("worker-mailer");
    mailer = await WorkerMailer.connect({
      host: env.SMTP_HOST || "smtp.gmail.com", port: Number(env.SMTP_PORT || 465), secure: true,
      credentials: { username: env.SMTP_USER, password: env.SMTP_PASS }, authType: "plain",
      socketTimeoutMs: 15000, responseTimeoutMs: 15000,
    });
    await mailer.send({ from: { name: env.MAIL_FROM_NAME || "TenkaPlanner", email: env.SMTP_USER }, to: { email: to }, subject, text });
  } catch (e) {
    console.error("mail failed", e && e.message);
    fail(502, "mail_failed");
  } finally {
    if (mailer) try { await mailer.close(); } catch {}
  }
}
