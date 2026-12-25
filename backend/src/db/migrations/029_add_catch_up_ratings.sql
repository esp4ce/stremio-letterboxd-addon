-- Migration: 029_add_catch_up_ratings
-- A Catch-Up may write Ratings, for a member who turned on the writing of their Trakt ratings.
--
-- They are writes of the plan like the others: held in its queue, after its last Diary Entry and
-- Watch Flag, and counted in its tally. The queue takes a third kind, which SQLite only allows by
-- building the table anew: its rows are kept as they are, in their order.

CREATE TABLE traktboxd_catch_up_writes_v2 (
  user_id TEXT NOT NULL REFERENCES traktboxd_catch_up_runs(user_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,             -- its place in the plan: the oldest Trakt Play first, the Ratings last
  kind TEXT NOT NULL CHECK (kind IN ('diary', 'watch_flag', 'rating')),
  imdb_id TEXT NOT NULL,
  local_date TEXT,                       -- a Diary Entry's day, in the member's own timezone
  watched_at TEXT,                       -- the moment Trakt gives for it
  rewatch INTEGER,                       -- its Rewatch mark, as the plan gives it
  writing_since TEXT,                    -- set before it is sent upstream: a write that got no answer is looked for before it is sent again
  rating INTEGER CHECK (rating BETWEEN 1 AND 10), -- a Rating's value, on Trakt's scale
  rated_at TEXT,                         -- the moment it was set on Trakt
  PRIMARY KEY (user_id, position)
) WITHOUT ROWID;

INSERT INTO traktboxd_catch_up_writes_v2 (user_id, position, kind, imdb_id, local_date, watched_at, rewatch, writing_since)
  SELECT user_id, position, kind, imdb_id, local_date, watched_at, rewatch, writing_since FROM traktboxd_catch_up_writes;

DROP TABLE traktboxd_catch_up_writes;
ALTER TABLE traktboxd_catch_up_writes_v2 RENAME TO traktboxd_catch_up_writes;

-- How many Ratings the plan held, and how many were written.
ALTER TABLE traktboxd_catch_up_runs ADD COLUMN ratings INTEGER NOT NULL DEFAULT 0;
ALTER TABLE traktboxd_catch_up_runs ADD COLUMN written_ratings INTEGER NOT NULL DEFAULT 0;

-- When the Trakt rating last written for a film was set on Trakt: one set earlier is never written
-- over it. NULL when that moment is not known.
ALTER TABLE traktboxd_ratings ADD COLUMN written_rated_at TEXT;
