-- Migration: 026_create_rejected_sessions
-- Upstream rejected the session stored for a member: only signing in again gives another one.
-- That was known in memory alone, and forgotten at each restart and after an hour; whoever asks
-- whether a member's session has expired was then told it had not. It is kept here instead, with
-- a digest of the stored token it was said of: it holds for that token only, so it says nothing
-- of the one a sign-in stores after it, and the row goes once a renewal went through.

CREATE TABLE IF NOT EXISTS rejected_sessions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_digest TEXT NOT NULL     -- SHA-256 of the stored (encrypted) token upstream rejected
) WITHOUT ROWID;
