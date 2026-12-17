-- Migration: 015_create_absorbed_accounts
-- Linking Letterboxd to an account born from Stremio or Nuvio, when another Stremboxd Account
-- already holds that Letterboxd identity, merges the two: the Letterboxd account survives (its
-- install URL holds its id) and the other one is deleted. Polar knows a customer by its
-- external_customer_id, which never changes once set, so the merged account's id is kept here:
-- the survivor's supporter access also reads Polar under it.

CREATE TABLE IF NOT EXISTS absorbed_accounts (
  absorbed_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  absorbed_at TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_absorbed_accounts_user ON absorbed_accounts (user_id);
