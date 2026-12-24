-- Migration: 023_create_traktboxd_catch_up
-- A Catch-Up plan a member approved, handed over by the Traktboxd service to be written here.
--
-- The run: one row a member, their last one. Its state, its counters and its dates, and nothing
-- about films: it stays once the run has ended, so that its tally can still be told.
--
-- The writes: the queue of what is left to write, in the order of the plan. The only place the
-- films of a Catch-Up are held: a row is removed as it is written, and none is left once the run
-- has ended. No title, no username, nothing beyond the IMDb id and the day of a viewing.

CREATE TABLE IF NOT EXISTS traktboxd_catch_up_runs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,                  -- the id of the preview the member approved
  letterboxd_id TEXT NOT NULL,           -- the Letterboxd account it was approved for: it is written to no other
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'finished', 'stopped')),
  diary_entries INTEGER NOT NULL,        -- how many the plan held, of each kind
  watch_flags INTEGER NOT NULL,
  written_diary_entries INTEGER NOT NULL DEFAULT 0,
  written_watch_flags INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,    -- already there when its turn came
  failed INTEGER NOT NULL DEFAULT 0,     -- could not be written, for a reason of the film's own
  dropped INTEGER NOT NULL DEFAULT 0,    -- left unwritten when the run was stopped
  failures_in_a_row INTEGER NOT NULL DEFAULT 0, -- since a write last landed: after three, the run pauses before each next write
  handed_at TEXT NOT NULL,
  last_written_at TEXT,                  -- when a write of it last landed: one that wrote nothing for 30 days is stopped
  ended_at TEXT,
  ended_for TEXT,                        -- why it was stopped, when it was
  waiting_for TEXT,                      -- what it waits for, while it does
  waiting_since TEXT,
  next_turn_at TEXT NOT NULL,            -- not written before this moment
  last_turn_at TEXT                      -- when it last had a turn: runs take them one after another
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS traktboxd_catch_up_writes (
  user_id TEXT NOT NULL REFERENCES traktboxd_catch_up_runs(user_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,             -- its place in the plan: the oldest Trakt Play first
  kind TEXT NOT NULL CHECK (kind IN ('diary', 'watch_flag')),
  imdb_id TEXT NOT NULL,
  local_date TEXT,                       -- a Diary Entry's day, in the member's own timezone
  watched_at TEXT,                       -- the moment Trakt gives for it
  rewatch INTEGER,                       -- its Rewatch mark, as the plan gives it
  writing_since TEXT,                    -- set before it is sent upstream: a write that got no answer is looked for before it is sent again
  PRIMARY KEY (user_id, position)
) WITHOUT ROWID;

-- A viewing a Catch-Up writes holds its place in the Native Sync queue, so that Follow handing the
-- same viewing over queues nothing: such a row is no job, and this says what holds it. NULL for a
-- job. It follows its own rule: kept for as long as Follow can still hand that day over, whatever
-- the purge of written jobs does, and never counted as a job.
ALTER TABLE native_sync_jobs ADD COLUMN held_for TEXT;
