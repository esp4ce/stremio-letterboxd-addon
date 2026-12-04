import { imdbToLetterboxdCache } from './cache.js';
import { findLetterboxdIdByImdb, saveFilmMapping } from '../db/repositories/film-mapping.repository.js';
import { createChildLogger } from './logger.js';

const logger = createChildLogger('film-id-map');

/**
 * IMDb id → Letterboxd film id, from memory then from the database. Resolving a film
 * without it can cost an upstream search, so a mapping, once known, is kept for good.
 */
export function knownLetterboxdId(imdbId: string): string | undefined {
  const cached = imdbToLetterboxdCache.get(imdbId);
  if (cached) return cached;
  try {
    const stored = findLetterboxdIdByImdb(imdbId);
    if (stored) {
      imdbToLetterboxdCache.set(imdbId, stored);
      return stored;
    }
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Film mapping read failed');
  }
  return undefined;
}

export function rememberLetterboxdId(imdbId: string, letterboxdId: string): void {
  if (imdbToLetterboxdCache.get(imdbId) === letterboxdId) return;
  imdbToLetterboxdCache.set(imdbId, letterboxdId);
  try {
    saveFilmMapping(imdbId, letterboxdId);
  } catch (err) {
    // Memory still has it: only the next restart loses it.
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Film mapping write failed');
  }
}
