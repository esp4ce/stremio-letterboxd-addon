-- Migration: 012_create_watched_library
-- Each member's Watched Library: the films carrying their Watch Flag, kept so the
-- Watched catalog sorts and filters locally instead of reloading upstream pages.
-- Film details are stored once and shared by every member who watched the film;
-- a member's own rows hold only when they marked it watched and their rating.

CREATE TABLE IF NOT EXISTS films (
  id TEXT PRIMARY KEY,           -- upstream film id
  imdb_id TEXT NOT NULL,
  is_series INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  year INTEGER,
  runtime INTEGER,
  genres TEXT,                   -- comma-separated genre codes
  poster TEXT,
  average_rating REAL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS watched_films (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  film_id TEXT NOT NULL,
  when_watched INTEGER NOT NULL, -- unix seconds the Watch Flag was set
  rating INTEGER,                -- member's rating in half stars (1–10)
  synced_at INTEGER NOT NULL DEFAULT 0, -- ms, last time upstream or Stremboxd confirmed it
  PRIMARY KEY (user_id, film_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_watched_films_recent ON watched_films (user_id, when_watched DESC);

-- The weekly Reconciliation re-reads the whole Watched relationship over several
-- background steps: rows it read are stamped (synced_at), and rows left unstamped
-- when it ends were unmarked elsewhere. An expired session stops every sync until the
-- member signs in again; any other failed background step waits (retry_at), so one
-- failing library never holds up the others.
CREATE TABLE IF NOT EXISTS watched_libraries (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  watermark INTEGER NOT NULL DEFAULT 0,  -- newest when_watched seen by a Head Sync
  full_cursor TEXT,                      -- where the Full Load resumes; NULL when not started
  complete INTEGER NOT NULL DEFAULT 0,   -- 1 once the Full Load reached the last page
  last_read_at INTEGER NOT NULL,
  last_head_sync_at INTEGER,
  last_reconciled_at INTEGER,
  reconcile_cursor TEXT,                 -- where the running Reconciliation resumes; NULL when none runs
  reconcile_started_at INTEGER,          -- ms the running Reconciliation started
  session_expired INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER                       -- ms; background steps skip the library until then
);
