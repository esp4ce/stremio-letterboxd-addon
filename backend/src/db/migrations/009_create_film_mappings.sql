-- Migration: 009_create_film_mappings
-- IMDb id → Letterboxd film id. The mapping never changes, and finding it can cost an
-- upstream search: kept across restarts so each film is resolved once. No member data.

CREATE TABLE IF NOT EXISTS film_mappings (
  imdb_id TEXT PRIMARY KEY,
  letterboxd_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;
