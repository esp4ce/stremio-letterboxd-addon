import { getDb } from '../index.js';

export function findLetterboxdIdByImdb(imdbId: string): string | null {
  const row = getDb()
    .prepare('SELECT letterboxd_id FROM film_mappings WHERE imdb_id = ?')
    .get(imdbId) as { letterboxd_id: string } | undefined;
  return row?.letterboxd_id ?? null;
}

export function saveFilmMapping(imdbId: string, letterboxdId: string): void {
  getDb()
    .prepare(
      `INSERT INTO film_mappings (imdb_id, letterboxd_id) VALUES (?, ?)
       ON CONFLICT(imdb_id) DO UPDATE SET letterboxd_id = excluded.letterboxd_id, updated_at = datetime('now')
       WHERE film_mappings.letterboxd_id != excluded.letterboxd_id`,
    )
    .run(imdbId, letterboxdId);
}
