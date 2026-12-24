import { getDb } from '../db/index.js';

/** The calendar day of an instant, in UTC, as YYYY-MM-DD: the day activity is kept under. */
export function activityDayOf(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

// Accounts already recorded on the running day: one write per account and per day, not per request.
let recordedDay = '';
const recordedToday = new Set<string>();

/** Forget which accounts were recorded today (tests). */
export function clearAddonUseMemo(): void {
  recordedDay = '';
  recordedToday.clear();
}

/**
 * Keeps the last day an account used the addon, and the months it did, both for good: the events
 * themselves are purged after a few days. An account not installed yet is installed from its first
 * use: nothing else tells a username that was only typed from one whose link runs in Stremio, and
 * a signed-in member may still be using such a link rather than their own address.
 */
export function recordAddonUse(userId: string, now: Date = new Date()): void {
  const day = activityDayOf(now);
  if (day !== recordedDay) {
    recordedDay = day;
    recordedToday.clear();
  }
  if (recordedToday.has(userId)) return;

  const db = getDb();
  db.transaction(() => {
    db.prepare('UPDATE users SET last_seen_on = ? WHERE id = ? AND (last_seen_on IS NULL OR last_seen_on < ?)').run(day, userId, day);
    db.prepare('UPDATE users SET installed_at = ? WHERE id = ? AND installed_at IS NULL').run(
      now.toISOString().slice(0, 19).replace('T', ' '),
      userId,
    );
    db.prepare(
      'INSERT OR IGNORE INTO member_active_months (month, user_id) SELECT ?, id FROM users WHERE id = ?',
    ).run(day.slice(0, 7), userId);
  })();
  recordedToday.add(userId);
}
