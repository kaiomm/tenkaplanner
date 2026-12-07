-- TenkaPlanner account server (Cloudflare D1). Safe to run again: only creates what is missing.

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL,              -- as typed at sign-up (shown to the user)
  name_key    TEXT NOT NULL UNIQUE,       -- normalised username, for case-insensitive lookups
  pass_hash   TEXT NOT NULL,              -- "pbkdf2$<iterations>$<salt b64>$<hash b64>"
  email       TEXT,                       -- optional recovery email
  email_key   TEXT,                       -- lower-cased email, for recovery lookups
  created_at  INTEGER NOT NULL,
  data        TEXT,                       -- synced page state (JSON string), NULL until the first upload
  rev         INTEGER NOT NULL DEFAULT 0, -- +1 per upload
  updated_at  INTEGER,
  device      TEXT
);
CREATE INDEX IF NOT EXISTS users_email ON users(email_key);

-- Signed-in browsers. Only a SHA-256 of each token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  last_used   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Password reset links (single use, 1 hour).
CREATE TABLE IF NOT EXISTS resets (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- Simple fixed-window rate limits.
CREATE TABLE IF NOT EXISTS limits (
  k           TEXT PRIMARY KEY,
  n           INTEGER NOT NULL,
  window_end  INTEGER NOT NULL
);
