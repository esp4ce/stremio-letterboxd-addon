-- Migration: 011_create_public_catalogs
-- Last loaded copy of each public catalog (lists, public watchlists, popular, top 250).
-- Memory loses it on every restart, and upstream then rate-limits the reload: this
-- copy is served instead of an empty row. Purged once unused for 30 days.

CREATE TABLE IF NOT EXISTS public_catalogs (
  cache_key TEXT PRIMARY KEY,
  metas TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_public_catalogs_updated ON public_catalogs (updated_at);
