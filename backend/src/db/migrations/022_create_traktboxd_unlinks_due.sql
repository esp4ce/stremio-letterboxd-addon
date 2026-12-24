-- Migration: 022_create_traktboxd_unlinks_due
-- Deleting a Stremboxd Account unlinks Trakt first, and is never stopped by a Traktboxd service
-- that cannot be reached: the account then goes all the same, and its id waits here until the
-- service was asked again and unlinked it. The id alone, of an account that no longer exists:
-- nothing else of the member, and the row goes once the service answered.

CREATE TABLE IF NOT EXISTS traktboxd_unlinks_due (
  account_id TEXT PRIMARY KEY,   -- no reference to users: the account is deleted
  queued_at TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;
