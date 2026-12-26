import { getDb } from '../index.js';
import type { JobKind } from '../../modules/native-sync/job-rules.js';

/** What queued the job: Native Sync from a Player or Library Event, or Follow from the Traktboxd service. */
export type JobSource = 'native' | 'follow';

export type NativeSyncJobStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface NativeSyncJob {
  id: number;
  userId: string;
  imdbId: string;
  kind: JobKind;
  localDate: string;
  /** When the viewing occurred. */
  occurredAt: string;
  /** When the job entered the queue: the same moment for Native Sync, later for a Follow viewing. */
  queuedAt: string;
  status: NativeSyncJobStatus;
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  source: JobSource;
}

interface JobRow {
  id: number;
  user_id: string;
  imdb_id: string;
  kind: JobKind;
  local_date: string;
  occurred_at: string;
  status: NativeSyncJobStatus;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  source: JobSource;
  queued_at: string | null;
}

function toJob(row: JobRow): NativeSyncJob {
  return {
    id: row.id,
    userId: row.user_id,
    imdbId: row.imdb_id,
    kind: row.kind,
    localDate: row.local_date,
    occurredAt: row.occurred_at,
    queuedAt: row.queued_at ?? row.occurred_at,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    source: row.source,
  };
}

export function enqueueJob(input: {
  userId: string;
  imdbId: string;
  kind: JobKind;
  localDate: string;
  occurredAt: string;
  source?: JobSource;
  queuedAt?: string;
}): boolean {
  const result = getDb()
    .prepare(
      `INSERT OR IGNORE INTO native_sync_jobs (user_id, imdb_id, kind, local_date, occurred_at, next_attempt_at, source, queued_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(input.userId, input.imdbId, input.kind, input.localDate, input.occurredAt, input.occurredAt, input.source ?? 'native', input.queuedAt ?? null);
  return result.changes === 1;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How many days back Follow may still hand a viewing over, counted in local days: it follows the
 * Trakt Plays of the last 7 days, and a local day may be one behind the day in UTC.
 */
const FOLLOW_REACH_DAYS = 8;

/** Whether Follow can still hand over a viewing of that local day. */
export function followStillReaches(localDate: string, now: Date = new Date()): boolean {
  return localDate >= new Date(now.getTime() - FOLLOW_REACH_DAYS * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Holds the place of a viewing a Catch-Up writes, or wrote: while it is held, the same viewing
 * cannot be queued here, whoever hands it over. It is no job: nothing claims it, counts it or
 * writes it, and it is marked as held so that it is told from one. Holding one already held
 * changes nothing, and neither does holding one a job has the place of.
 */
export function holdViewingForCatchUp(input: { userId: string; imdbId: string; localDate: string; occurredAt: string; queuedAt: string }): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO native_sync_jobs (user_id, imdb_id, kind, local_date, occurred_at, next_attempt_at, source, queued_at, status, held_for)
       VALUES (?, ?, 'diary', ?, ?, ?, 'follow', ?, 'done', 'catch-up')`,
    )
    .run(input.userId, input.imdbId, input.localDate, input.occurredAt, input.queuedAt, input.queuedAt);
}

/** Releases the place a Catch-Up held for a viewing: it was not written, and will not be. A job is never touched. */
export function releaseViewingHeldForCatchUp(userId: string, imdbId: string, localDate: string): void {
  getDb().prepare(`DELETE FROM native_sync_jobs WHERE user_id = ? AND imdb_id = ? AND kind = 'diary' AND local_date = ? AND held_for IS NOT NULL`).run(userId, imdbId, localDate);
}

export function claimNextJob(now: Date): NativeSyncJob | null {
  const row = getDb()
    .prepare(
      `UPDATE native_sync_jobs
       SET status = 'processing', attempts = attempts + 1
       WHERE id = (
         SELECT id FROM native_sync_jobs
         WHERE status = 'pending' AND next_attempt_at <= ?
         ORDER BY occurred_at, id
         LIMIT 1
       )
       RETURNING *`,
    )
    .get(now.toISOString()) as JobRow | undefined;
  return row ? toJob(row) : null;
}

export function markDone(id: number): void {
  getDb().prepare(`UPDATE native_sync_jobs SET status = 'done', last_error = NULL WHERE id = ?`).run(id);
}

export function markFailed(id: number, error: string): void {
  getDb().prepare(`UPDATE native_sync_jobs SET status = 'failed', last_error = ? WHERE id = ?`).run(error, id);
}

export function scheduleRetry(id: number, nextAttemptAt: Date, error: string): void {
  getDb()
    .prepare(`UPDATE native_sync_jobs SET status = 'pending', next_attempt_at = ?, last_error = ? WHERE id = ?`)
    .run(nextAttemptAt.toISOString(), error, id);
}

/** Reschedule without spending an attempt (claim incremented it), for waits that are not the job's fault. */
export function scheduleRetryKeepingAttempts(id: number, nextAttemptAt: Date, error: string): void {
  getDb()
    .prepare(
      `UPDATE native_sync_jobs SET status = 'pending', attempts = MAX(attempts - 1, 0), next_attempt_at = ?, last_error = ? WHERE id = ?`,
    )
    .run(nextAttemptAt.toISOString(), error, id);
}

export function deleteJob(id: number): void {
  getDb().prepare('DELETE FROM native_sync_jobs WHERE id = ?').run(id);
}

export function hasDiaryJob(userId: string, imdbId: string, localDate: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM native_sync_jobs WHERE user_id = ? AND imdb_id = ? AND local_date = ? AND kind = 'diary'
         AND status IN ('pending', 'processing', 'done') LIMIT 1`,
    )
    .get(userId, imdbId, localDate);
  return row !== undefined;
}

/** A live or written diary job for this film that occurred at or after `since`, whatever its local day. */
export function hasRecentDiaryJob(userId: string, imdbId: string, since: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM native_sync_jobs WHERE user_id = ? AND imdb_id = ? AND kind = 'diary'
         AND status IN ('pending', 'processing', 'done') AND occurred_at >= ? LIMIT 1`,
    )
    .get(userId, imdbId, since);
  return row !== undefined;
}

/**
 * A live or written diary job Native Sync queued for this film, that occurred between `from` and
 * `to`, whatever its local day: the same viewing, when it also reaches the queue another way.
 */
export function hasNativeDiaryJobBetween(userId: string, imdbId: string, from: string, to: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM native_sync_jobs WHERE user_id = ? AND imdb_id = ? AND kind = 'diary' AND source = 'native'
         AND status IN ('pending', 'processing', 'done') AND occurred_at BETWEEN ? AND ? LIMIT 1`,
    )
    .get(userId, imdbId, from, to);
  return row !== undefined;
}

/** Whether a Diary Entry of this film has yet to be written for the member by a job of this queue. */
export function diaryEntryOnItsWay(userId: string, imdbId: string): boolean {
  const row = getDb()
    .prepare(`SELECT 1 FROM native_sync_jobs WHERE user_id = ? AND imdb_id = ? AND kind = 'diary' AND held_for IS NULL AND status IN ('pending', 'processing') LIMIT 1`)
    .get(userId, imdbId);
  return row !== undefined;
}

/**
 * What this queue holds of a viewing, for a writer outside it: `queued` while a job has yet to
 * write it, `written` once one did, `none` otherwise. The same viewing is a diary job of that
 * film on that local day, or one Native Sync queued that occurred between `from` and `to`,
 * whatever its local day. A job that failed wrote nothing, and a place held is no job.
 */
export function viewingInQueue(userId: string, imdbId: string, localDate: string, from: string, to: string): 'none' | 'queued' | 'written' {
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT status FROM native_sync_jobs
       WHERE user_id = ? AND imdb_id = ? AND kind = 'diary' AND held_for IS NULL AND status IN ('pending', 'processing', 'done')
         AND (local_date = ? OR (source = 'native' AND occurred_at BETWEEN ? AND ?))`,
    )
    .all(userId, imdbId, localDate, from, to) as Array<{ status: NativeSyncJobStatus }>;
  if (rows.some((row) => row.status !== 'done')) return 'queued';
  return rows.length > 0 ? 'written' : 'none';
}

/** The diary jobs Native Sync queued for this member on this local day. Follow viewings are not counted: no event forges them. */
export function countDiaryJobsForDay(userId: string, localDate: string): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM native_sync_jobs WHERE user_id = ? AND local_date = ? AND kind = 'diary' AND source = 'native'`)
    .get(userId, localDate) as { n: number };
  return row.n;
}

/**
 * Done rows: local_date at least 2 days before today (UTC) — past every timezone's day end. Failed rows: 7 days.
 * A place held for a Catch-Up is no job and follows neither: it goes once Follow can no longer hand that day over.
 */
export function purgeJobs(now: Date): number {
  const doneCutoff = new Date(now.getTime() - 2 * DAY_MS).toISOString().slice(0, 10);
  const failedCutoff = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const heldCutoff = new Date(now.getTime() - FOLLOW_REACH_DAYS * DAY_MS).toISOString().slice(0, 10);
  const result = getDb()
    .prepare(
      `DELETE FROM native_sync_jobs
       WHERE (status = 'done' AND held_for IS NULL AND local_date <= ?)
          OR (status = 'failed' AND occurred_at < ?)
          OR (held_for IS NOT NULL AND local_date < ?)`,
    )
    .run(doneCutoff, failedCutoff, heldCutoff);
  return result.changes;
}

/**
 * Drops the Follow viewings of a member that are not written: those still queued, and those given
 * up. One being written is left to end, and those written stay until their day is purged.
 */
export function dropUnwrittenFollowJobs(userId: string): number {
  return getDb().prepare(`DELETE FROM native_sync_jobs WHERE user_id = ? AND source = 'follow' AND status IN ('pending', 'failed')`).run(userId).changes;
}

/**
 * Drops every viewing of a member that is not written, whatever queued it: those still queued, and
 * those given up. For a member who unlinks Letterboxd: a viewing taken for that Letterboxd account
 * is written to no other. One being written is left to end, and those written stay until their
 * day is purged, as does a place held for a Catch-Up, which is kept as written.
 */
export function dropUnwrittenJobs(userId: string): number {
  return getDb().prepare(`DELETE FROM native_sync_jobs WHERE user_id = ? AND status IN ('pending', 'failed')`).run(userId).changes;
}

export function resetStaleProcessing(): number {
  return getDb().prepare(`UPDATE native_sync_jobs SET status = 'pending' WHERE status = 'processing'`).run().changes;
}

/**
 * The Follow viewings of a member that wait for them to sign in to Letterboxd again: how many, and
 * since when the oldest was queued. Null when none waits. `waitingWith` is what such a job waits with.
 */
export function findFollowJobsWaiting(userId: string, waitingWith: string): { count: number; since: string } | null {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n, MIN(COALESCE(queued_at, occurred_at)) AS since FROM native_sync_jobs
       WHERE user_id = ? AND source = 'follow' AND status IN ('pending', 'processing') AND last_error = ?`,
    )
    .get(userId, waitingWith) as { n: number; since: string | null };
  return row.n > 0 && row.since !== null ? { count: row.n, since: row.since } : null;
}

/** Has the Follow viewings of a member that wait for their Letterboxd session be tried now, not at their next hourly try. */
export function wakeFollowJobsWaiting(userId: string, waitingWith: string, now: Date): void {
  getDb()
    .prepare(`UPDATE native_sync_jobs SET next_attempt_at = ? WHERE user_id = ? AND source = 'follow' AND status = 'pending' AND last_error = ? AND next_attempt_at > ?`)
    .run(now.toISOString(), userId, waitingWith, now.toISOString());
}
