-- Migration: 027_create_kept_sessions
-- The session upstream gives a member is good for an hour. It was held in memory alone, so every
-- restart had each member's session renewed again, all at once, on the endpoint upstream limits
-- most. It is kept here instead, encrypted as the stored token is, with a digest of the stored
-- token it was given for: it holds for that token only, so it is never the session of what a
-- sign-in or another Letterboxd account stores after it.

CREATE TABLE IF NOT EXISTS kept_sessions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_digest TEXT NOT NULL,     -- SHA-256 of the stored (encrypted) token the session was given for
  encrypted_session TEXT NOT NULL,
  expires_at INTEGER NOT NULL     -- Unix time in milliseconds
) WITHOUT ROWID;
