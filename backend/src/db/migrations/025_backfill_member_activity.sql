-- Migration: 025_backfill_member_activity
-- Starts the activity kept on the accounts (024) from the events still held, so the counts do not
-- start from nothing. The list of events is ADDON_USE_EVENTS (lib/metrics.ts) as it was then.
-- An event whose account is gone is left out: member_active_months refers to users.

CREATE TEMP TABLE addon_use_backfill AS
SELECT e.user_id AS user_id, substr(e.created_at, 1, 7) AS month, MAX(e.created_at) AS last_at
FROM events e
JOIN users u ON u.id = e.user_id
WHERE e.event IN (
  'catalog_watchlist', 'catalog_diary', 'catalog_friends', 'catalog_list', 'catalog_liked',
  'catalog_watched', 'catalog_popular', 'catalog_top250', 'catalog_recommended', 'catalog_search',
  'stream', 'action_watched', 'action_liked', 'action_watchlist', 'action_rate', 'action_diary',
  'diary_locked_click', 'diary_duplicate_shown', 'diary_log_again', 'diary_entry_updated'
)
GROUP BY e.user_id, month;

CREATE INDEX temp.idx_addon_use_backfill_user ON addon_use_backfill (user_id);

INSERT OR IGNORE INTO member_active_months (month, user_id)
SELECT month, user_id FROM addon_use_backfill;

UPDATE users
SET last_seen_on = (SELECT substr(MAX(b.last_at), 1, 10) FROM temp.addon_use_backfill b WHERE b.user_id = users.id)
WHERE id IN (SELECT user_id FROM temp.addon_use_backfill)
  AND last_seen_on IS NULL;

-- An account that used the addon had installed it, be it through a link made from its username.
-- When is not known, the events being purged: it is given the day the account was created, as 007
-- did, so that none of them counts as installed on the day of this migration.
UPDATE users
SET installed_at = created_at
WHERE installed_at IS NULL
  AND id IN (SELECT user_id FROM temp.addon_use_backfill);

DROP TABLE temp.addon_use_backfill;
