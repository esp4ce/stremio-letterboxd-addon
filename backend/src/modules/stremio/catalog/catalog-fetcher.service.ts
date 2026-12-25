import {
  WatchlistFilm,
  LogEntry,
  ListEntry,
  ActivityItem,
  UserList,
  searchFilms as rawSearchFilms,
  type AuthenticatedClient,
} from '../../letterboxd/letterboxd.client.js';
import {
  transformWatchlistToMetas,
  transformLogEntriesToMetas,
  transformActivityToMetas,
  transformListEntriesToMetas,
  transformSearchResultsToMetas,
  applyAdultPosterFixes,
  cacheFilmMapping,
  getImdbId,
  getTmdbId,
  getPosterUrl,
  buildPosterUrl,
  enrichMetasWithCinemeta,
} from '../catalog.service.js';
import type { StremioMeta } from '../catalog.service.js';
import { getUserPreferences, findMemberById, holdsLetterboxd, type Member } from '../../../db/repositories/user.repository.js';
import { SORT_VARIANT_KEYS } from '../stremio.service.js';
import { trackEvent } from '../../../lib/metrics.js';
import { callWithAppToken } from '../../../lib/app-client.js';
import { getTmdbRecommendations, getTmdbExternalIds } from '../../../lib/tmdb-client.js';
import { tmdbConfig, config } from '../../../config/index.js';
import {
  userListsCache,
  getUserCatalogCached,
  getUserCatalogStale,
  setUserCatalog,
  tmdbToImdbCache,
  listNameCache,
  recommendationCache,
} from '../../../lib/cache.js';
import { createChildLogger } from '../../../lib/logger.js';
import { isTransientUpstreamError } from '../../../lib/retry.js';
import { findFilmByImdb, getCommunityRating } from '../meta.service.js';
import {
  cacheKeyWatchlist,
  cacheKeyDiary,
  cacheKeyFriends,
  cacheKeyLiked,
  cacheKeyWatchedUpstream,
  cacheKeyList,
  cacheKeyReco,
  getFullCatalogFromCache,
} from './catalog-cache-keys.js';
import {
  parseCombinedFilter,
  shuffleArray,
  filterUnreleasedFilms,
  parseExtra,
} from './catalog-filter.js';
import { sortUpstreamServes } from './upstream-sorts.js';
import { filterFilmsByReleaseData } from './release-filter.js';
import { isLocalSort, queryLibrary, readWatchedLibrary, toWatchedMeta } from '../../watched-library/watched-library.service.js';
import { getEntitlement } from '../../billing/billing.service.js';
import { loadCatalogPage, type CatalogSource } from './catalog-loader.js';
import { filmsSeenBy, offersHideSeen } from '../../unseen/seen-films.js';
import { localizeMetas, resolveMetadataLanguage } from '../metadata-language.js';
import { createClientForUser, SessionExpiredError } from '../user-client.service.js';
import { fetchPopularCatalogPublic, fetchTop250CatalogPublic, fetchWatchlistCatalogPublic, fetchLikedFilmsCatalogPublic, fetchListCatalogPublic, resolveMemberId, fetchContributorCatalogPublic } from './public-catalog-fetcher.service.js';

const logger = createChildLogger('catalog-fetcher');

// Stremio expects pages of this size
const CATALOG_PAGE_SIZE = 100;

// ─── Watchlist ────────────────────────────────────────────────────────────────

export async function fetchWatchlistCatalog(
  user: Member,
  skip: number = 0,
  showRatings: boolean = true,
  sort?: string,
  includeGenre?: string[],
  decade?: number,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyWatchlist(user.id, showRatings, sort, includeGenre, decade);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  return serveUserCatalog(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 10,
    fetchPage: async (cursor) => {
      const watchlist = await client.getWatchlist({ perPage: 100, cursor, sort, includeGenre, decade });
      logger.info({ itemsCount: watchlist.items.length, hasCursor: !!watchlist.cursor }, 'Watchlist page fetched');
      return watchlist;
    },
    toMetas: async (films) => {
      const metas = await transformWatchlistToMetas(films, showRatings);
      await applyAdultPosterFixes(films, metas, showRatings);
      for (const film of films) cacheFilmMapping(film);
      return metas;
    },
    store: (metas) => {
      storeUserCatalog(user, cacheKey, metas);
      logger.info({ total: metas.length, username: user.letterboxd_username }, 'Watchlist fetched');
    },
  }));
}

/**
 * Stores a member's catalog once it is loaded, unless Letterboxd was unlinked while it loaded:
 * read of an account the Stremboxd Account no longer holds, it is kept for nobody, and never
 * served to another Letterboxd account linked in its place.
 */
function storeUserCatalog(user: Member, cacheKey: string, metas: StremioMeta[]): void {
  if (holdsLetterboxd(user.id, user.letterboxd_id)) setUserCatalog(user.id, cacheKey, metas, 0, 0);
}

/**
 * One page of an authenticated catalog, served without waiting for the pages after it.
 *
 * When upstream fails for a reason that will pass (rate limit, outage), the last copy
 * loaded is served instead: Stremio hides a row whose catalog comes back empty, so a
 * blip would otherwise make the catalog vanish from the member's board.
 */
async function serveUserCatalog<T>(
  user: Member,
  cacheKey: string,
  skip: number,
  makeSource: (client: AuthenticatedClient) => CatalogSource<T>,
): Promise<{ metas: StremioMeta[] }> {
  try {
    const client = await createClientForUser(user);
    return { metas: await loadCatalogPage(makeSource(client), skip, CATALOG_PAGE_SIZE) };
  } catch (error) {
    if (!isTransientUpstreamError(error)) throw error;
    const stale = getUserCatalogStale(cacheKey, skip, CATALOG_PAGE_SIZE);
    if (!stale) throw error;
    logger.warn({ userId: user.id, cacheKey }, 'Upstream unavailable — serving the last loaded catalog');
    return stale;
  }
}

// ─── Diary ────────────────────────────────────────────────────────────────────

export async function fetchDiaryCatalog(
  user: Member,
  skip: number = 0,
  showRatings: boolean = true,
  sort?: string,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyDiary(user.id, showRatings, sort);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  return serveUserCatalog<LogEntry>(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 5,
    fetchPage: async (cursor) => {
      const response = await client.getMemberLogEntries({ perPage: 100, cursor, sort });
      logger.info({ itemsCount: response.items.length, hasCursor: !!response.cursor }, 'Diary page fetched');
      return response;
    },
    toMetas: (entries) => transformLogEntriesToMetas(entries, showRatings),
    // A film logged again on a later page keeps its first (most recent) entry.
    dedupe: true,
    store: (metas) => {
      storeUserCatalog(user, cacheKey, metas);
      logger.info({ total: metas.length, username: user.letterboxd_username }, 'Diary fetched');
    },
  }));
}

// ─── Friends activity ─────────────────────────────────────────────────────────

export async function fetchFriendsCatalog(
  user: Member,
  skip: number = 0,
  showRatings: boolean = true,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyFriends(user.id, showRatings);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  return serveUserCatalog<ActivityItem>(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 3,
    fetchPage: async (nextStart) => {
      const response = await client.getFriendsActivity({ perPage: 100, start: nextStart });
      logger.info({ itemsCount: response.items.length, hasNext: !!response.next }, 'Friends activity page fetched');
      return { items: response.items, cursor: response.next?.replace('start=', '') };
    },
    toMetas: (items) => transformActivityToMetas(items, user.letterboxd_id, showRatings),
    // A film seen in several friends' activity keeps its first (most recent) item.
    dedupe: true,
    store: (metas) => {
      storeUserCatalog(user, cacheKey, metas);
      logger.info({ total: metas.length, username: user.letterboxd_username }, 'Friends activity fetched');
    },
  }));
}

// ─── List ─────────────────────────────────────────────────────────────────────

export async function fetchListCatalog(
  user: Member,
  listId: string,
  skip: number = 0,
  showRatings: boolean = true,
  sort?: string,
  includeGenre?: string[],
  decade?: number,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyList(user.id, listId, showRatings, sort, includeGenre, decade);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  return serveUserCatalog<ListEntry>(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 10,
    fetchPage: async (cursor) => {
      const response = await client.getListEntries(listId, { perPage: 100, cursor, sort, includeGenre, decade });
      logger.info({ listId, itemsCount: response.items.length, hasCursor: !!response.cursor }, 'List page fetched');
      return response;
    },
    toMetas: async (entries) => {
      const metas = await transformListEntriesToMetas(entries, showRatings);
      for (const entry of entries) cacheFilmMapping(entry.film);
      return metas;
    },
    store: (metas) => {
      storeUserCatalog(user, cacheKey, metas);
      logger.info({ total: metas.length, listId, username: user.letterboxd_username }, 'List fetched');
    },
  }));
}

// ─── Liked films ──────────────────────────────────────────────────────────────

export async function fetchLikedFilmsCatalog(
  user: Member,
  skip: number = 0,
  showRatings: boolean = true,
  sort?: string,
  includeGenre?: string[],
  decade?: number,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyLiked(user.id, showRatings, sort, includeGenre, decade);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  const isShuffle = sort === 'Shuffle';
  const apiSort = isShuffle ? 'DateLatestFirst' : (sort || 'DateLatestFirst');
  return serveUserCatalog<WatchlistFilm>(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 10,
    fetchPage: async (cursor) => {
      const response = await client.getFilms({
        member: user.letterboxd_id,
        memberRelationship: 'Liked',
        includeFriends: 'None',
        sort: apiSort,
        perPage: 100,
        cursor,
        includeGenre,
        decade,
      });
      logger.info({ itemsCount: response.items.length, hasCursor: !!response.cursor }, 'Liked films page fetched');
      return response;
    },
    toMetas: async (films) => {
      const metas = await transformWatchlistToMetas(films, showRatings);
      await applyAdultPosterFixes(films, metas, showRatings);
      for (const film of films) cacheFilmMapping(film);
      return metas;
    },
    finalize: isShuffle ? shuffleArray : undefined,
    store: (metas) => {
      storeUserCatalog(user, cacheKey, metas);
      logger.info({ total: metas.length, username: user.letterboxd_username }, 'Liked films fetched');
    },
  }));
}

// ─── Watched, popularity sorts ────────────────────────────────────────────────

export async function fetchWatchedByPopularity(
  user: Member,
  skip: number,
  showRatings: boolean,
  sort: string,
): Promise<{ metas: StremioMeta[] }> {
  const cacheKey = cacheKeyWatchedUpstream(user.id, showRatings, sort);
  const cached = getUserCatalogCached(cacheKey, skip, CATALOG_PAGE_SIZE);
  if (cached) return cached;

  return serveUserCatalog<WatchlistFilm>(user, cacheKey, skip, (client) => ({
    key: cacheKey,
    maxPages: 10,
    fetchPage: (cursor) =>
      client.getFilms({ member: user.letterboxd_id, memberRelationship: 'Watched', sort, perPage: 100, cursor }),
    toMetas: async (films) => {
      const metas = await transformWatchlistToMetas(films, showRatings);
      for (const film of films) cacheFilmMapping(film);
      return metas;
    },
    store: (metas) => storeUserCatalog(user, cacheKey, metas),
  }));
}

// ─── Recommendations ──────────────────────────────────────────────────────────

export async function fetchRecommendationsCatalog(
  user: Member,
  skip: number = 0,
  showRatings: boolean = true,
  sort?: string,
): Promise<{ metas: StremioMeta[] }> {
  const apiKey = tmdbConfig.apiKey;
  if (!apiKey) return { metas: [] };

  const cacheKey = cacheKeyReco(user.id, sort);
  const recoCached = recommendationCache.get(cacheKey);
  if (recoCached) {
    return { metas: recoCached.metas.slice(skip, skip + CATALOG_PAGE_SIZE) };
  }

  const client = await createClientForUser(user);

  // 1. Collect seed films (rated + liked + watchlist in parallel)
  const seeds: WatchlistFilm[] = [];
  const watchlistImdbIds = new Set<string>();
  const watchedImdbIdsFromSeeds = new Set<string>();

  const [ratedResult, likedResult, watchlistFirstPage] = await Promise.allSettled([
    client.getFilms({
      member: user.letterboxd_id,
      memberRelationship: 'Watched',
      sort: 'AuthenticatedMemberRatingHighToLow',
      perPage: 100,
    }),
    client.getFilms({
      member: user.letterboxd_id,
      memberRelationship: 'Liked',
      perPage: 50,
    }),
    client.getWatchlist({ perPage: 100 }),
  ]);

  // Priority 1: rated films (≥3★) — also collect all IMDb IDs for exclusion
  if (ratedResult.status === 'fulfilled') {
    for (const film of ratedResult.value.items) {
      const imdb = getImdbId(film);
      if (imdb) watchedImdbIdsFromSeeds.add(imdb);
    }
    const highRated = ratedResult.value.items.filter((f) => f.rating != null && f.rating >= 3);
    seeds.push(...highRated.slice(0, 50));
  } else {
    logger.warn({ err: ratedResult.reason, userId: user.id }, 'Failed to fetch rated films for recommendations');
  }

  // Priority 2: liked films (weight=1.0)
  if (likedResult.status === 'fulfilled') {
    for (const film of likedResult.value.items) {
      if (seeds.length >= 80) break;
      if (!seeds.some((s) => s.id === film.id)) seeds.push(film);
      const imdb = getImdbId(film);
      if (imdb) watchedImdbIdsFromSeeds.add(imdb);
    }
  } else if (likedResult.status === 'rejected') {
    logger.warn({ err: likedResult.reason, userId: user.id }, 'Failed to fetch liked films for recommendations');
  }

  // Watchlist: paginate remaining pages after first
  if (watchlistFirstPage.status === 'fulfilled') {
    for (const film of watchlistFirstPage.value.items) {
      const imdbId = getImdbId(film);
      if (imdbId) watchlistImdbIds.add(imdbId);
      if (seeds.length < 20 && !seeds.some((s) => s.id === film.id)) seeds.push(film);
    }
    let cursor = watchlistFirstPage.value.cursor;
    let page = 1;
    while (cursor && page < 10) {
      try {
        page++;
        const wl = await client.getWatchlist({ perPage: 100, cursor });
        for (const film of wl.items) {
          const imdbId = getImdbId(film);
          if (imdbId) watchlistImdbIds.add(imdbId);
          if (seeds.length < 20 && !seeds.some((s) => s.id === film.id)) seeds.push(film);
        }
        cursor = wl.cursor;
      } catch (err) {
        logger.warn({ err, userId: user.id }, 'Failed to fetch watchlist page for recommendations');
        break;
      }
    }
  } else {
    logger.warn({ err: watchlistFirstPage.reason, userId: user.id }, 'Failed to fetch watchlist for recommendations');
  }

  if (seeds.length === 0) {
    if (holdsLetterboxd(user.id, user.letterboxd_id)) recommendationCache.set(cacheKey, { metas: [] });
    return { metas: [] };
  }

  // 2. Extract TMDB IDs, keep rating weight per seed
  // Weight: 5★=2.0, 4.5★=1.5, 4★=1.0, 3★=0.5, likes=1.0, watchlist=0.5
  const seedEntries: { tmdbId: number; weight: number }[] = [];
  const seedImdbIds = new Set<string>();
  for (const film of seeds) {
    const tmdbId = getTmdbId(film);
    const imdb = getImdbId(film);
    if (imdb) seedImdbIds.add(imdb);
    cacheFilmMapping(film);
    if (!tmdbId) continue;
    const rating = film.rating;
    const weight = rating == null ? 1.0 : rating >= 5 ? 2.0 : rating >= 4.5 ? 1.5 : rating >= 4 ? 1.0 : 0.5;
    seedEntries.push({ tmdbId, weight });
  }

  // 3. Fan out to TMDB recommendations (max 50 seeds)
  const tmdbSeeds = seedEntries.slice(0, 50);
  const recoResults = await Promise.allSettled(
    tmdbSeeds.map(({ tmdbId }) => getTmdbRecommendations(tmdbId, apiKey)),
  );

  // 4. Aggregate by weighted score
  const scoreMap = new Map<
    number,
    { score: number; title: string; releaseYear?: number; posterPath?: string | null }
  >();
  for (let i = 0; i < recoResults.length; i++) {
    const result = recoResults[i];
    if (result?.status !== 'fulfilled') continue;
    const weight = tmdbSeeds[i]?.weight ?? 1;
    for (const reco of result.value) {
      const existing = scoreMap.get(reco.id);
      if (existing) {
        existing.score += weight;
      } else {
        const year = reco.release_date ? parseInt(reco.release_date.slice(0, 4), 10) : undefined;
        scoreMap.set(reco.id, {
          score: weight,
          title: reco.title,
          releaseYear: year && !isNaN(year) ? year : undefined,
          posterPath: reco.poster_path,
        });
      }
    }
  }

  // 5. Sort by weighted score, keep generous pool before exclusion
  const sorted = [...scoreMap.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 250);

  // 6. Resolve TMDB IDs → IMDb IDs progressively (batch of 30, early-exit when enough)
  const RESOLVE_BATCH_SIZE = 30;
  const RESOLVE_TARGET = 60;
  let resolvedCount = sorted.filter(([id]) => tmdbToImdbCache.get(String(id))).length;

  for (let i = 0; i < sorted.length && resolvedCount < RESOLVE_TARGET; i += RESOLVE_BATCH_SIZE) {
    const batch = sorted
      .slice(i, i + RESOLVE_BATCH_SIZE)
      .filter(([id]) => !tmdbToImdbCache.get(String(id)))
      .map(([id]) => id);

    if (batch.length === 0) continue;

    const results = await Promise.allSettled(
      batch.map((id) => getTmdbExternalIds(id, apiKey).then((ext) => ({ tmdbId: id, imdbId: ext.imdb_id }))),
    );
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.imdbId) {
        tmdbToImdbCache.set(String(result.value.tmdbId), result.value.imdbId);
        resolvedCount++;
      }
    }
  }

  // 7. Exclude already-watched + watchlist films
  const excludeImdbIds = new Set([...seedImdbIds, ...watchlistImdbIds, ...watchedImdbIdsFromSeeds]);
  try {
    let cursor: string | undefined;
    let page = 0;
    do {
      page++;
      const watched = await client.getFilms({
        member: user.letterboxd_id,
        memberRelationship: 'Watched',
        perPage: 100,
        cursor,
      });
      for (const film of watched.items) {
        const imdb = getImdbId(film);
        if (imdb) excludeImdbIds.add(imdb);
      }
      cursor = watched.cursor;
    } while (cursor && page < 10);
    logger.debug({ excludeCount: excludeImdbIds.size }, 'Watched films collected for exclusion');
  } catch {
    // Non-critical — proceed with partial exclusion
  }

  // 8. Collect final films (after exclusion), capped at 30
  const RECO_LIMIT = 30;
  const finalFilms: Array<{
    imdbId: string;
    tmdb: { title: string; year?: number; posterPath?: string | null };
  }> = [];
  for (const [tmdbId, info] of sorted) {
    if (finalFilms.length >= RECO_LIMIT) break;
    const imdbId = tmdbToImdbCache.get(String(tmdbId));
    if (!imdbId || excludeImdbIds.has(imdbId)) continue;
    finalFilms.push({ imdbId, tmdb: { title: info.title, year: info.releaseYear, posterPath: info.posterPath } });
  }
  logger.info({ finalFilmsCount: finalFilms.length, excludedCount: excludeImdbIds.size }, 'Recommendation pool after exclusion');

  // 9. Fetch Letterboxd community rating for the badge (batch of 10)
  const lbDataMap = new Map<string, { poster?: string; rating?: number }>();
  const LB_BATCH_SIZE = 10;
  for (let i = 0; i < finalFilms.length; i += LB_BATCH_SIZE) {
    const batch = finalFilms.slice(i, i + LB_BATCH_SIZE);
    await Promise.allSettled(
      batch.map(async ({ imdbId }) => {
        const result = await findFilmByImdb(client, imdbId);
        if (!result) return;
        const poster = getPosterUrl(result.film);
        const { communityRating } = await getCommunityRating(client, result.letterboxdFilmId);
        lbDataMap.set(imdbId, { poster, rating: communityRating ?? undefined });
      }),
    );
  }
  logger.info({ withRating: lbDataMap.size, total: finalFilms.length }, 'Letterboxd data fetched for recommendations');

  // Build StremioMeta[]
  const metas: StremioMeta[] = [];
  let rank = 0;
  for (const { imdbId, tmdb } of finalFilms) {
    rank++;
    const lb = lbDataMap.get(imdbId);
    const posterUrl =
      lb?.poster ?? (tmdb.posterPath ? `https://image.tmdb.org/t/p/w300${tmdb.posterPath}` : undefined);
    metas.push({
      id: imdbId,
      type: 'movie',
      name: tmdb.title,
      poster: showRatings ? buildPosterUrl(posterUrl, lb?.rating) : posterUrl,
      year: tmdb.year,
      description: `#${rank}`,
    });
  }

  // 10. Apply local sort
  if (sort) {
    switch (sort) {
      case 'FilmName':
        metas.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'ReleaseDateLatestFirst':
        metas.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
        break;
      case 'ReleaseDateEarliestFirst':
        metas.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
        break;
      case 'AverageRatingHighToLow':
        metas.sort((a, b) => (lbDataMap.get(b.id)?.rating ?? 0) - (lbDataMap.get(a.id)?.rating ?? 0));
        break;
      case 'AverageRatingLowToHigh':
        metas.sort((a, b) => (lbDataMap.get(a.id)?.rating ?? 0) - (lbDataMap.get(b.id)?.rating ?? 0));
        break;
      // default: keep score order
    }
    // Re-number ranks after sort
    for (let i = 0; i < metas.length; i++) {
      metas[i]!.description = `#${i + 1}`;
    }
  }

  // Made from a Letterboxd account unlinked meanwhile: given to who asked, kept for nobody.
  if (holdsLetterboxd(user.id, user.letterboxd_id)) recommendationCache.set(cacheKey, { metas });
  logger.info({ total: metas.length, seeds: tmdbSeeds.length, username: user.letterboxd_username }, 'Recommendations generated');
  return { metas: metas.slice(skip, skip + CATALOG_PAGE_SIZE) };
}

// ─── User lists ───────────────────────────────────────────────────────────────

/** `fresh` skips the cached copy (configure page) and refreshes it for the manifest. */
export async function fetchUserLists(user: Member, options: { fresh?: boolean } = {}): Promise<UserList[]> {
  const cacheKey = `lists:${user.letterboxd_id}`;
  const cached = options.fresh ? undefined : userListsCache.get(cacheKey);
  if (cached) {
    logger.debug({ cacheKey }, 'User lists cache hit');
    return cached.lists;
  }

  const allLists: UserList[] = [];
  try {
    const client = await createClientForUser(user);
    let cursor: string | undefined;
    let page = 0;

    do {
      page++;
      const response = await client.getUserLists({ perPage: 50, cursor });
      logger.info({ page, itemsCount: response.items.length, hasCursor: !!response.cursor }, 'Lists page fetched');
      allLists.push(...response.items);
      cursor = response.cursor;
    } while (cursor && page < 3);
  } catch (error) {
    // The manifest is built from these lists: answering without them would make
    // Stremio drop the lists' board positions and re-add them at the very bottom.
    const stale = isTransientUpstreamError(error)
      ? userListsCache.get(cacheKey, { allowStale: true })
      : undefined;
    if (!stale) throw error;
    logger.warn({ userId: user.id }, 'Upstream unavailable — using the last loaded lists');
    return stale.lists;
  }

  userListsCache.set(cacheKey, { lists: allLists });
  // Lets the manifest name these lists even once this cache entry is gone.
  for (const list of allLists) listNameCache.set(list.id, list.name);
  logger.info({ count: allLists.length, username: user.letterboxd_username }, 'User lists fetched');
  return allLists;
}

const WATCHED_LOADING_META: StremioMeta = {
  id: 'letterboxd-watched-loading',
  type: 'movie',
  name: 'Loading your watched films…',
  description: 'Your whole watched history is loading in the background. Sorting and filters will work in a few minutes.',
};

// ─── Catalog request orchestrator (authenticated) ─────────────────────────────

export async function handleCatalogRequest(
  userId: string,
  type: string,
  catalogId: string,
  extra?: string,
): Promise<{ metas: StremioMeta[] }> {
  const user = findMemberById(userId);
  if (!user) throw new Error('User not found');

  logger.info({ type, catalogId, extra, username: user.letterboxd_username }, 'Catalog request');

  if (type !== 'movie') return { metas: [] };

  // Extract sort variant from catalog ID (e.g. "letterboxd-watchlist--shuffle")
  let baseCatalogId = catalogId;
  let sortVariant: string | undefined;
  const variantSep = catalogId.lastIndexOf('--');
  if (variantSep > 0) {
    baseCatalogId = catalogId.substring(0, variantSep);
    sortVariant = catalogId.substring(variantSep + 2);
  }

  const variantConfig = sortVariant ? SORT_VARIANT_KEYS[sortVariant] : undefined;
  const variantSort = variantConfig?.sort;
  const isVariantShuffle = variantConfig?.special === 'shuffle';
  const isVariantNotWatched = variantConfig?.special === 'notWatched';

  const preferences = getUserPreferences(user);
  const showRatings = preferences?.showRatings !== false;

  const parsed = parseCombinedFilter(extra);
  const { skip } = parsed;
  const isShuffle = parsed.isShuffle || isVariantShuffle;
  const sort = isShuffle ? 'Shuffle' : sortUpstreamServes(baseCatalogId, parsed.sort || variantSort);
  const isNotWatched = parsed.isNotWatched || isVariantNotWatched;
  const isReleasedOnly = parsed.isReleasedOnly;
  const hideUnreleased = isReleasedOnly || preferences?.hideUnreleased === true;
  const hideNoHomeRelease = preferences?.hideNoHomeRelease === true;
  const includeGenre = parsed.includeGenre;
  const decade = parsed.decade;

  // "Not Watched" needs the full catalog from position 0
  const fetchSkip = isNotWatched ? 0 : skip;

  // Hide seen, on the catalogs it is offered on, and "Not Watched" leave out the same films,
  // read while the catalog loads.
  const hideSeen = offersHideSeen(baseCatalogId) && preferences?.hideSeen?.[baseCatalogId] === true;
  const seenFilms = isNotWatched || hideSeen ? filmsSeenBy(user, { strict: isNotWatched }) : null;
  // A "Not Watched" read may fail while the catalog loads, or the catalog fail first: never unhandled.
  seenFilms?.catch(() => {});

  try {
    let result: { metas: StremioMeta[] };
    let resolvedExtMemberId: string | undefined;

    if (baseCatalogId === 'letterboxd-watchlist') {
      trackEvent('catalog_watchlist', userId);
      try {
        result = await fetchWatchlistCatalog(user, fetchSkip, showRatings, sort, includeGenre, decade);
      } catch (err) {
        // "Not Watched" needs the authenticated watched history, so let it fail.
        if (!(err instanceof SessionExpiredError) || isNotWatched) throw err;
        logger.warn({ userId }, 'Session expired — serving public watchlist');
        resolvedExtMemberId = user.letterboxd_id;
        result = await fetchWatchlistCatalogPublic(resolvedExtMemberId, fetchSkip, showRatings, sort, includeGenre, decade);
      }
    } else if (baseCatalogId === 'letterboxd-diary') {
      trackEvent('catalog_diary', userId);
      result = await fetchDiaryCatalog(user, fetchSkip, showRatings, sort);
    } else if (baseCatalogId === 'letterboxd-friends') {
      trackEvent('catalog_friends', userId);
      result = await fetchFriendsCatalog(user, fetchSkip, showRatings);
    } else if (baseCatalogId === 'letterboxd-liked-films') {
      trackEvent('catalog_liked', userId);
      try {
        result = await fetchLikedFilmsCatalog(user, fetchSkip, showRatings, sort, includeGenre, decade);
      } catch (err) {
        if (!(err instanceof SessionExpiredError) || isNotWatched) throw err;
        logger.warn({ userId }, 'Session expired — serving public liked films');
        resolvedExtMemberId = user.letterboxd_id;
        result = await fetchLikedFilmsCatalogPublic(resolvedExtMemberId, fetchSkip, showRatings, sort, includeGenre, decade);
      }
    } else if (baseCatalogId === 'letterboxd-watched') {
      // A lapsed Supporter's Stremio keeps the old manifest: check access on every read.
      if (!(await getEntitlement(userId))) return { metas: [] };
      trackEvent('catalog_watched', userId);
      if (sort && !isLocalSort(sort)) {
        // Popularity changes daily and only upstream knows it.
        result = await fetchWatchedByPopularity(user, skip, showRatings, sort);
      } else {
        const reordered = !!sort || !!includeGenre || decade !== undefined;
        const { films, complete } = await readWatchedLibrary(user);
        // A sort or filter over part of the library would look complete and be wrong.
        if (reordered && !complete) return { metas: [WATCHED_LOADING_META] };
        const shown = queryLibrary(films, { sort, includeGenre, decade });
        result = { metas: shown.slice(skip, skip + CATALOG_PAGE_SIZE).map((f) => toWatchedMeta(f, showRatings)) };
      }
    } else if (baseCatalogId === 'letterboxd-recommended') {
      trackEvent('catalog_recommended', userId);
      result = await fetchRecommendationsCatalog(user, fetchSkip, showRatings, sort);
    } else if (baseCatalogId === 'letterboxd-popular') {
      trackEvent('catalog_popular', userId);
      result = await fetchPopularCatalogPublic(fetchSkip, showRatings, sort, includeGenre, decade);
    } else if (baseCatalogId === 'letterboxd-top250') {
      trackEvent('catalog_top250', userId);
      result = await fetchTop250CatalogPublic(fetchSkip, showRatings, sort, includeGenre, decade);
    } else if (baseCatalogId.startsWith('letterboxd-watchlist-')) {
      const username = baseCatalogId.replace('letterboxd-watchlist-', '');
      trackEvent('catalog_watchlist', userId, { externalUsername: username });
      resolvedExtMemberId = (await resolveMemberId(username)) ?? undefined;
      result = resolvedExtMemberId
        ? await fetchWatchlistCatalogPublic(resolvedExtMemberId, fetchSkip, showRatings, sort, includeGenre, decade)
        : { metas: [] };
    } else if (baseCatalogId.startsWith('letterboxd-list-')) {
      const listId = baseCatalogId.replace('letterboxd-list-', '');
      const listName = listNameCache.get(listId);
      trackEvent('catalog_list', userId, { listId, ...(listName && { listName }) });
      // Public lists don't need the user session. Fall back to the authenticated
      // fetch only when the public one fails (private list, or a transient error).
      try {
        result = await fetchListCatalogPublic(listId, fetchSkip, showRatings, sort, includeGenre, decade);
      } catch (err) {
        logger.info({ listId, err }, 'Public list fetch failed — falling back to user session');
        result = await fetchListCatalog(user, listId, fetchSkip, showRatings, sort, includeGenre, decade);
      }
    } else if (baseCatalogId.startsWith('letterboxd-contributor-')) {
      const m = baseCatalogId.match(/^letterboxd-contributor-([das])-([A-Za-z0-9]+)$/);
      if (m && preferences?.contributors?.some((c) => c.t === m[1] && c.id === m[2])) {
        const kind = m[1] as 'd' | 'a' | 's';
        const contribId = m[2]!;
        trackEvent('catalog_list', userId, { contribKind: kind, contribId });
        result = await fetchContributorCatalogPublic(contribId, kind, fetchSkip, showRatings, sort);
      } else {
        return { metas: [] };
      }
    } else if (baseCatalogId === 'letterboxd-search') {
      const params = parseExtra(extra);
      const query = params['search'];
      if (!query) return { metas: [] };
      trackEvent('catalog_search', userId);
      const results = await callWithAppToken((token) => rawSearchFilms(token, query, { perPage: 20 }));
      let metas = transformSearchResultsToMetas(results.items);
      const searchLanguage = await resolveMetadataLanguage(user.id, preferences);
      if (searchLanguage) {
        // Search results carry an English synopsis, not Stremboxd text: let the translation replace it.
        metas = await localizeMetas(metas.map((m) => ({ ...m, description: undefined })), searchLanguage);
      }
      return { metas: await enrichMetasWithCinemeta(metas) };
    } else {
      logger.warn({ catalogId: baseCatalogId }, 'Unknown catalog requested');
      return { metas: [] };
    }

    // "Not Watched", Hide seen and "unreleased films" filters run on the full catalog
    // before re-pagination; filtering the already-sliced page returns short pages and
    // drifts the client's pagination (duplicate or missing items at the top).
    if (isNotWatched || hideUnreleased || hideSeen) {
      const fullMetas = await getFullCatalogFromCache(
        baseCatalogId,
        user.id,
        showRatings,
        sort,
        resolvedExtMemberId,
        includeGenre,
        decade,
      );
      if (fullMetas) {
        let filtered = fullMetas;
        const seen = await seenFilms;
        if (seen) filtered = filtered.filter((m) => !seen.has(m.id));
        if (isNotWatched) {
          logger.info(
            { catalogId: baseCatalogId, total: fullMetas.length, filtered: filtered.length, watched: seen?.size },
            'Not Watched filter applied',
          );
        }
        filtered = filterUnreleasedFilms(filtered, hideUnreleased);
        result = { metas: filtered.slice(skip, skip + CATALOG_PAGE_SIZE) };
      } else {
        // No full catalog to filter: the page as fetched, shorter rather than showing seen films.
        const seen = await seenFilms;
        if (seen) result = { metas: result.metas.filter((m) => !seen.has(m.id)) };
        if (hideUnreleased) result = { metas: filterUnreleasedFilms(result.metas, true) };
      }
    }

    // Precise release-date pass (TMDB) on the paginated page: catches films whose
    // exact release is in the future within the current year, and — for opt-in
    // users — films with no digital/physical/TV release yet.
    if (hideUnreleased || hideNoHomeRelease) {
      result = {
        metas: await filterFilmsByReleaseData(result.metas, { hideUnreleased, hideNoHomeRelease }),
      };
    }
    const metadataLanguage = await resolveMetadataLanguage(user.id, preferences);
    if (metadataLanguage) {
      result = { metas: await localizeMetas(result.metas, metadataLanguage) };
    }
    result = { metas: await enrichMetasWithCinemeta(result.metas) };
    return result;
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      logger.warn({ userId, catalogId }, 'Session expired — returning reconnect prompt');
      const configureUrl = config.CORS_ORIGIN.split(',')[0]?.trim() + '/configure';
      return {
        metas: [
          {
            id: 'letterboxd-session-expired',
            type: 'movie' as const,
            name: 'Session Expired — Please Reconnect',
            description: `Your session has expired. Visit ${configureUrl} to reconnect your account.`,
          },
        ],
      };
    }
    logger.error({ err: error, userId, catalogId }, 'Failed to fetch catalog');
    return { metas: [] };
  }
}
