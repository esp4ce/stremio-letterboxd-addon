-- Migration: 017_create_film_ratings
-- The Letterboxd average rating of a film, as Unseen posters draw it (esp4ce/unseen-core#18):
-- kept across restarts so a film once read keeps its rating for every member, and read again
-- in the background as it comes due. Film data only, never a member.

CREATE TABLE IF NOT EXISTS film_ratings (
  letterboxd_film_id TEXT PRIMARY KEY,
  rating REAL,                     -- null while the film has no average yet
  ratings_count INTEGER NOT NULL,
  read_at INTEGER NOT NULL         -- ms since epoch
) WITHOUT ROWID;
