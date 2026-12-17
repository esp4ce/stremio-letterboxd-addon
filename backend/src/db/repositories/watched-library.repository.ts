import { getDb } from '../index.js';

/** Shared by every member whose library holds the film. */
export interface StoredFilm {
  id: string;
  imdbId: string;
  isSeries: boolean;
  name: string;
  year: number | null;
  runtime: number | null;
  genres: string[];
  poster: string | null;
  averageRating: number | null;
}

export interface LibraryFilm extends StoredFilm {
  /** Unix seconds the member's Watch Flag was set. */
  whenWatched: number;
  /** 0.5–5 */
  rating: number | null;
}

export interface LibraryState {
  watermark: number;
  fullCursor: string | null;
  complete: boolean;
  lastReadAt: number;
  lastHeadSyncAt: number | null;
  lastReconciledAt: number | null;
  /** '' = from the top; null when no Reconciliation runs. */
  reconcileCursor: string | null;
  reconcileStartedAt: number | null;
  sessionExpired: boolean;
  retryAt: number | null;
}

interface FilmRow {
  id: string;
  imdb_id: string;
  is_series: number;
  name: string;
  year: number | null;
  runtime: number | null;
  genres: string | null;
  poster: string | null;
  average_rating: number | null;
}

const toFilm = (row: FilmRow): StoredFilm => ({
  id: row.id,
  imdbId: row.imdb_id,
  isSeries: row.is_series === 1,
  name: row.name,
  year: row.year,
  runtime: row.runtime,
  genres: row.genres ? row.genres.split(',') : [],
  poster: row.poster,
  averageRating: row.average_rating,
});

export function saveWatchedFilms(userId: string, films: LibraryFilm[]): void {
  const db = getDb();
  const now = Date.now();
  const upsertFilm = db.prepare(
    `INSERT INTO films (id, imdb_id, is_series, name, year, runtime, genres, poster, average_rating, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET imdb_id = excluded.imdb_id, is_series = excluded.is_series, name = excluded.name,
       year = excluded.year, runtime = excluded.runtime, genres = excluded.genres, poster = excluded.poster,
       average_rating = excluded.average_rating, updated_at = excluded.updated_at`,
  );
  const upsertWatched = db.prepare(
    `INSERT INTO watched_films (user_id, film_id, when_watched, rating, synced_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, film_id) DO UPDATE SET when_watched = excluded.when_watched, rating = excluded.rating,
       synced_at = excluded.synced_at`,
  );
  db.transaction(() => {
    for (const f of films) {
      upsertFilm.run(f.id, f.imdbId, f.isSeries ? 1 : 0, f.name, f.year, f.runtime,
        f.genres.length ? f.genres.join(',') : null, f.poster, f.averageRating, now);
      upsertWatched.run(userId, f.id, f.whenWatched, f.rating === null ? null : Math.round(f.rating * 2), now);
    }
  })();
}

export function findWatchedFilms(userId: string): LibraryFilm[] {
  const rows = getDb()
    .prepare(
      `SELECT f.*, w.when_watched, w.rating FROM watched_films w JOIN films f ON f.id = w.film_id
       WHERE w.user_id = ? ORDER BY w.when_watched DESC`,
    )
    .all(userId) as Array<FilmRow & { when_watched: number; rating: number | null }>;
  return rows.map((row) => ({
    ...toFilm(row),
    whenWatched: row.when_watched,
    rating: row.rating === null ? null : row.rating / 2,
  }));
}

/** The IMDb ids of the member's flagged films, series apart: no date, rating nor detail. */
export function findWatchedImdbIds(userId: string): { movies: string[]; series: string[] } {
  const rows = getDb()
    .prepare(
      `SELECT f.imdb_id, f.is_series FROM watched_films w JOIN films f ON f.id = w.film_id WHERE w.user_id = ?`,
    )
    .all(userId) as Array<{ imdb_id: string; is_series: number }>;
  const movies: string[] = [];
  const series: string[] = [];
  for (const row of rows) (row.is_series === 1 ? series : movies).push(row.imdb_id);
  return { movies, series };
}

export function findLibraryState(userId: string): LibraryState | null {
  const row = getDb().prepare('SELECT * FROM watched_libraries WHERE user_id = ?').get(userId) as
    | { watermark: number; full_cursor: string | null; complete: number; last_read_at: number;
        last_head_sync_at: number | null; last_reconciled_at: number | null;
        reconcile_cursor: string | null; reconcile_started_at: number | null;
        session_expired: number; retry_at: number | null }
    | undefined;
  if (!row) return null;
  return {
    watermark: row.watermark,
    fullCursor: row.full_cursor,
    complete: row.complete === 1,
    lastReadAt: row.last_read_at,
    lastHeadSyncAt: row.last_head_sync_at,
    lastReconciledAt: row.last_reconciled_at,
    reconcileCursor: row.reconcile_cursor,
    reconcileStartedAt: row.reconcile_started_at,
    sessionExpired: row.session_expired === 1,
    retryAt: row.retry_at,
  };
}

const SYNCABLE = 'session_expired = 0 AND (retry_at IS NULL OR retry_at <= ?)';

export function findNextFullLoad(readSince: number, now: number): string | null {
  const row = getDb()
    .prepare(
      `SELECT user_id FROM watched_libraries WHERE complete = 0 AND full_cursor IS NOT NULL AND last_read_at >= ?
         AND ${SYNCABLE}
       ORDER BY last_read_at DESC LIMIT 1`,
    )
    .get(readSince, now) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

export function saveLibraryState(userId: string, state: LibraryState): void {
  getDb()
    .prepare(
      `INSERT INTO watched_libraries (user_id, watermark, full_cursor, complete, last_read_at, last_head_sync_at,
         last_reconciled_at, reconcile_cursor, reconcile_started_at, session_expired, retry_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET watermark = excluded.watermark, full_cursor = excluded.full_cursor,
         complete = excluded.complete, last_read_at = excluded.last_read_at,
         last_head_sync_at = excluded.last_head_sync_at, last_reconciled_at = excluded.last_reconciled_at,
         reconcile_cursor = excluded.reconcile_cursor, reconcile_started_at = excluded.reconcile_started_at,
         session_expired = excluded.session_expired, retry_at = excluded.retry_at`,
    )
    .run(userId, state.watermark, state.fullCursor, state.complete ? 1 : 0, state.lastReadAt,
      state.lastHeadSyncAt, state.lastReconciledAt, state.reconcileCursor, state.reconcileStartedAt,
      state.sessionExpired ? 1 : 0, state.retryAt);
}

export function deleteWatchedFilm(userId: string, filmId: string): void {
  getDb().prepare('DELETE FROM watched_films WHERE user_id = ? AND film_id = ?').run(userId, filmId);
}

/** False when no library holds the film's details. A row already there keeps its date. */
export function addWatchedFilm(userId: string, filmId: string, whenWatched: number): boolean {
  const result = getDb()
    .prepare(
      `INSERT INTO watched_films (user_id, film_id, when_watched, rating, synced_at)
       SELECT ?, id, ?, NULL, ? FROM films WHERE id = ?
       ON CONFLICT(user_id, film_id) DO UPDATE SET synced_at = excluded.synced_at`,
    )
    .run(userId, whenWatched, Date.now(), filmId);
  return result.changes > 0;
}

export function setWatchedRating(userId: string, filmId: string, rating: number | null): void {
  getDb()
    .prepare('UPDATE watched_films SET rating = ? WHERE user_id = ? AND film_id = ?')
    .run(rating === null ? null : Math.round(rating * 2), userId, filmId);
}

export function findNextReconciliation(now: number, interval: number, readSince: number): string | null {
  const row = getDb()
    .prepare(
      `SELECT user_id FROM watched_libraries
       WHERE last_read_at >= ? AND ${SYNCABLE}
         AND (reconcile_cursor IS NOT NULL
           OR (complete = 1 AND (last_reconciled_at IS NULL OR last_reconciled_at <= ?)))
       ORDER BY reconcile_cursor IS NULL, last_reconciled_at LIMIT 1`,
    )
    .get(readSince, now, now - interval) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

export function deleteFilmsNotSyncedSince(userId: string, since: number): number {
  return getDb().prepare('DELETE FROM watched_films WHERE user_id = ? AND synced_at < ?').run(userId, since).changes;
}

export function markLibraryRead(userId: string, at: number): void {
  getDb().prepare('UPDATE watched_libraries SET last_read_at = ? WHERE user_id = ?').run(at, userId);
}

export function deleteLibrariesUnreadSince(before: number): number {
  const db = getDb();
  return db.transaction(() => {
    db.prepare(
      `DELETE FROM watched_films WHERE user_id IN (SELECT user_id FROM watched_libraries WHERE last_read_at < ?)`,
    ).run(before);
    const libraries = db.prepare('DELETE FROM watched_libraries WHERE last_read_at < ?').run(before).changes;
    db.prepare('DELETE FROM films WHERE NOT EXISTS (SELECT 1 FROM watched_films w WHERE w.film_id = films.id)').run();
    return libraries;
  })();
}

export function resumeWatchedLibrary(userId: string): void {
  getDb()
    .prepare(
      `UPDATE watched_libraries SET session_expired = 0, retry_at = NULL, last_head_sync_at = NULL
       WHERE user_id = ? AND session_expired = 1`,
    )
    .run(userId);
}
