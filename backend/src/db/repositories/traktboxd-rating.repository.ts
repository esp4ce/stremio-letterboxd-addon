import { getDb } from '../index.js';

/** A Trakt rating of a member's that waits to be written, with what is known of the film's Rating. */
export interface TraktRatingDue {
  userId: string;
  imdbId: string;
  /** The Trakt rating to write, on Trakt's scale of 1 to 10. */
  wanted: number;
  /** The Trakt rating last written for this film, on the same scale; null when none was. */
  written: number | null;
  /** A value sent upstream by an earlier attempt that got no answer; null when none is in doubt. */
  writing: number | null;
  attempts: number;
  queuedAt: string;
}

interface RatingRow {
  user_id: string;
  imdb_id: string;
  wanted: number;
  written: number | null;
  writing: number | null;
  attempts: number;
  queued_at: string;
}

/**
 * Takes the Trakt ratings handed over for a member, each to be written later. A film has one
 * rating that waits: the one set last on Trakt. What was written for the film stays known.
 */
export function queueTraktRatings(userId: string, ratings: Array<{ imdbId: string; rating: number; ratedAt: string }>, queuedAt: string): void {
  const db = getDb();
  const queue = db.prepare(
    `INSERT INTO traktboxd_ratings (user_id, imdb_id, wanted, rated_at, next_attempt_at, queued_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, imdb_id) DO UPDATE
       SET wanted = excluded.wanted, rated_at = excluded.rated_at, attempts = 0, next_attempt_at = excluded.next_attempt_at, queued_at = excluded.queued_at, last_error = NULL
       WHERE traktboxd_ratings.rated_at IS NULL OR excluded.rated_at >= traktboxd_ratings.rated_at`,
  );
  db.transaction(() => {
    // One way of writing a moment, so that two of them compare as text.
    for (const { imdbId, rating, ratedAt } of ratings) queue.run(userId, imdbId, rating, new Date(ratedAt).toISOString(), queuedAt, queuedAt);
  })();
}

/**
 * The next Trakt rating to write, counted as tried. Never one whose film has a Diary Entry on its
 * way for the same member, from Follow, Native Sync or a Catch-Up: setting a Rating marks the film
 * watched, and the entry written after it would be taken for a Rewatch. Nor one whose film has a
 * Rating in the queue of the member's Catch-Up: a film's Rating has one writer at a time, and the
 * Catch-Up, at its turn, leaves the later of the two to this list.
 */
export function claimNextTraktRating(now: Date): TraktRatingDue | null {
  const row = getDb()
    .prepare(
      `UPDATE traktboxd_ratings SET attempts = attempts + 1
       WHERE (user_id, imdb_id) = (
         SELECT r.user_id, r.imdb_id FROM traktboxd_ratings r
         WHERE r.wanted IS NOT NULL AND r.next_attempt_at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM native_sync_jobs j
             WHERE j.user_id = r.user_id AND j.imdb_id = r.imdb_id AND j.kind = 'diary' AND j.held_for IS NULL AND j.status IN ('pending', 'processing'))
           AND NOT EXISTS (
             SELECT 1 FROM traktboxd_catch_up_writes w JOIN traktboxd_catch_up_runs c ON c.user_id = w.user_id
             WHERE w.user_id = r.user_id AND w.imdb_id = r.imdb_id AND w.kind IN ('diary', 'rating') AND c.status = 'running')
         ORDER BY r.queued_at, r.imdb_id
         LIMIT 1
       )
       RETURNING user_id, imdb_id, wanted, written, writing, attempts, queued_at`,
    )
    .get(now.toISOString()) as RatingRow | undefined;
  return row ? { userId: row.user_id, imdbId: row.imdb_id, wanted: row.wanted, written: row.written, writing: row.writing, attempts: row.attempts, queuedAt: row.queued_at } : null;
}

/** Before a value is sent upstream: were its answer lost, the next attempt looks for it first. */
export function noteTraktRatingSent(userId: string, imdbId: string, value: number): void {
  getDb().prepare('UPDATE traktboxd_ratings SET writing = ? WHERE user_id = ? AND imdb_id = ?').run(value, userId, imdbId);
}

/**
 * A value was written for the film: it is what a later change is compared with. The rating that
 * waited is dealt with, unless another was handed over while this one was being written. Changes
 * nothing for a member whose list was deleted meanwhile.
 */
export function noteTraktRatingWritten(userId: string, imdbId: string, value: number): void {
  getDb()
    .prepare(
      `UPDATE traktboxd_ratings
       SET written = ?, writing = NULL,
           written_rated_at = CASE WHEN wanted = ? THEN rated_at ELSE NULL END,
           rated_at = CASE WHEN wanted = ? THEN NULL ELSE rated_at END,
           next_attempt_at = CASE WHEN wanted = ? THEN NULL ELSE next_attempt_at END,
           queued_at = CASE WHEN wanted = ? THEN NULL ELSE queued_at END,
           wanted = CASE WHEN wanted = ? THEN NULL ELSE wanted END,
           attempts = 0, last_error = NULL
       WHERE user_id = ? AND imdb_id = ?`,
    )
    .run(value, value, value, value, value, value, userId, imdbId);
}

/** What is kept of a film's Rating for a member: the Trakt rating that waits, and the one written. */
export interface TraktRatingKnown {
  wanted: number | null;
  /** When the one that waits was set on Trakt. */
  ratedAt: string | null;
  written: number | null;
  /** When the one written was set on Trakt; null when that is not known. */
  writtenRatedAt: string | null;
  writing: number | null;
}

/** What is kept of this film's Rating for the member; null when nothing is. */
export function findTraktRating(userId: string, imdbId: string): TraktRatingKnown | null {
  const row = getDb().prepare('SELECT wanted, rated_at AS ratedAt, written, written_rated_at AS writtenRatedAt, writing FROM traktboxd_ratings WHERE user_id = ? AND imdb_id = ?').get(userId, imdbId) as TraktRatingKnown | undefined;
  return row ?? null;
}

/** The Trakt ratings last written for a member, by film: what a Rating found on Letterboxd is compared with. */
export function writtenTraktRatings(userId: string): Map<string, number> {
  const rows = getDb().prepare('SELECT imdb_id AS imdbId, written FROM traktboxd_ratings WHERE user_id = ? AND written IS NOT NULL').all(userId) as Array<{ imdbId: string; written: number }>;
  return new Map(rows.map((row) => [row.imdbId, row.written]));
}

/**
 * Before a Catch-Up sends a value upstream, for a film that may hold no row yet: were its answer
 * lost, the next try looks for it first.
 */
export function noteCatchUpRatingSent(userId: string, imdbId: string, value: number): void {
  getDb().prepare('INSERT INTO traktboxd_ratings (user_id, imdb_id, writing) VALUES (?, ?, ?) ON CONFLICT (user_id, imdb_id) DO UPDATE SET writing = excluded.writing').run(userId, imdbId, value);
}

/**
 * A Catch-Up's value was certainly not written, or is not the one found on Letterboxd: nothing is
 * in doubt any more. A film nothing was written for, and for which nothing waits, is no longer kept.
 */
export function clearTraktRatingSent(userId: string, imdbId: string): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare('UPDATE traktboxd_ratings SET writing = NULL WHERE user_id = ? AND imdb_id = ?').run(userId, imdbId);
    db.prepare('DELETE FROM traktboxd_ratings WHERE user_id = ? AND imdb_id = ? AND wanted IS NULL AND written IS NULL').run(userId, imdbId);
  })();
}

/**
 * A Catch-Up wrote this value for the film: it joins the list of what was written from Trakt, with
 * the moment it was set there. A rating handed over meanwhile stays to wait.
 */
export function noteCatchUpRatingWritten(userId: string, imdbId: string, value: number, ratedAt: string): void {
  getDb()
    .prepare(
      `INSERT INTO traktboxd_ratings (user_id, imdb_id, written, written_rated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, imdb_id) DO UPDATE SET written = excluded.written, written_rated_at = excluded.written_rated_at, writing = NULL`,
    )
    .run(userId, imdbId, value, ratedAt);
}

/**
 * The rating that waited is dealt with and nothing was written for it: the Rating on Letterboxd is
 * the member's own, or the write is given up. A film nothing was ever written for is no longer
 * kept. Leaves a rating handed over meanwhile to wait.
 */
export function settleTraktRating(userId: string, imdbId: string, wanted: number): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE traktboxd_ratings SET wanted = NULL, rated_at = NULL, writing = NULL, next_attempt_at = NULL, queued_at = NULL, attempts = 0, last_error = NULL
       WHERE user_id = ? AND imdb_id = ? AND wanted = ?`,
    ).run(userId, imdbId, wanted);
    db.prepare('DELETE FROM traktboxd_ratings WHERE user_id = ? AND imdb_id = ? AND wanted IS NULL AND written IS NULL').run(userId, imdbId);
  })();
}

/** Has a rating tried again later. `keepAttempts`: for a wait that is not the write's own fault. */
export function retryTraktRating(userId: string, imdbId: string, nextAttemptAt: Date, error: string, keepAttempts = false): void {
  getDb()
    .prepare(`UPDATE traktboxd_ratings SET next_attempt_at = ?, last_error = ?, attempts = MAX(attempts - ?, 0) WHERE user_id = ? AND imdb_id = ?`)
    .run(nextAttemptAt.toISOString(), error, keepAttempts ? 1 : 0, userId, imdbId);
}

/** Has the ratings of a member that wait for their Letterboxd session be tried now, not at their next hourly try. */
export function wakeTraktRatingsWaiting(userId: string, waitingWith: string, now: Date): void {
  getDb()
    .prepare('UPDATE traktboxd_ratings SET next_attempt_at = ? WHERE user_id = ? AND wanted IS NOT NULL AND last_error = ? AND next_attempt_at > ?')
    .run(now.toISOString(), userId, waitingWith, now.toISOString());
}

/**
 * Deletes everything kept of a member's Trakt ratings: those that wait and the list of those
 * written. What was written stays on Letterboxd. Returns how many films were kept.
 */
export function forgetTraktRatings(userId: string): number {
  return getDb().prepare('DELETE FROM traktboxd_ratings WHERE user_id = ?').run(userId).changes;
}
