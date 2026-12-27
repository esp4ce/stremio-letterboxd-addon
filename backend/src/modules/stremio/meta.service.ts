import { AuthenticatedClient, LetterboxdFilm } from '../letterboxd/letterboxd.client.js';
import type { PublicFilmClient } from '../../lib/app-client.js';
import { createChildLogger } from '../../lib/logger.js';
import { holdsLetterboxd, letterboxdIdHeldBy } from '../../db/repositories/user.repository.js';
import { filmLogsDropped } from '../../lib/catalog-client-setup.js';
import { Coalescer, communityRatingCache, cinemetaCache, cinemetaRawCache, cinemetaMissCache, filmReviewsCache, filmLookupCache, userRatingCache } from '../../lib/cache.js';
import { knownLetterboxdId, rememberLetterboxdId } from '../../lib/film-id-map.js';
import type { CachedRating, CinemetaFilmData, CommunityRating } from '../../lib/cache.js';
import { serverConfig } from '../../config/index.js';
import { signAction } from '../../lib/action-sign.js';
import { assertAllowedUrl, CINEMETA_ALLOWED_HOSTS } from '../../lib/url-allowlist.js';
import { createCircuitBreaker } from '../../lib/circuit-breaker.js';
import { inOptionalUpstream, NoFreeSlotError } from '../../lib/retry.js';
import { cinemetaOutcomeOfError, startCinemetaCall } from './cinemeta-calls.js';
import type { StreamActions } from './stream-actions.js';

const logger = createChildLogger('meta-service');

// ============================================================================
// Coalescers (deduplicate concurrent in-flight requests)
// ============================================================================

const cinemetaCoalescer = new Coalescer<Record<string, unknown> | null>();
const filmLookupCoalescer = new Coalescer<FilmLookupResult | null>();
const ratingCoalescer = new Coalescer<CachedRating>();
const communityRatingCoalescer = new Coalescer<CommunityRating>();

// ============================================================================
// External ID lookup breaker
// ============================================================================

/** Consecutive unresolved external-ID lookups before they are skipped altogether. */
export const EXTERNAL_ID_FAILURE_THRESHOLD = 5;
/** How long they stay skipped before one lookup is allowed through again. */
export const EXTERNAL_ID_BREAKER_COOLDOWN_MS = 10 * 60 * 1000;

export const externalIdLookupBreaker = createCircuitBreaker({
  threshold: EXTERNAL_ID_FAILURE_THRESHOLD,
  cooldownMs: EXTERNAL_ID_BREAKER_COOLDOWN_MS,
});

/** The only ids a film lookup takes: an episode (`tt…:1:3`) or another catalogue's id is no film. */
const FILM_IMDB_ID = /^tt\d+$/;

function warnExternalIdLookupsSkipped(lastFailure: string): void {
  logger.warn(
    { threshold: EXTERNAL_ID_FAILURE_THRESHOLD, cooldownMs: EXTERNAL_ID_BREAKER_COOLDOWN_MS, lastFailure },
    'External ID lookups keep failing — skipping them until the cooldown elapses',
  );
}

// ============================================================================
// Cinemeta limits
// ============================================================================

/** A catalog page waits on Cinemeta, so a stuck request must not hold it. */
const CINEMETA_TIMEOUT_MS = 3000;
/** Cinemeta has no entry for the film: it won't have one a minute later either. */
const CINEMETA_NOT_FOUND_TTL_MS = 60 * 60 * 1000;
/** Timeout, network error or 5xx: retry soon, but not on every catalog request. */
const CINEMETA_FAILURE_TTL_MS = 60 * 1000;

// ============================================================================
// Interfaces
// ============================================================================

interface FilmLookupResult {
  letterboxdFilmId: string;
  film: LetterboxdFilm;
  cinemetaData?: CinemetaFilmData;
}

// ============================================================================
// Cinemeta Integration (shared fetch, two cache layers)
// ============================================================================

/**
 * Single HTTP fetch for Cinemeta, shared by both getRawCinemetaMeta and getFullFilmInfoFromCinemeta.
 * Result is stored in cinemetaRawCache and coalesced.
 */
async function fetchCinemetaRaw(imdbId: string): Promise<Record<string, unknown> | null> {
  const cached = cinemetaRawCache.get(imdbId);
  if (cached) return cached;
  if (cinemetaMissCache.get(imdbId)) return null;

  return cinemetaCoalescer.run(imdbId, async () => {
    // Double-check after coalesce
    const rechecked = cinemetaRawCache.get(imdbId);
    if (rechecked) return rechecked;

    const ended = startCinemetaCall();
    try {
      const cinemetaUrl = assertAllowedUrl(
        `https://v3-cinemeta.strem.io/meta/movie/${encodeURIComponent(imdbId)}.json`,
        { extraHosts: CINEMETA_ALLOWED_HOSTS },
      );
      const response = await fetch(cinemetaUrl, { signal: AbortSignal.timeout(CINEMETA_TIMEOUT_MS) });
      if (!response.ok) {
        ended(response.status === 404 ? 'not_found' : 'http_error');
        if (!filmLogsDropped()) logger.debug({ imdbId, status: response.status }, 'Cinemeta lookup failed');
        cinemetaMissCache.set(imdbId, response.status === 404 ? 'not-found' : 'failed', {
          ttl: response.status === 404 ? CINEMETA_NOT_FOUND_TTL_MS : CINEMETA_FAILURE_TTL_MS,
        });
        return null;
      }

      const data = await response.json() as { meta?: Record<string, unknown> };
      if (!data.meta?.['name']) {
        ended('not_found');
        cinemetaMissCache.set(imdbId, 'not-found', { ttl: CINEMETA_NOT_FOUND_TTL_MS });
        return null;
      }

      ended('ok');
      cinemetaRawCache.set(imdbId, data.meta);
      return data.meta;
    } catch (error) {
      ended(cinemetaOutcomeOfError(error));
      if (filmLogsDropped()) logger.error({ err: error instanceof Error ? error.name : 'unknown' }, 'Error fetching from Cinemeta');
      else logger.error({ err: error, imdbId }, 'Error fetching from Cinemeta');
      cinemetaMissCache.set(imdbId, 'failed', { ttl: CINEMETA_FAILURE_TTL_MS });
      return null;
    }
  });
}

/**
 * Whether Cinemeta, when last asked, answered that it has no such film: its own answer, as
 * opposed to a failure to reach it or to read what it said.
 */
export function cinemetaHasNoSuchFilm(imdbId: string): boolean {
  return cinemetaMissCache.get(imdbId) === 'not-found';
}

/**
 * Fetch full film info from Cinemeta (public API)
 * Returns: name, year, poster, background, genres, director, cast, writer, runtime, description, trailers
 */
export async function getFullFilmInfoFromCinemeta(imdbId: string): Promise<CinemetaFilmData | null> {
  // Check transformed cache first
  const cached = cinemetaCache.get(imdbId);
  if (cached) {
    if (!filmLogsDropped()) logger.debug({ imdbId }, 'Cinemeta cache hit');
    return cached;
  }

  const raw = await fetchCinemetaRaw(imdbId);
  if (!raw) return null;

  const meta = raw as {
    name?: string;
    year?: string;
    releaseInfo?: string;
    poster?: string;
    background?: string;
    genres?: string[];
    director?: string[];
    cast?: string[];
    writer?: string[];
    runtime?: string;
    description?: string;
    trailers?: Array<{ source: string; type: string }>;
    imdbRating?: string;
  };

  if (!meta.name) return null;

  const year = meta.year ? parseInt(meta.year, 10) :
               meta.releaseInfo ? parseInt(meta.releaseInfo, 10) : undefined;

  const cinemetaData: CinemetaFilmData = {
    name: meta.name,
    year,
    poster: meta.poster,
    background: meta.background,
    genres: meta.genres,
    director: meta.director,
    cast: meta.cast,
    writer: meta.writer,
    runtime: meta.runtime,
    description: meta.description,
    trailers: meta.trailers,
    releaseInfo: meta.releaseInfo,
    imdbRating: meta.imdbRating,
  };

  if (!filmLogsDropped()) logger.debug({ imdbId, name: meta.name, year }, 'Got film info from Cinemeta');
  cinemetaCache.set(imdbId, cinemetaData);

  return cinemetaData;
}

/**
 * Fetch the raw Cinemeta meta object without filtering fields.
 * Used for pass-through in the /meta route so no data is lost.
 */
export async function getRawCinemetaMeta(imdbId: string): Promise<Record<string, unknown> | null> {
  return fetchCinemetaRaw(imdbId);
}

// ============================================================================
// Letterboxd Film Lookup (with Search Fallback)
// ============================================================================

/**
 * Try to find Letterboxd film by searching with name + year
 */
async function findFilmBySearch(
  client: PublicFilmClient,
  name: string,
  year?: number
): Promise<LetterboxdFilm | null> {
  try {
    logger.info({ name, year }, 'Searching Letterboxd for film');

    const results = await client.searchFilms(name, { year, perPage: 10 });

    if (!results.items.length) {
      logger.debug({ name, year }, 'No search results found');
      return null;
    }

    // Try to find exact match first
    const exactMatch = results.items.find(film => {
      const nameMatch = film.name.toLowerCase() === name.toLowerCase();
      const yearMatch = !year || film.releaseYear === year;
      return nameMatch && yearMatch;
    });

    if (exactMatch) {
      logger.info({ filmId: exactMatch.id, filmName: exactMatch.name }, 'Found exact match via search');
      return exactMatch;
    }

    // Try partial match with same year
    if (year) {
      const yearMatch = results.items.find(film => film.releaseYear === year);
      if (yearMatch) {
        logger.info({ filmId: yearMatch.id, filmName: yearMatch.name }, 'Found year match via search');
        return yearMatch;
      }
    }

    // Fall back to first result (already checked that items.length > 0)
    const firstResult = results.items[0]!;
    logger.info({ filmId: firstResult.id, filmName: firstResult.name }, 'Using first search result');
    return firstResult;
  } catch (error) {
    // The search was not made: that says nothing about the film.
    if (error instanceof NoFreeSlotError) throw error;
    logger.error({ err: error, name, year }, 'Error searching for film');
    return null;
  }
}

/**
 * What filmLookupCache keeps of a film: the fields its readers use (id, name, year, links,
 * poster sizes). The full record also carries cast, crew and releases, which made this cache
 * the heaviest in the process for data nobody reads from it.
 */
function slimFilm(film: LetterboxdFilm): LetterboxdFilm {
  const { id, name, releaseYear, links, poster } = film;
  return { id, name, releaseYear, links, poster: poster && { sizes: poster.sizes } } as LetterboxdFilm;
}

/**
 * Try to find Letterboxd film by IMDb ID using cache, external ID lookup, or search fallback.
 * Full result is cached (filmLookupCache) to avoid extra API calls on cache hit.
 */
export async function findFilmByImdb(
  client: PublicFilmClient,
  imdbId: string
): Promise<FilmLookupResult | null> {
  // An episode or another catalogue's id is no film: nothing upstream to ask.
  if (!FILM_IMDB_ID.test(imdbId)) return null;

  // Check full result cache first (0 API calls on hit)
  const fullCached = filmLookupCache.get(imdbId);
  if (fullCached) {
    logger.debug({ imdbId, letterboxdFilmId: fullCached.letterboxdFilmId }, 'Film lookup cache hit');
    return { letterboxdFilmId: fullCached.letterboxdFilmId, film: fullCached.film as LetterboxdFilm };
  }

  try {
    return await filmLookupCoalescer.run(imdbId, () => lookUpFilmByImdb(client, imdbId));
  } catch (error) {
    // A needed request had joined an optional one's lookup, which was dropped for lack of a
    // slot: its own calls are never dropped, so it looks the film up itself.
    if (error instanceof NoFreeSlotError && !inOptionalUpstream()) return lookUpFilmByImdb(client, imdbId);
    throw error;
  }
}

async function lookUpFilmByImdb(client: PublicFilmClient, imdbId: string): Promise<FilmLookupResult | null> {
  // Double-check after coalesce
  const rechecked = filmLookupCache.get(imdbId);
  if (rechecked) {
    return { letterboxdFilmId: rechecked.letterboxdFilmId, film: rechecked.film as LetterboxdFilm };
  }

  // Check ID-only cache (populated from catalog transforms)
  const cachedId = knownLetterboxdId(imdbId);
  if (cachedId) {
    logger.debug({ imdbId, letterboxdFilmId: cachedId }, 'IMDb→Letterboxd cache hit');
    try {
      const film = await client.getFilmByLid(cachedId);
      const result: FilmLookupResult = { letterboxdFilmId: cachedId, film };
      filmLookupCache.set(imdbId, { letterboxdFilmId: cachedId, film: slimFilm(film) });
      return result;
    } catch (error) {
      // The read was not made: the id is as good as before, and every other call would wait
      // for the same missing slot.
      if (error instanceof NoFreeSlotError) throw error;
      logger.warn({ err: error, imdbId, letterboxdFilmId: cachedId }, 'Cached Letterboxd ID invalid, trying external lookup');
    }
  }

  // Try the external ID endpoint first: one call, exact mapping. It is skipped while the
  // breaker is open, because a failing lookup still spends the shared upstream budget and
  // the search path below has to run anyway.
  if (!externalIdLookupBreaker.isOpen()) {
    try {
      const film = await client.getFilmByExternalId(imdbId, 'imdb');

      if (film) {
        externalIdLookupBreaker.recordSuccess();
        rememberLetterboxdId(imdbId, film.id);
        filmLookupCache.set(imdbId, { letterboxdFilmId: film.id, film: slimFilm(film) });
        logger.debug({ imdbId, letterboxdFilmId: film.id }, 'Resolved film via external ID');
        return { letterboxdFilmId: film.id, film };
      }
      if (externalIdLookupBreaker.recordFailure()) warnExternalIdLookupsSkipped('not found');
    } catch (error) {
      // The lookup was not made: the endpoint did not fail, and the search would wait for
      // the same missing slot.
      if (error instanceof NoFreeSlotError) throw error;
      logger.debug({ error, imdbId }, 'External ID lookup failed');
      if (externalIdLookupBreaker.recordFailure()) warnExternalIdLookupsSkipped((error as Error)?.name ?? 'error');
    }
  }

  // Fallback: Get info from Cinemeta and search by name + year
  logger.debug({ imdbId }, 'Trying Cinemeta + search fallback');

  const cinemetaData = await getFullFilmInfoFromCinemeta(imdbId);
  if (!cinemetaData) {
    logger.debug({ imdbId }, 'Cannot find film: Cinemeta lookup failed');
    return null;
  }

  // Search Letterboxd with the name and year from Cinemeta
  const film = await findFilmBySearch(client, cinemetaData.name, cinemetaData.year);
  if (!film) {
    logger.debug({ imdbId, name: cinemetaData.name }, 'Cannot find film: Letterboxd search returned no results');
    return null;
  }

  // Cache the mapping for future lookups
  rememberLetterboxdId(imdbId, film.id);
  filmLookupCache.set(imdbId, { letterboxdFilmId: film.id, film: slimFilm(film) });
  logger.info({ imdbId, letterboxdFilmId: film.id, filmName: film.name }, 'Found Letterboxd film via search fallback');

  return { letterboxdFilmId: film.id, film, cinemetaData };
}

// ============================================================================
// Rating Data
// ============================================================================

/**
 * A film's community rating, fetched at most once a day per film (shared by all members).
 */
export async function getCommunityRating(
  client: PublicFilmClient,
  letterboxdFilmId: string,
): Promise<CommunityRating> {
  const cached = communityRatingCache.get(letterboxdFilmId);
  if (cached) return cached;

  return communityRatingCoalescer.run(letterboxdFilmId, async () => {
    const statistics = await client.getFilmStatistics(letterboxdFilmId);
    const rating: CommunityRating = {
      communityRating: statistics.rating ?? null,
      communityRatings: statistics.counts.ratings,
    };
    communityRatingCache.set(letterboxdFilmId, rating);
    return rating;
  });
}

/**
 * Get film rating data with optional per-user caching.
 * When userId is provided, results are cached in userRatingCache for 5 min.
 */
export async function getFilmRatingData(
  client: AuthenticatedClient,
  letterboxdFilmId: string,
  options?: { userId?: string; force?: boolean },
): Promise<CachedRating> {
  const userId = options?.userId;
  const force = options?.force;

  // Check cache if userId provided and not forcing
  if (userId && !force) {
    const cacheKey = `rating:${userId}:${letterboxdFilmId}`;
    const cached = userRatingCache.get(cacheKey);
    if (cached) {
      logger.debug({ letterboxdFilmId, userId }, 'Rating cache hit');
      return cached;
    }
  }

  // The Letterboxd account the member's relationship is read of: one linked in place of another
  // never waits on a reading of the other, and a reading that ends after Letterboxd was unlinked
  // is kept for nobody.
  const letterboxdId = userId ? letterboxdIdHeldBy(userId) : null;
  const coalesceKey = `${userId ?? 'anon'}:${letterboxdId ?? ''}:${letterboxdFilmId}`;
  return ratingCoalescer.run(coalesceKey, async () => {
    // Double-check cache after coalesce
    if (userId && !force) {
      const cacheKey = `rating:${userId}:${letterboxdFilmId}`;
      const rechecked = userRatingCache.get(cacheKey);
      if (rechecked) return rechecked;
    }

    logger.info({ letterboxdFilmId }, 'Fetching film relationship and statistics...');

    const [relationship, statistics] = await Promise.all([
      client.getFilmRelationship(letterboxdFilmId),
      client.getFilmStatistics(letterboxdFilmId),
    ]);

    const rating: CachedRating = {
      filmId: letterboxdFilmId,
      userRating: relationship.rating ?? null,
      watched: relationship.watched,
      liked: relationship.liked,
      inWatchlist: relationship.inWatchlist,
      communityRating: statistics.rating ?? null,
      communityRatings: statistics.counts.ratings,
    };
    communityRatingCache.set(letterboxdFilmId, {
      communityRating: rating.communityRating,
      communityRatings: rating.communityRatings,
    });

    // Cache if userId provided, and their Letterboxd account is still the one that was read
    if (userId && letterboxdId !== null && holdsLetterboxd(userId, letterboxdId)) {
      userRatingCache.set(`rating:${userId}:${letterboxdFilmId}`, rating);
    }

    return rating;
  });
}

// ============================================================================
// Formatting Helpers
// ============================================================================

/**
 * Format a numeric rating as stars (e.g., 3.5 -> "★★★½☆", 4 -> "★★★★☆")
 * Uses: ★ (full), ½ (half), ☆ (empty)
 */
function formatStars(rating: number, showEmpty: boolean = true): string {
  const fullStars = Math.floor(rating);
  const hasHalf = rating % 1 >= 0.25 && rating % 1 < 0.75;
  const roundUp = rating % 1 >= 0.75;

  const actualFull = roundUp ? fullStars + 1 : fullStars;
  const emptyStars = showEmpty ? 5 - actualFull - (hasHalf && !roundUp ? 1 : 0) : 0;

  let stars = '★'.repeat(actualFull);
  if (hasHalf && !roundUp) {
    stars += '½';
  }
  if (showEmpty) {
    stars += '☆'.repeat(emptyStars);
  }

  return stars;
}

/**
 * Format a number with thousands separator (e.g., 45230 -> "45.2K")
 */
function formatNumber(num: number): string {
  if (num >= 1000000) {
    return `${(num / 1000000).toFixed(1)}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}K`;
  }
  return num.toString();
}

// ============================================================================
// Stream Builder: Cross-platform Letterboxd info as stream objects
// ============================================================================

export interface LetterboxdStream {
  name: string;
  description: string;
  externalUrl: string;
  behaviorHints: {
    notWebReady: true;
    bingeGroup: string;
  };
}

/**
 * Build Letterboxd info streams for cross-platform display.
 * Streams support \n in descriptions (white-space: pre) and work on all platforms.
 *
 * With `withState` (Supporters), the member's own rating, watched, liked and watchlist
 * are read with their token and shown. Without it, `client` may be the app token: only
 * the community rating is read, and each button toggles on click (no `set=`), reading
 * the member's state at that moment.
 */
export async function buildLetterboxdStreams(
  client: AuthenticatedClient | PublicFilmClient,
  imdbId: string,
  userId: string,
  options: { actions: StreamActions; showRatings: boolean; withState: boolean },
): Promise<LetterboxdStream[]> {
  const { actions, showRatings, withState } = options;
  logger.info({ imdbId, userId, withState }, 'Building Letterboxd streams...');

  const result = await findFilmByImdb(client, imdbId);
  if (!result) {
    return [];
  }

  const { letterboxdFilmId, film } = result;
  // Rating data is optional: if it fails, the buttons still work (they toggle on click).
  const state = withState
    ? await getFilmRatingData(client as AuthenticatedClient, letterboxdFilmId, { userId }).catch((err) => {
        logger.warn({ err, imdbId }, 'Stream State unavailable, serving buttons without it');
        return null;
      })
    : null;
  const community =
    state ??
    (showRatings
      ? await getCommunityRating(client, letterboxdFilmId).catch((err) => {
          logger.warn({ err, imdbId }, 'Community rating unavailable for the stream');
          return null;
        })
      : null);
  const baseUrl = serverConfig.publicUrl;
  const letterboxdLink = film.links?.find(l => l.type === 'letterboxd');
  const letterboxdUrl = letterboxdLink?.url ?? `https://letterboxd.com/film/${film.id}/`;
  const bingeGroup = `letterboxd-${imdbId}`;
  const actionUrl = (action: string, query: string) =>
    `${baseUrl}/action/${userId}/${action}/${letterboxdFilmId}?${query}&tok=${signAction(userId, letterboxdFilmId, action)}`;
  // Free members: no state in the URL, the action route reads it on click and inverts it.
  const setParam = (current: boolean | undefined) => (current === undefined ? '' : `set=${!current}&`);

  const streams: LetterboxdStream[] = [];

  // Labels are plain text: the name is the action in one word, the same for everyone;
  // only the description carries the member's Stream State (Supporters).
  const push = (name: string, description: string, externalUrl: string) =>
    streams.push({ name, description, externalUrl, behaviorHints: { notWebReady: true, bingeGroup } });

  // ── Stream 1: Rating & Status Info ──
  if (showRatings) {
    const infoLines: string[] = [];

    if (community && community.communityRating !== null) {
      const countStr = community.communityRatings > 0 ? ` · ${formatNumber(community.communityRatings)} ratings` : '';
      infoLines.push(`${community.communityRating.toFixed(1)} / 5${countStr}`);
    }

    if (state) {
      const statuses: string[] = [];
      if (state.watched) statuses.push('Watched');
      if (state.liked) statuses.push('Liked');
      if (state.inWatchlist) statuses.push('In watchlist');
      if (state.userRating !== null) statuses.push(`Your rating ${state.userRating.toFixed(1)}`);
      if (statuses.length > 0) infoLines.push(statuses.join(' · '));
    }

    push('Letterboxd', infoLines.length > 0 ? infoLines.join('\n') : 'View on Letterboxd', letterboxdUrl);
  }

  const encodedFilmName = encodeURIComponent(film.name);

  // ── Stream 2: Rate action ──
  if (actions.rate) {
    const rated = state?.userRating ?? null;
    push(
      'Rate',
      rated !== null ? `Your rating: ${rated.toFixed(1)} · Change it` : 'Rate this film on Letterboxd',
      actionUrl('rate', `imdb=${imdbId}${rated !== null ? `&current=${rated}` : ''}&name=${encodedFilmName}`),
    );
  }

  // ── Stream 3: Watched toggle ──
  if (actions.watched) {
    push(
      'Watched',
      !state ? 'Mark or unmark as watched' : state.watched ? 'Watched · Click to unmark' : 'Not watched · Click to mark',
      actionUrl('watched', `${setParam(state?.watched)}imdb=${imdbId}`),
    );
  }

  // ── Stream 4: Diary Entry (opt-in; Supporter access is checked on click) ──
  if (actions.diary) {
    push('Diary', 'Log to your diary, dated today', actionUrl('diary', `imdb=${imdbId}&name=${encodedFilmName}`));
  }

  // ── Stream 5: Liked toggle ──
  if (actions.liked) {
    push(
      'Like',
      !state ? 'Like or unlike on Letterboxd' : state.liked ? 'Liked · Click to unlike' : 'Not liked · Click to like',
      actionUrl('liked', `${setParam(state?.liked)}imdb=${imdbId}`),
    );
  }

  // ── Stream 6: Watchlist toggle ──
  if (actions.watchlist) {
    push(
      'Watchlist',
      !state
        ? 'Add to or remove from your watchlist'
        : state.inWatchlist
          ? 'In your watchlist · Click to remove'
          : 'Not in watchlist · Click to add',
      actionUrl('watchlist', `${setParam(state?.inWatchlist)}imdb=${imdbId}`),
    );
  }

  logger.info({ imdbId, streamCount: streams.length }, 'Built Letterboxd streams');
  return streams;
}

// ============================================================================
// Popular Reviews
// ============================================================================

/**
 * HTML entities mapping for decoding common named entities.
 * Numeric entities (&#x...; and &#...;) are handled separately via regex.
 */
const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

/**
 * Fetch popular reviews for a film and format them for the meta description.
 * Returns a formatted string with up to 2 non-spoiler reviews, or null if none.
 */
export async function getPopularReviewsText(
  client: PublicFilmClient,
  letterboxdFilmId: string,
): Promise<string | null> {
  const cached = filmReviewsCache.get(letterboxdFilmId);
  if (cached) return cached;

  try {
    const response = await client.getFilmReviews(letterboxdFilmId, {
      perPage: 10,
      sort: 'ReviewPopularity',
    });

    const reviews = response.items
      .filter(r => r.review && !r.review.containsSpoilers && r.review.text
        && (!r.review.languageCode || r.review.languageCode === 'en'))
      .slice(0, 2);

    if (reviews.length === 0) return null;

    const lines = reviews.map(r => {
      // Extract plain text from HTML review, removing tags and decoding entities
      let text = r.review!.text!;

      // Remove script and style tags with their content
      text = text.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ');
      text = text.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ');

      // Replace all other HTML tags with space
      text = text.replace(/<[^>]+>/g, ' ');

      // Decode numeric HTML entities (hex and decimal)
      text = text.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
      text = text.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));

      // Decode named HTML entities
      for (const [entity, char] of Object.entries(HTML_ENTITIES)) {
        text = text.split(entity).join(char);
      }

      text = text.replace(/\s+/g, ' ').trim();

      if (text.length > 150) text = text.slice(0, 147) + '...';
      const stars = r.rating ? ' ' + formatStars(r.rating, false) : '';
      const author = r.owner.displayName || r.owner.username;
      return `"${text}" — ${author}${stars}`;
    });

    const result = lines.join('\n\n');
    filmReviewsCache.set(letterboxdFilmId, result);
    logger.debug({ letterboxdFilmId, count: reviews.length }, 'Popular reviews cached');
    return result;
  } catch (error) {
    logger.debug({ error, letterboxdFilmId }, 'Failed to fetch film reviews');
    return null;
  }
}
