-- The Trakt ratings of a member who turned that switch on: one row a film, and nothing else about
-- the film. A row is both what waits to be written and what is kept once written.
--
-- Kept once written: the film and the value written, so that a rating the member changes on Trakt
-- replaces the Rating only where Letterboxd still holds the value written from Trakt. A film whose
-- Rating the member set themselves is not kept. The whole list of a member is deleted when they turn
-- the switch off, unlink Trakt or unlink Letterboxd, and goes with their account.
CREATE TABLE IF NOT EXISTS traktboxd_ratings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  imdb_id TEXT NOT NULL,
  wanted INTEGER CHECK (wanted BETWEEN 1 AND 10),   -- the Trakt rating that waits to be written, on Trakt's scale; NULL when none waits
  rated_at TEXT,                                    -- when it was set on Trakt, while it waits: the later one wins
  written INTEGER CHECK (written BETWEEN 1 AND 10), -- the Trakt rating last written, on Trakt's scale; NULL when none was
  writing INTEGER CHECK (writing BETWEEN 1 AND 10), -- set before a value is sent upstream: a write that got no answer is looked for before another is sent
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  queued_at TEXT,                                   -- when the one that waits was handed over
  last_error TEXT,
  PRIMARY KEY (user_id, imdb_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_traktboxd_ratings_due ON traktboxd_ratings (next_attempt_at) WHERE wanted IS NOT NULL;
