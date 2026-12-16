-- Migration: 013_create_identities
-- A Stremboxd Account holds Linked Identities (ADR 0006): one row per platform
-- account that signs the member in. Step 1 only copies each letterboxd_id here;
-- users.letterboxd_id and users.encrypted_refresh_token stay the source of truth
-- until reads move over, so encrypted_secret is left empty for Letterboxd.

CREATE TABLE IF NOT EXISTS identities (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,          -- 'letterboxd', later 'stremio', 'nuvio'
  provider_user_id TEXT NOT NULL,  -- the account's id on that platform
  encrypted_secret TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (provider, provider_user_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_identities_user ON identities (user_id);

INSERT OR IGNORE INTO identities (user_id, provider, provider_user_id)
  SELECT id, 'letterboxd', letterboxd_id FROM users;
