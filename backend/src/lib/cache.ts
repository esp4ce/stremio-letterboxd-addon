import { LRUCache } from 'lru-cache';
import { cacheConfig } from '../config/index.js';
import { createChildLogger } from './logger.js';
import {
  findUserCatalog,
  saveUserCatalog,
  deleteUserCatalogs,
  deleteUserCatalogsOlderThan,
} from '../db/repositories/user-catalog.repository.js';
import { deletePublicCatalogsOlderThan } from '../db/repositories/public-catalog.repository.js';

const logger = createChildLogger('cache');

export interface CacheOptions {
  maxSize?: number;
  ttl?: number;
  /** Reset the TTL on every cache read instead of only on write (lru-cache's updateAgeOnGet). */
  updateAgeOnGet?: boolean;
  /** Keep an expired entry until evicted, so it can still be read with allowStale. */
  keepStale?: boolean;
}

export class Coalescer<T> {
  private inflight = new Map<string, Promise<T>>();

  async run(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  get size() { return this.inflight.size; }
}

export function createCache<T extends NonNullable<unknown>>(options: CacheOptions = {}) {
  return new LRUCache<string, T>({
    max: options.maxSize ?? cacheConfig.maxSize,
    ttl: options.ttl ?? cacheConfig.filmTtl,
    updateAgeOnGet: options.updateAgeOnGet ?? false,
    noDeleteOnStaleGet: options.keepStale ?? false,
  });
}

/**
 * True once an entry written with the cache's default TTL is older than `freshMs`.
 * Lets a cache keep serving an entry (its TTL) after it should be refreshed (`freshMs`).
 */
export function isStale<T extends NonNullable<unknown>>(cache: LRUCache<string, T>, key: string, freshMs: number): boolean {
  return cache.ttl - cache.getRemainingTTL(key) > freshMs;
}

export interface CachedFilm {
  id: string;
  name: string;
  releaseYear?: number;
  poster?: string;
  imdbId?: string;
  tmdbId?: string;
}

export interface CachedRating {
  filmId: string;
  userRating: number | null;
  watched: boolean;
  liked: boolean;
  inWatchlist: boolean;
  communityRating: number | null;
  communityRatings: number;
}

export const filmCache = createCache<CachedFilm>({
  maxSize: 300,
  ttl: cacheConfig.filmTtl,
});

export const userRatingCache = createCache<CachedRating>({
  maxSize: 200,
  ttl: 5 * 60 * 1000, // 5 minutes for user-specific data
});

// A film's community rating: the same for every member and slow to move.
export interface CommunityRating {
  communityRating: number | null;
  communityRatings: number;
}
export const communityRatingCache = createCache<CommunityRating>({
  maxSize: 20000,
  ttl: 24 * 60 * 60 * 1000, // 24 hours
});

// IMDb ids found on no Letterboxd film page, so an Unseen poster does not look them up again
// for a while. 15 minutes only: a lookup can also come back empty on a Cinemeta or search outage,
// and such a film keeps its own poster, with no rating, until it is looked up again.
export const filmNotOnLetterboxdCache = createCache<true>({
  maxSize: 20000,
  ttl: 15 * 60 * 1000, // 15 minutes
});

// Full film lookup result cache (avoids re-fetching on cache hit)
export interface FilmLookupCacheEntry {
  letterboxdFilmId: string;
  film: unknown; // LetterboxdFilm — stored as unknown to avoid circular import
}
export const filmLookupCache = createCache<FilmLookupCacheEntry>({
  maxSize: 5000,
  ttl: 24 * 60 * 60 * 1000, // 24 hours — a film's name, year and links rarely change
});

// IMDb ID → Letterboxd ID mapping cache (populated from catalog fetches)
// Never changes once known; also kept in the database (see lib/film-id-map.ts).
export const imdbToLetterboxdCache = createCache<string>({
  maxSize: 20000,
  ttl: 30 * 24 * 60 * 60 * 1000, // 30 days
});

// A member's own lists, for the manifest. They rarely change, and each reload costs the
// member's token: kept a day (1,127 members loaded a manifest in 24 h, Dec 2026). The
// configure page reads them fresh (fetchUserLists fresh option) and updates this copy.
// An expired entry stays until evicted: the manifest falls back on it when upstream is down.
export const userListsCache = createCache<{
  lists: Array<{ id: string; name: string; filmCount: number }>;
}>({
  maxSize: 3000,
  ttl: 24 * 60 * 60 * 1000, // 24 hours
  keepStale: true,
});

// Cinemeta film data (from Stremio's Cinemeta addon)
export interface CinemetaFilmData {
  name: string;
  year?: number;
  poster?: string;
  background?: string;
  genres?: string[];
  director?: string[];
  cast?: string[];
  writer?: string[];
  runtime?: string;
  description?: string;
  trailers?: Array<{ source: string; type: string }>;
  releaseInfo?: string;
  imdbRating?: string;
}

// Cinemeta cache (long TTL since this data rarely changes)
export const cinemetaCache = createCache<CinemetaFilmData>({
  maxSize: 5000,
  ttl: 60 * 60 * 1000, // 1 hour
});

// IMDb IDs Cinemeta had nothing for (or failed on), so a catalog doesn't re-ask on every
// request. The entry TTL is set per write: long for "not found", short for an outage.
export const cinemetaMissCache = createCache<'not-found' | 'failed'>({
  maxSize: 5000,
  ttl: 60 * 60 * 1000, // 1 hour
});

// Raw Cinemeta meta cache — stores the full unfiltered meta object for pass-through
export const cinemetaRawCache = createCache<Record<string, unknown>>({
  maxSize: 2000,
  ttl: 60 * 60 * 1000, // 1 hour
});

// ── Public catalog caches ────────────────────────────────────────────────────
// Stale-while-revalidate: past its *_FRESH_MS an entry is still served, while a
// background load replaces it; the cache TTL only bounds how stale it may get.

import type { StremioMeta } from '../modules/stremio/catalog.service.js';

const PUBLIC_CATALOG_STALE_TTL = 24 * 60 * 60 * 1000;

// Popular This Week (changes weekly)
export const POPULAR_FRESH_MS = 24 * 60 * 60 * 1000;
export const popularCatalogCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 10,
  ttl: 3 * POPULAR_FRESH_MS,
});

// Top 500 (changes very rarely)
export const TOP250_FRESH_MS = 24 * 60 * 60 * 1000;
export const top250CatalogCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 10,
  ttl: 3 * TOP250_FRESH_MS,
});

// Username → memberId mapping (24 hours - never changes)
export const memberIdCache = createCache<string>({
  maxSize: 300,
  ttl: 24 * 60 * 60 * 1000,
});

// Username (lowercased) → display name, for the catalog names of a public manifest.
// `name: null` is a member upstream does not know (404), remembered so each manifest
// does not ask again. Sized well above the members named in an hour.
export const memberDisplayNameCache = createCache<{ name: string | null }>({
  maxSize: 5000,
  ttl: 60 * 60 * 1000,
});

// Public watchlist (configurable freshness, default 5 min)
export const PUBLIC_WATCHLIST_FRESH_MS = cacheConfig.watchlistTtl;
export const publicWatchlistCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 300,
  ttl: Math.max(PUBLIC_CATALOG_STALE_TTL, PUBLIC_WATCHLIST_FRESH_MS),
});

// Public list catalog
export const PUBLIC_LIST_FRESH_MS = 5 * 60 * 1000;
// Tier 1 installs (no password) refresh a list less often: they made ~90% of the
// upstream list reloads. Signed-in members keep the 5-minute refresh.
export const PUBLIC_LIST_TIER1_FRESH_MS = 6 * 60 * 60 * 1000;
export const publicListCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 300,
  ttl: PUBLIC_CATALOG_STALE_TTL,
});

// A list that is not public (404 without a session), remembered so a member's private
// list is not asked for publicly on every request. Holds the 404 to throw again.
export const listNotPublicCache = createCache<Error>({
  maxSize: 2000,
  ttl: 60 * 60 * 1000,
});

// List ID → name cache (24 hours - list names rarely change)
export const listNameCache = createCache<string>({
  maxSize: 300,
  ttl: 24 * 60 * 60 * 1000,
});

// Public contributor catalog
export const PUBLIC_CONTRIBUTOR_FRESH_MS = 5 * 60 * 1000;
export const publicContributorCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 100,
  ttl: PUBLIC_CATALOG_STALE_TTL,
});

// Contributor ID → display name cache (24 hours)
export const contributorNameCache = createCache<string>({
  maxSize: 300,
  ttl: 24 * 60 * 60 * 1000,
});

export type ContributorKindShort = 'd' | 'a' | 's';
export const CONTRIBUTOR_KIND_SHORT: Record<'director' | 'actor' | 'studio', ContributorKindShort> = {
  director: 'd',
  actor: 'a',
  studio: 's',
};
export const contributorCacheKey = (kind: ContributorKindShort, id: string) => `${kind}:${id}`;

// Public liked films (user may update frequently)
export const LIKED_FILMS_FRESH_MS = 5 * 60 * 1000;
export const likedFilmsCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 50,
  ttl: PUBLIC_CATALOG_STALE_TTL,
});

// Poster cache (from poster.service.ts - imported dynamically to avoid circular deps)
export const posterCache = createCache<Buffer>({
  maxSize: 500,
  ttl: 60 * 60 * 1000,
});

// ── User client cache (Tier 2 token reuse) ─────────────────────────────────

import type { AuthenticatedClient } from '../modules/letterboxd/letterboxd.client.js';

// Every miss costs a token refresh, on the endpoint sign-ins also use. Sized for the
// few hundred members active in an hour; a token lives an hour (expiresAt checked manually).
export const userClientCache = createCache<{ client: AuthenticatedClient; expiresAt: number }>({
  maxSize: 2000,
  ttl: 60 * 60 * 1000,
});

// ── Per-user catalog cache (Tier 2) ────────────────────────────────────────

export const userCatalogCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 500,
  ttl: 5 * 60 * 1000, // 5min — invalidateUserCatalogs() covers manual changes
  // Diary/Friends are live feeds fetched whole and paginated from one cached snapshot
  // (see fetchDiaryCatalog / fetchFriendsCatalog). Without this, a client that takes
  // more than 5min to page through the full list forces a mid-pagination re-fetch,
  // and since the underlying feed keeps changing, the new snapshot no longer lines up
  // with the page boundaries already served — items get duplicated/skipped at the seam
  // (#60). Resetting the TTL on every read keeps one snapshot alive for as long as the
  // client keeps actively paginating, and only expires after real inactivity.
  updateAgeOnGet: true,
  // An expired catalog stays until evicted: served when upstream is down (see
  // getUserCatalogStale), since Stremio hides a catalog that comes back empty.
  keepStale: true,
});

// Watched IMDb IDs per user (for "Not Watched" filter)
export const watchedImdbCache = createCache<{ ids: Set<string> }>({
  maxSize: 50,
  ttl: 5 * 60 * 1000, // 5 minutes
});

// Film reviews formatted text cache
export const filmReviewsCache = createCache<string>({
  maxSize: 50,
  ttl: 60 * 60 * 1000, // 1 hour
});

// Recommendations cache (expensive to compute, stable results)
// A generation costs ~14 to 54 upstream calls: keep it 48 h (stated in the FAQ), for
// every member active in that time (~783 a day; an entry is ~15 KB).
export const recommendationCache = createCache<{ metas: StremioMeta[] }>({
  maxSize: 1500,
  ttl: 48 * 60 * 60 * 1000,
});

// TMDB ID → IMDb ID mapping (never changes)
export const tmdbToImdbCache = createCache<string>({
  maxSize: 1000,
  ttl: 7 * 24 * 60 * 60 * 1000, // 7 days
});

// IMDb ID → TMDB ID mapping (never changes), also filled from Letterboxd film links
export const imdbToTmdbCache = createCache<string>({
  maxSize: 10000,
  ttl: 7 * 24 * 60 * 60 * 1000, // 7 days
});

// TMDB release-date data keyed by IMDb ID (release-date filters)
export interface ReleaseDatesInfo {
  /** Earliest worldwide release date (any type), ISO — null if unknown */
  earliestRelease: string | null;
  /** Home release dates (digital / physical / TV), across all countries */
  homeReleaseDates: string[];
}
export const releaseDatesCache = createCache<ReleaseDatesInfo>({
  maxSize: 10000,
  ttl: 24 * 60 * 60 * 1000, // 24h — an upcoming release can become effective; set longer per write for old films
});

// IMDb IDs TMDB had no release dates for (or failed on). TTL set per write.
export const releaseDatesMissCache = createCache<true>({
  maxSize: 10000,
  ttl: 24 * 60 * 60 * 1000,
});

// TMDB ID → adult flag + poster path (permanent data)
export interface TmdbAdultInfo {
  adult: boolean;
  posterPath: string | null;
}
export const tmdbAdultCache = createCache<TmdbAdultInfo>({
  maxSize: 500,
  ttl: 7 * 24 * 60 * 60 * 1000, // 7 days — adult status never changes
});

// Title + synopsis in a Metadata Language, keyed `${imdbId}:${language}`
export interface LocalizedMetadata {
  tmdbId: number;
  title: string;
  overview: string;
  originalTitle: string;
  originalLanguage: string;
}
export const localizedMetadataCache = createCache<LocalizedMetadata>({
  maxSize: 5000,
  ttl: 7 * 24 * 60 * 60 * 1000, // 7 days — titles and synopses rarely change
});

// Logo path in a Metadata Language, keyed `${tmdbId}:${iso639}`; '' means TMDB has none
export const localizedLogoCache = createCache<string>({
  maxSize: 2000,
  ttl: 7 * 24 * 60 * 60 * 1000, // 7 days
});

// Track cache keys per user for efficient invalidation (LRU doesn't support prefix scan)
const userCatalogKeys = new Map<string, Set<string>>();

/**
 * Check user catalog cache, returning paginated metas on hit or undefined on miss.
 */
export function getUserCatalogCached(
  cacheKey: string,
  skip: number,
  pageSize: number,
): { metas: StremioMeta[] } | undefined {
  const metas = userCatalogCache.get(cacheKey)?.metas ?? recentStoredUserCatalog(cacheKey);
  if (!metas) return undefined;
  cacheMetrics.catalogHits++;
  return { metas: metas.slice(skip, skip + pageSize) };
}

// After a restart, a stored copy this recent is served as is: reloading every member's
// catalogs at once is what gets us rate-limited right after a deploy.
const STORED_CATALOG_FRESH_MS = 60 * 60 * 1000;

function recentStoredUserCatalog(cacheKey: string): StremioMeta[] | undefined {
  try {
    const stored = findUserCatalog<StremioMeta>(cacheKey);
    if (!stored || Date.now() - stored.updatedAt > STORED_CATALOG_FRESH_MS) return undefined;
    userCatalogCache.set(cacheKey, { metas: stored.metas });
    trackUserCatalogKey(stored.userId, cacheKey);
    return stored.metas;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Stored catalog read failed');
    return undefined;
  }
}

/**
 * The last copy of a user catalog, however old, for when upstream cannot be reached.
 */
export function getUserCatalogStale(
  cacheKey: string,
  skip: number,
  pageSize: number,
): { metas: StremioMeta[] } | undefined {
  const metas = userCatalogCache.get(cacheKey, { allowStale: true })?.metas ?? storedUserCatalog(cacheKey);
  if (!metas) return undefined;
  return { metas: metas.slice(skip, skip + pageSize) };
}

/** The copy kept in the database, which outlives a restart. */
function storedUserCatalog(cacheKey: string): StremioMeta[] | undefined {
  try {
    return findUserCatalog<StremioMeta>(cacheKey)?.metas;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Stored catalog read failed');
    return undefined;
  }
}

/**
 * Store full catalog in user cache and return the paginated slice.
 */
export function setUserCatalog(
  userId: string,
  cacheKey: string,
  allMetas: StremioMeta[],
  skip: number,
  pageSize: number,
): { metas: StremioMeta[] } {
  cacheMetrics.catalogMisses++;
  userCatalogCache.set(cacheKey, { metas: allMetas });
  try {
    saveUserCatalog(userId, cacheKey, allMetas);
  } catch (err) {
    // Memory still has it: only a restart loses this copy.
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Stored catalog write failed');
  }
  trackUserCatalogKey(userId, cacheKey);
  return { metas: allMetas.slice(skip, skip + pageSize) };
}

function trackUserCatalogKey(userId: string, cacheKey: string): void {
  let keys = userCatalogKeys.get(userId);
  if (!keys) {
    keys = new Set();
    userCatalogKeys.set(userId, keys);
  }
  keys.add(cacheKey);
}

export function invalidateUserCatalogs(userId: string) {
  try {
    deleteUserCatalogs(userId);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Stored catalog delete failed');
  }
  const keys = userCatalogKeys.get(userId);
  if (!keys) return;
  for (const key of keys) {
    userCatalogCache.delete(key);
  }
  userCatalogKeys.delete(userId);
}

// Periodically prune stale entries from userCatalogKeys (keys whose cache entries expired)
setInterval(() => {
  for (const [userId, keys] of userCatalogKeys) {
    for (const key of keys) {
      // Expired entries are kept as fallbacks, so only an evicted one is forgotten.
      if (userCatalogCache.peek(key, { allowStale: true }) === undefined) keys.delete(key);
    }
    if (keys.size === 0) userCatalogKeys.delete(userId);
  }
  try {
    deleteUserCatalogsOlderThan(Date.now() - STORED_CATALOG_MAX_AGE_MS);
    deletePublicCatalogsOlderThan(Date.now() - STORED_CATALOG_MAX_AGE_MS);
  } catch {
    // Database not ready yet: the next run purges.
  }
}, 5 * 60 * 1000).unref(); // Every 5 minutes

// A stored copy nobody read again for this long is of no use as a fallback.
const STORED_CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// ── Cache metrics (hit/miss counters) ────────────────────────────────────────

export const cacheMetrics = {
  catalogHits: 0,
  catalogMisses: 0,
  tokenHits: 0,
  tokenMisses: 0,
};

export function getCacheMetrics() {
  const catalogTotal = cacheMetrics.catalogHits + cacheMetrics.catalogMisses;
  const tokenTotal = cacheMetrics.tokenHits + cacheMetrics.tokenMisses;
  return {
    catalog: {
      hits: cacheMetrics.catalogHits,
      misses: cacheMetrics.catalogMisses,
      hitRate: catalogTotal > 0 ? parseFloat((cacheMetrics.catalogHits / catalogTotal * 100).toFixed(1)) : 0,
    },
    token: {
      hits: cacheMetrics.tokenHits,
      misses: cacheMetrics.tokenMisses,
      hitRate: tokenTotal > 0 ? parseFloat((cacheMetrics.tokenHits / tokenTotal * 100).toFixed(1)) : 0,
    },
  };
}

// ── Cache registry for memory guard ─────────────────────────────────────────

export const heavyCaches = [
  { name: 'poster', cache: posterCache },
  { name: 'cinemetaRaw', cache: cinemetaRawCache },
  { name: 'publicList', cache: publicListCache },
  { name: 'publicContributor', cache: publicContributorCache },
  { name: 'publicWatchlist', cache: publicWatchlistCache },
  { name: 'userCatalog', cache: userCatalogCache },
  { name: 'recommendation', cache: recommendationCache },
  { name: 'likedFilms', cache: likedFilmsCache },
  { name: 'watchedImdb', cache: watchedImdbCache },
  { name: 'cinemeta', cache: cinemetaCache },
  { name: 'filmLookup', cache: filmLookupCache },
] as const;

export const allCaches = [
  ...heavyCaches,
  { name: 'film', cache: filmCache },
  { name: 'userRating', cache: userRatingCache },
  { name: 'communityRating', cache: communityRatingCache },
  { name: 'filmNotOnLetterboxd', cache: filmNotOnLetterboxdCache },
  { name: 'imdbToLetterboxd', cache: imdbToLetterboxdCache },
  { name: 'cinemetaMiss', cache: cinemetaMissCache },
  { name: 'userLists', cache: userListsCache },
  { name: 'memberId', cache: memberIdCache },
  { name: 'memberDisplayName', cache: memberDisplayNameCache },
  { name: 'listName', cache: listNameCache },
  { name: 'listNotPublic', cache: listNotPublicCache },
  { name: 'contributorName', cache: contributorNameCache },
  { name: 'filmReviews', cache: filmReviewsCache },
  { name: 'tmdbToImdb', cache: tmdbToImdbCache },
  { name: 'imdbToTmdb', cache: imdbToTmdbCache },
  { name: 'releaseDates', cache: releaseDatesCache },
  { name: 'releaseDatesMiss', cache: releaseDatesMissCache },
  { name: 'localizedMetadata', cache: localizedMetadataCache },
  { name: 'localizedLogo', cache: localizedLogoCache },
  { name: 'userClient', cache: userClientCache },
  { name: 'popularCatalog', cache: popularCatalogCache },
  { name: 'top250Catalog', cache: top250CatalogCache },
] as const;

// ── Cache stats export ───────────────────────────────────────────────────────

export interface CacheStats {
  [key: string]: { size: number; max: number };
}

export function getCacheStats(): CacheStats {
  return {
    film: { size: filmCache.size, max: filmCache.max },
    filmLookup: { size: filmLookupCache.size, max: filmLookupCache.max },
    userRating: { size: userRatingCache.size, max: userRatingCache.max },
    communityRating: { size: communityRatingCache.size, max: communityRatingCache.max },
    imdbToLetterboxd: { size: imdbToLetterboxdCache.size, max: imdbToLetterboxdCache.max },
    userLists: { size: userListsCache.size, max: userListsCache.max },
    cinemeta: { size: cinemetaCache.size, max: cinemetaCache.max },
    cinemetaMiss: { size: cinemetaMissCache.size, max: cinemetaMissCache.max },
    popularCatalog: { size: popularCatalogCache.size, max: popularCatalogCache.max },
    top250Catalog: { size: top250CatalogCache.size, max: top250CatalogCache.max },
    memberId: { size: memberIdCache.size, max: memberIdCache.max },
    memberDisplayName: { size: memberDisplayNameCache.size, max: memberDisplayNameCache.max },
    publicWatchlist: { size: publicWatchlistCache.size, max: publicWatchlistCache.max },
    publicList: { size: publicListCache.size, max: publicListCache.max },
    publicContributor: { size: publicContributorCache.size, max: publicContributorCache.max },
    listName: { size: listNameCache.size, max: listNameCache.max },
    contributorName: { size: contributorNameCache.size, max: contributorNameCache.max },
    likedFilms: { size: likedFilmsCache.size, max: likedFilmsCache.max },
    poster: { size: posterCache.size, max: posterCache.max },
    userClient: { size: userClientCache.size, max: userClientCache.max },
    userCatalog: { size: userCatalogCache.size, max: userCatalogCache.max },
    watchedImdb: { size: watchedImdbCache.size, max: watchedImdbCache.max },
    filmReviews: { size: filmReviewsCache.size, max: filmReviewsCache.max },
    recommendation: { size: recommendationCache.size, max: recommendationCache.max },
    tmdbToImdb: { size: tmdbToImdbCache.size, max: tmdbToImdbCache.max },
    imdbToTmdb: { size: imdbToTmdbCache.size, max: imdbToTmdbCache.max },
    localizedMetadata: { size: localizedMetadataCache.size, max: localizedMetadataCache.max },
    localizedLogo: { size: localizedLogoCache.size, max: localizedLogoCache.max },
    releaseDates: { size: releaseDatesCache.size, max: releaseDatesCache.max },
    releaseDatesMiss: { size: releaseDatesMissCache.size, max: releaseDatesMissCache.max },
  };
}
