-- Migration: 024_add_member_activity
-- The events are purged after a few days, so what must outlive them is kept on the account: the
-- last day it used the addon (a catalog, a stream or an action), in UTC as YYYY-MM-DD, and the
-- months it did. See lib/member-activity.ts.

ALTER TABLE users ADD COLUMN last_seen_on TEXT;

CREATE INDEX IF NOT EXISTS idx_users_last_seen_on ON users (last_seen_on);

CREATE TABLE IF NOT EXISTS member_active_months (
  month TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (month, user_id)
) WITHOUT ROWID;
