-- Migration: 010_create_user_catalogs
-- Last loaded copy of each member catalog. Memory loses it on every restart, and
-- upstream then rate-limits the reload: this copy is served instead of an empty row.
-- Deleted with the member, and on any change they make from Stremio.

CREATE TABLE IF NOT EXISTS user_catalogs (
  cache_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metas TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_catalogs_user ON user_catalogs (user_id);
CREATE INDEX IF NOT EXISTS idx_user_catalogs_updated ON user_catalogs (updated_at);
