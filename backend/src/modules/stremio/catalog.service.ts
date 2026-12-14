import { WatchlistFilm, LogEntry, ListEntry, ActivityItem, LetterboxdFilm } from '../letterboxd/letterboxd.client.js';
import { createChildLogger } from '../../lib/logger.js';
import { imdbToTmdbCache, cinemetaCache, tmdbAdultCache } from '../../lib/cache.js';
import { rememberLetterboxdId } from '../../lib/film-id-map.js';
import { serverConfig, tmdbConfig } from '../../config/index.js';
import { getFullFilmInfoFromCinemeta } from './meta.service.js';
import { mapConcurrent } from '../../lib/concurrency.js';
import { getTmdbExternalIds, getTmdbMovieDetails } from '../../lib/tmdb-client.js';

const logger = createChildLogger('catalog-service');

export interface StremioMeta {
  id: string;
  type: 'movie' | 'series';
  name: string;
  poster?: string;
  year?: number;
  genres?: string[];
  director?: string[];
  cast?: string[];
  writer?: string[];
  runtime?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  background?: string;
  trailers?: Array<{ source: string; type: string }>;
  /** @internal rank suffix to append after cinemeta description (e.g. "#42") */
  _rankSuffix?: string;
}

/** Shape shared by WatchlistFilm and LogEntryFilm */
interface FilmLike {
  poster?: { sizes?: Array<{ width: number; url: string }> };
  links?: Array<{ type: string; id: string; url?: string }>;
}

/**
 * Extract IMDb ID from Letterboxd film links
 */
export function getImdbId(film: FilmLike): string | null {
  const imdbLink = film.links?.find((link) => link.type === 'imdb');
  return imdbLink?.id ?? null;
}

/**
 * True when Letterboxd links the film to a TMDB *TV* entry (miniseries listed as
 * films). TMDB TV and movie IDs are separate namespaces, so these must never hit
 * a /movie/ endpoint, and clients must resolve them as series (#165).
 */
export function isTmdbTvTitle(film: FilmLike): boolean {
  const tmdbLink = film.links?.find((link) => link.type === 'tmdb');
  return !!tmdbLink?.url && /themoviedb\.org\/tv\//.test(tmdbLink.url);
}

/**
 * Stremio meta type for a Letterboxd film
 */
export function getMetaType(film: FilmLike): StremioMeta['type'] {
  return isTmdbTvTitle(film) ? 'series' : 'movie';
}

/**
 * Extract TMDB movie ID from Letterboxd film links (null for TMDB TV links)
 */
export function getTmdbId(film: FilmLike): number | null {
  const tmdbLink = film.links?.find((link) => link.type === 'tmdb');
  if (!tmdbLink?.id || isTmdbTvTitle(film)) return null;
  const parsed = parseInt(tmdbLink.id, 10);
  return isNaN(parsed) ? null : parsed;
}

/**
 * Resolve IMDb ID from film links, with TMDB external_ids fallback when missing.
 */
async function resolveImdbId(film: FilmLike): Promise<string | null> {
  const imdbId = await lookupImdbId(film);
  // Letterboxd already links the TMDB movie: the release-date filter needn't look it up.
  const tmdbId = imdbId ? getTmdbId(film) : null;
  if (imdbId && tmdbId) imdbToTmdbCache.set(imdbId, String(tmdbId));
  return imdbId;
}

async function lookupImdbId(film: FilmLike): Promise<string | null> {
  const direct = getImdbId(film);
  if (direct) return direct;

  const apiKey = tmdbConfig.apiKey;
  if (!apiKey) return null;

  const tmdbId = getTmdbId(film);
  if (!tmdbId) return null;

  try {
    const ext = await getTmdbExternalIds(tmdbId, apiKey);
    return ext.imdb_id ?? null;
  } catch (err) {
    logger.warn({ tmdbId, err }, 'TMDB external_ids lookup failed');
    return null;
  }
}

/**
 * Get best poster URL (prefer 300x450 size)
 */
export function getPosterUrl(film: FilmLike): string | undefined {
  if (!film.poster?.sizes?.length) return undefined;

  // Prefer 300x450 or closest to it
  const preferred = film.poster.sizes.find((s) => s.width === 300);
  if (preferred) return preferred.url;

  // Fallback to largest available
  return film.poster.sizes[film.poster.sizes.length - 1]?.url;
}

/**
 * Build poster URL with rating badge overlay via proxy.
 * `by` adds the friend attribution badge (Friends Activity only); it is enough
 * on its own, so a film without a community rating still gets one.
 */
export function buildPosterUrl(originalPoster: string | undefined, rating?: number, by?: string): string | undefined {
  if (!originalPoster || (!rating && !by)) return originalPoster;
  let url = `${serverConfig.publicUrl}/poster?url=${encodeURIComponent(originalPoster)}`;
  if (rating) url += `&rating=${rating.toFixed(1)}`;
  if (by) url += `&by=${encodeURIComponent(by)}`;
  return url;
}

/**
 * Post-process metas in-place, replacing the Letterboxd poster with the TMDB image
 * for films flagged as adult (to avoid the blurred/pixelated version served by the
 * mobile API). Non-adult films are left untouched. Silently skipped when no API key.
 *
 * Matches films to metas by IMDb ID, so order does not need to be identical.
 *
 * @param films       Original Letterboxd film objects
 * @param metas       Stremio metas to mutate in-place
 * @param showRatings Whether the rating badge proxy URL is in use
 */
export async function applyAdultPosterFixes(
  films: Array<{ links?: Array<{ type: string; id: string }>; rating?: number }>,
  metas: StremioMeta[],
  showRatings = true,
): Promise<void> {
  const apiKey = tmdbConfig.apiKey;
  if (!apiKey) return;

  // Build IMDb → meta map for O(1) lookup
  const metaByImdbId = new Map<string, StremioMeta>();
  for (const meta of metas) {
    metaByImdbId.set(meta.id, meta);
  }

  await Promise.all(
    films.map(async (film) => {
      const imdbId = getImdbId(film);
      const meta = imdbId ? metaByImdbId.get(imdbId) : undefined;
      if (!meta) return;

      const tmdbId = getTmdbId(film);
      if (!tmdbId) return;

      const cacheKey = String(tmdbId);
      let info = tmdbAdultCache.get(cacheKey);

      if (!info) {
        try {
          const details = await getTmdbMovieDetails(tmdbId, apiKey);
          info = { adult: details.adult, posterPath: details.poster_path };
          tmdbAdultCache.set(cacheKey, info);
        } catch (err) {
          logger.warn({ tmdbId, err }, 'TMDB movie details lookup failed in applyAdultPosterFixes');
          return;
        }
      }

      if (info.adult && info.posterPath) {
        const tmdbPosterUrl = `https://image.tmdb.org/t/p/w500${info.posterPath}`;
        meta.poster =
          showRatings && film.rating
            ? buildPosterUrl(tmdbPosterUrl, film.rating)
            : tmdbPosterUrl;
        logger.debug({ tmdbId, tmdbPosterUrl }, 'Replaced adult film poster with TMDB image');
      }
    }),
  );
}

/**
 * Format a personal rating as star glyphs only: "★★★★½"
 */
function formatStarsOnly(rating: number): string {
  const full = Math.floor(rating);
  const half = rating % 1 >= 0.5 ? '½' : '';
  return `${'★'.repeat(full)}${half}`;
}

/**
 * Format ISO date string to readable: "2024-01-15" → "15 Jan 2024"
 */
export function formatDiaryDate(isoDate: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  const monthName = months[parseInt(month, 10) - 1];
  if (!monthName) return isoDate;
  return `${parseInt(day, 10)} ${monthName} ${year}`;
}

/**
 * Transform Letterboxd watchlist film to Stremio Meta.
 * Falls back to TMDB external_ids when no IMDb link is present.
 */
export async function transformToStremioMeta(film: WatchlistFilm, showRatings = true): Promise<StremioMeta | null> {
  const imdbId = await resolveImdbId(film);

  if (!imdbId) {
    logger.warn({ filmId: film.id, filmName: film.name }, 'Film has no IMDb ID, skipping');
    return null;
  }

  return {
    id: imdbId,
    type: getMetaType(film),
    name: film.name,
    poster: showRatings ? buildPosterUrl(getPosterUrl(film), film.rating) : getPosterUrl(film),
    year: film.releaseYear,
    genres: film.genres?.map((g) => g.name),
    director: film.directors?.map((d) => d.name),
    runtime: film.runTime ? `${film.runTime} min` : undefined,
  };
}

/**
 * Transform array of Letterboxd films to Stremio metas
 */
export async function transformWatchlistToMetas(films: WatchlistFilm[], showRatings = true): Promise<StremioMeta[]> {
  const results = await Promise.all(films.map((film) => transformToStremioMeta(film, showRatings)));
  const metas = results.filter((m): m is StremioMeta => m !== null);
  logger.debug({ count: metas.length, total: films.length }, 'Transformed films to metas');
  return metas;
}

/**
 * Transform LogEntry to Stremio Meta.
 * Falls back to TMDB external_ids when no IMDb link is present.
 */
export async function transformLogEntryToMeta(entry: LogEntry, showRatings = true): Promise<StremioMeta | null> {
  const imdbId = await resolveImdbId(entry.film);

  if (!imdbId) {
    logger.warn({ filmId: entry.film.id, filmName: entry.film.name }, 'LogEntry film has no IMDb ID, skipping');
    return null;
  }

  // Cache IMDb → Letterboxd mapping
  rememberLetterboxdId(imdbId, entry.film.id);

  // Build description: "Liked · My rating ★★★★ · 15 Jan 2024"
  const descParts: string[] = [];
  if (entry.like) descParts.push('♥ Liked');
  if (entry.rating) descParts.push(`My rating ${formatStarsOnly(entry.rating)}`);
  const diaryDate = entry.diaryDetails?.diaryDate;
  if (diaryDate) descParts.push(formatDiaryDate(diaryDate));
  let description = descParts.length > 0 ? descParts.join(' · ') : undefined;

  // Append review excerpt if available
  if (entry.review?.lbml) {
    const excerpt = entry.review.lbml.length > 100 ? entry.review.lbml.slice(0, 100) + '…' : entry.review.lbml;
    description = description ? `${description}\n"${excerpt}"` : `"${excerpt}"`;
  }

  return {
    id: imdbId,
    type: getMetaType(entry.film),
    name: entry.film.name,
    poster: showRatings ? buildPosterUrl(getPosterUrl(entry.film), entry.rating) : getPosterUrl(entry.film),
    year: entry.film.releaseYear,
    genres: entry.film.genres?.map((g) => g.name),
    director: entry.film.directors?.map((d) => d.name),
    description,
  };
}

/**
 * Transform array of LogEntries to Stremio metas
 * Deduplicates by IMDb ID (keeps first occurrence)
 */
export async function transformLogEntriesToMetas(entries: LogEntry[], showRatings = true): Promise<StremioMeta[]> {
  const results = await Promise.all(entries.map((entry) => transformLogEntryToMeta(entry, showRatings)));
  const metas: StremioMeta[] = [];
  const seenIds = new Set<string>();
  for (const meta of results) {
    if (meta && !seenIds.has(meta.id)) {
      metas.push(meta);
      seenIds.add(meta.id);
    }
  }
  logger.debug({ count: metas.length, total: entries.length }, 'Transformed log entries to metas');
  return metas;
}

/**
 * Transform ListEntry to Stremio Meta.
 * Falls back to TMDB external_ids when no IMDb link is present.
 */
export async function transformListEntryToMeta(entry: ListEntry, showRatings = true): Promise<StremioMeta | null> {
  const film = entry.film;
  const imdbId = await resolveImdbId(film);

  if (!imdbId) {
    logger.warn({ filmId: film.id, filmName: film.name }, 'List entry film has no IMDb ID, skipping');
    return null;
  }

  // Cache IMDb → Letterboxd mapping
  rememberLetterboxdId(imdbId, film.id);

  return {
    id: imdbId,
    type: getMetaType(film),
    name: film.name,
    poster: showRatings ? buildPosterUrl(getPosterUrl(film), film.rating) : getPosterUrl(film),
    year: film.releaseYear,
    genres: film.genres?.map((g) => g.name),
    director: film.directors?.map((d) => d.name),
    runtime: film.runTime ? `${film.runTime} min` : undefined,
    _rankSuffix: entry.rank != null ? `#${entry.rank}` : undefined,
  };
}

/**
 * Transform array of ListEntries to Stremio metas
 */
export async function transformListEntriesToMetas(entries: ListEntry[], showRatings = true): Promise<StremioMeta[]> {
  const results = await Promise.all(entries.map((entry) => transformListEntryToMeta(entry, showRatings)));
  const metas = results.filter((m): m is StremioMeta => m !== null);
  logger.debug({ count: metas.length, total: entries.length }, 'Transformed list entries to metas');
  return metas;
}

/**
 * Extract the film from an ActivityItem (different location depending on type)
 */
function getActivityFilm(item: ActivityItem): WatchlistFilm | undefined {
  if (item.film) return item.film;
  if (item.diaryEntry?.film) return item.diaryEntry.film;
  return undefined;
}

/**
 * Transform ActivityItem to Stremio Meta.
 * Falls back to TMDB external_ids when no IMDb link is present.
 */
async function transformActivityItemToMeta(item: ActivityItem, showRatings = true): Promise<StremioMeta | null> {
  const film = getActivityFilm(item);
  if (!film) return null;

  const imdbId = await resolveImdbId(film);
  if (!imdbId) {
    logger.warn({ filmId: film.id, filmName: film.name, activityType: item.type }, 'Activity film has no IMDb ID, skipping');
    return null;
  }

  // Cache IMDb → Letterboxd mapping
  rememberLetterboxdId(imdbId, film.id);

  // Build description based on activity type
  const memberName = item.member.displayName || item.member.username;
  let description: string | undefined;
  // Short friend badge drawn on the poster: the only surface every client shows (#159)
  let badgeSuffix = '';

  if (item.type === 'FilmRatingActivity' && item.rating) {
    description = `Rated ${formatStarsOnly(item.rating)} by ${memberName}`;
    badgeSuffix = ` · ${formatStarsOnly(item.rating)}`;
  } else if (item.type === 'WatchlistActivity') {
    description = `Added to watchlist by ${memberName}`;
  } else if (item.type === 'DiaryEntryActivity') {
    const diary = item.diaryEntry;
    const parts: string[] = [];
    if (diary?.like) parts.push('Liked');
    if (diary?.rating) {
      parts.push(`Rated ${formatStarsOnly(diary.rating)}`);
    }
    parts.push(`by ${memberName}`);
    if (diary?.diaryDetails?.diaryDate) parts.push(`on ${diary.diaryDetails.diaryDate}`);
    description = parts.join(' ');
    badgeSuffix = `${diary?.rating ? ` · ${formatStarsOnly(diary.rating)}` : ''}${diary?.like ? ' ♥' : ''}`;
    // Append review text if available (skip spoilers)
    if (diary?.review?.lbml && !diary.review.containsSpoilers) {
      description += `\n"${diary.review.lbml}"`;
    }
  } else {
    description = `Activity by ${memberName}`;
  }

  return {
    id: imdbId,
    type: getMetaType(film),
    name: film.name,
    poster: buildPosterUrl(
      getPosterUrl(film),
      showRatings ? film.rating : undefined,
      friendBadgeLabel(memberName, badgeSuffix),
    ),
    year: film.releaseYear,
    genres: film.genres?.map((g) => g.name),
    director: film.directors?.map((d) => d.name),
    description,
  };
}

const FRIEND_BADGE_NAME_MAX = 14;
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Name is clipped on its own so a long name never pushes the stars out of the badge.
 * Counted in graphemes: a code-unit slice can split an emoji into a lone surrogate,
 * which makes encodeURIComponent throw.
 */
function friendBadgeLabel(name: string, suffix: string): string {
  const graphemes = Array.from(graphemeSegmenter.segment(name), (s) => s.segment);
  const clipped =
    graphemes.length > FRIEND_BADGE_NAME_MAX ? `${graphemes.slice(0, FRIEND_BADGE_NAME_MAX - 1).join('')}…` : name;
  return `${clipped}${suffix}`;
}

/**
 * Transform array of ActivityItems to Stremio metas
 * Filters to friends only (excludes own activity) and deduplicates by IMDb ID
 */
export async function transformActivityToMetas(items: ActivityItem[], excludeMemberId: string, showRatings = true): Promise<StremioMeta[]> {
  const friendItems = items.filter((item) => item.member.id !== excludeMemberId);
  // One bad item must not empty the whole page: skip it and keep the rest.
  const results = await Promise.all(
    friendItems.map((item) =>
      transformActivityItemToMeta(item, showRatings).catch((err: unknown) => {
        logger.warn({ err, activityType: item.type, memberId: item.member.id }, 'Activity item failed to transform, skipping');
        return null;
      }),
    ),
  );
  const metas: StremioMeta[] = [];
  const seenIds = new Set<string>();
  for (const meta of results) {
    if (meta && !seenIds.has(meta.id)) {
      metas.push(meta);
      seenIds.add(meta.id);
    }
  }
  logger.debug({ count: metas.length, total: items.length }, 'Transformed activity items to metas');
  return metas;
}

/**
 * Cache IMDb → Letterboxd ID mapping from a WatchlistFilm
 */
export function cacheFilmMapping(film: WatchlistFilm): void {
  const imdbId = getImdbId(film);
  if (imdbId) {
    rememberLetterboxdId(imdbId, film.id);
  }
}

/**
 * Transform LetterboxdFilm search results to Stremio metas
 */
export function transformSearchResultsToMetas(films: LetterboxdFilm[]): StremioMeta[] {
  const metas: StremioMeta[] = [];

  for (const film of films) {
    const imdbId = getImdbId(film);
    if (!imdbId) continue;

    rememberLetterboxdId(imdbId, film.id);

    const directors = film.contributions
      ?.find(c => c.type === 'Director')
      ?.contributors.map(d => d.name);

    metas.push({
      id: imdbId,
      type: getMetaType(film),
      name: film.name,
      poster: getPosterUrl(film),
      year: film.releaseYear,
      genres: film.genres?.map(g => g.name),
      director: directors,
      runtime: film.runTime ? `${film.runTime} min` : undefined,
      description: film.description,
    });
  }

  return metas;
}

const ENRICH_CONCURRENCY = 10;

/**
 * Format minutes as "Xh Ymin" (e.g. 148 → "2h 28min")
 */
function formatRuntime(runtime?: string): string | undefined {
  if (!runtime) return undefined;
  const minutes = parseInt(runtime, 10);
  if (isNaN(minutes) || minutes <= 0) return runtime;
  if (minutes < 60) return `${minutes}min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

/**
 * Apply cached Cinemeta data to a meta (synchronous, no network)
 */
function applyCachedCinemeta(meta: StremioMeta): void {
  const cinemeta = cinemetaCache.get(meta.id);
  if (!cinemeta) return;

  // Description: use cinemeta synopsis, append rank suffix if present
  if (!meta.description && cinemeta.description) {
    meta.description = meta._rankSuffix
      ? `${cinemeta.description}\n\n${meta._rankSuffix}`
      : cinemeta.description;
  }

  if (cinemeta.background) meta.background = cinemeta.background;
  if (cinemeta.releaseInfo) meta.releaseInfo = cinemeta.releaseInfo;
  else if (cinemeta.year) meta.releaseInfo = String(cinemeta.year);
  if (cinemeta.imdbRating) meta.imdbRating = cinemeta.imdbRating;
  if (cinemeta.cast?.length) meta.cast = cinemeta.cast;
  if (cinemeta.writer?.length) meta.writer = cinemeta.writer;
  if (cinemeta.trailers?.length) meta.trailers = cinemeta.trailers;

  // Runtime: prefer Cinemeta, format as hours
  meta.runtime = formatRuntime(cinemeta.runtime || meta.runtime);

  // Cleanup internal field before sending to Stremio
  delete meta._rankSuffix;
}

/**
 * Enrich catalog metas with Cinemeta data (description, background, imdbRating, releaseInfo).
 *
 * Two-phase approach for speed:
 * 1. Synchronously apply any cached Cinemeta data (instant)
 * 2. Fetch missing entries from Cinemeta in parallel, then apply
 *
 * Cache misses are fetched concurrently. On subsequent requests,
 * the Cinemeta cache (1h TTL) makes enrichment near-instant.
 */
export async function enrichMetasWithCinemeta(metas: StremioMeta[]): Promise<StremioMeta[]> {
  // Phase 1: apply from cache (instant)
  const uncached: StremioMeta[] = [];
  for (const meta of metas) {
    // Cinemeta movie data for a series ID belongs to another title (#165)
    if (meta.type === 'series') {
      if (!meta.description && meta._rankSuffix) meta.description = meta._rankSuffix;
      delete meta._rankSuffix;
      continue;
    }
    if (cinemetaCache.get(meta.id)) {
      applyCachedCinemeta(meta);
    } else {
      uncached.push(meta);
    }
  }

  // Phase 2: fetch missing in parallel, then apply
  if (uncached.length > 0) {
    await mapConcurrent(uncached, ENRICH_CONCURRENCY, async (meta) => {
      await getFullFilmInfoFromCinemeta(meta.id); // populates cache
      applyCachedCinemeta(meta);
    });
  }

  return metas;
}
