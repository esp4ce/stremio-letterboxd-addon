-- Migration: 021_add_native_sync_job_source
-- Where a queued viewing came from: a Player or Library Event (Native Sync), or the Traktboxd
-- service (Follow). The source decides which gate the job passes before it is written. Still no
-- title, username or film id beyond the IMDb id the row already held.

ALTER TABLE native_sync_jobs ADD COLUMN source TEXT NOT NULL DEFAULT 'native' CHECK (source IN ('native', 'follow'));
