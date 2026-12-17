import { getDb } from '../index.js';

/** A film's Letterboxd average rating as last read: null while it has none yet. */
export interface StoredFilmRating {
  rating: number | null;
  ratingsCount: number;
  /** When it was read, in ms since epoch. */
  readAt: number;
}

export function findFilmRating(letterboxdFilmId: string): StoredFilmRating | null {
  const row = getDb()
    .prepare('SELECT rating, ratings_count, read_at FROM film_ratings WHERE letterboxd_film_id = ?')
    .get(letterboxdFilmId) as { rating: number | null; ratings_count: number; read_at: number } | undefined;
  return row ? { rating: row.rating, ratingsCount: row.ratings_count, readAt: row.read_at } : null;
}

export function saveFilmRating(letterboxdFilmId: string, rating: number | null, ratingsCount: number, readAt: number): void {
  getDb()
    .prepare(
      `INSERT INTO film_ratings (letterboxd_film_id, rating, ratings_count, read_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(letterboxd_film_id) DO UPDATE SET
         rating = excluded.rating, ratings_count = excluded.ratings_count, read_at = excluded.read_at`,
    )
    .run(letterboxdFilmId, rating, ratingsCount, readAt);
}
